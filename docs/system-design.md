# System Design do Ticket Engine

Mapa do sistema implementado, atualizado em 12/11/2026. Leia para entender responsabilidades, chamadas, persistência e limites. Não é prova de capacidade de produção. Validação e pendências ficam no [relatório](relatorio-implementacao.md).

## Stack e unidades de execução

Monólito modular em Next.js App Router, React e TypeScript. Páginas, Server Actions e APIs compartilham o deploy. A versão alvo de Next e suas dependências estão no [package.json](../package.json); use o lockfile para instalar. Prisma 5.22 acessa PostgreSQL. Supabase autentica e guarda avatares. Asaas cobra e estorna; Resend envia ingressos. Mapbox é opcional para o mapa.

```mermaid
flowchart TB
  Buyer[Comprador · eventos / checkout / ingressos]
  Organizer[Organizador · painel / borderô]
  Gate[Portaria · evento / scanner / IndexedDB]
  Next[Next.js · páginas e APIs]
  Services[Serviços de negócio · checkout, pagamento, estorno, vendas, portaria]
  DB[(PostgreSQL · Prisma)]
  Auth[Supabase Auth]
  Storage[Supabase Storage · avatares]
  Asaas[Asaas]
  Mail[Resend]
  Buyer & Organizer & Gate --> Next
  Next --> Auth
  Next --> Services --> DB
  Services --> Asaas
  Asaas -->|webhook autenticado| Next
  Services --> Mail
  Next --> Storage
```

Não há microsserviços, broker ou Redis. O navegador não recebe Prisma, senha do banco ou chave privada do gateway. `src/proxy.ts` renova sessão; APIs e páginas protegidas também verificam identidade e autorização.

## Entrada e responsabilidades

| Responsabilidade | Dono | Chamadores |
|---|---|---|
| Início e menus por perfil | [navigation.ts](../src/lib/navigation.ts), [AppNavigation](../src/components/app-navigation.tsx) | `/`, layout, menus |
| Catálogo em cache | [event.service.ts](../src/services/event.service.ts) | `/eventos`, `/evento/[slug]` |
| Autenticação, JSON limitado, origem, erros | [api.ts](../src/lib/api.ts) | APIs alteradas nesta entrega |
| Reserva e criação de cobrança | [checkout.service.ts](../src/services/checkout.service.ts) | `POST /api/checkout` |
| Confirmação e liberação de reserva | [payment.service.ts](../src/services/payment.service.ts) | Checkout e webhook |
| Pix vencido/cancelado | [pix-expiration.service.ts](../src/services/pix-expiration.service.ts) | Webhook |
| Estorno e reconciliação | [refund.service.ts](../src/services/refund.service.ts) | API de reembolso e webhook |
| Faturamento agregado | [sales.service.ts](../src/services/sales.service.ts) | Painel e borderô; PDF usa a resposta do borderô |
| Escopo por organização e resumo do papel | [organization.service.ts](../src/services/organization.service.ts) | Painel, eventos, cupons, cortesias, borderô, portaria |
| Equipe da organização | [team.service.ts](../src/services/team.service.ts) | `/api/painel/equipe` |
| Autorização e transição de entrada | [gate.service.ts](../src/services/gate.service.ts) | Check-in e sincronização |
| Aparelho que valida sem internet | [gate-contingency.service.ts](../src/services/gate-contingency.service.ts) | Portaria |
| Limites de tentativas | [rate-limit.service.ts](../src/services/rate-limit.service.ts) | Login, cadastro, checkout, cupom, check-in e rotas de conta |
| Validação de evento, imagem e dados pessoais | [event-input.ts](../src/lib/event-input.ts), [images.ts](../src/lib/images.ts), [user-input.ts](../src/lib/user-input.ts) | Painel de eventos, perfil, cadastro, catálogo |
| Centavos e rateio | [money.ts](../src/lib/money.ts) | Checkout, estorno e vendas |

Os serviços são extrações dos fluxos críticos, não uma regra universal de camadas para todo arquivo antigo. A API resolve contexto HTTP e identidade; o serviço protege invariantes; Prisma executa transações. Chamadas ao Asaas ficam fora das transações para não segurar a conexão enquanto a rede responde.

## Entidades

```mermaid
erDiagram
  ORGANIZATION ||--o{ ORGANIZATION_MEMBER : equipe
  USER ||--o{ ORGANIZATION_MEMBER : participa
  ORGANIZATION ||--o{ EVENT : possui
  USER ||--o{ EVENT : cria
  EVENT ||--o{ BATCH : possui
  EVENT ||--o{ COUPON : oferece
  USER ||--o{ TICKET : compra
  BATCH ||--o{ TICKET : emite
  PAYMENT o|--o{ TICKET : agrupa
  COUPON o|--o{ PAYMENT : desconta
  PAYMENT ||--o{ REFUND : registra
  TICKET ||--o| REFUND : estorna
  TICKET ||--o{ EMAIL_DELIVERY : envia
  ORGANIZATION ||--o{ EMAIL_DELIVERY : avisa
  ORGANIZATION ||--o{ ORGANIZATION_STATUS_CHANGE : historico
  USER ||--o{ ORGANIZATION_STATUS_CHANGE : decide
  USER o|--o{ ORGANIZATION : solicita
```

`Organization` é o cliente da plataforma: casa (`HOUSE`), atlética (`ATHLETIC`) ou produtor (`PRODUCER`). Cada evento tem `organizationId` obrigatório; `organizerId` só registra quem criou. `OrganizationMember` liga um usuário a uma ou mais organizações com papel `ORGANIZER` ou `STAFF` (uma restrição no banco recusa `BUYER`). Os vínculos decidem o acesso: o organizador administra eventos, cupons, cortesias, borderô e equipe das organizações em que é `ORGANIZER`; a portaria só lista, sincroniza e valida eventos das organizações em que a pessoa é membro. `User.role` virou um resumo para menus, recalculado por `syncUserRole` a cada mudança de equipe (organizador > porteiro > comprador). A migração `20261208000100_organizations` cria a "Organização padrão" e coloca nela os eventos e a equipe já existentes; em banco vazio ela não cria nada.

`Payment` com seus ingressos representa o pedido; não há `Order`. `Ticket.userId` é o comprador, enquanto nome e CPF do participante ficam no ingresso. Transferir o participante não troca a conta proprietária. O evento do pagamento é alcançado pelos ingressos e lotes; pedidos novos são limitados a um único evento.

`Ticket.unitPrice` e `paidAmount` guardam preço e parcela paga no instante da compra. Não dependem do preço atual do lote. `Refund` preserva o histórico do estorno; o total original de `Payment.amount` continua disponível. Reservas de estoque e cupom têm flags no pagamento para liberar uma vez. Schema e migrations: [prisma](../prisma/).

## Compra e confirmação

```mermaid
sequenceDiagram
  actor C as Comprador
  participant API as API Checkout
  participant DB as PostgreSQL
  participant A as Asaas
  C->>API: Participantes, cupom, método, aceite e chave do pedido
  API->>DB: Trava comprador, lotes e cupom; reserva estoque
  DB-->>API: Pedido PENDING / CREATING com valores por ingresso
  API->>A: Criar cobrança com externalReference do pedido
  alt Resposta conhecida
    A-->>API: ID e estado da cobrança
    API->>DB: Salvar ID; READY ou confirmar PAID
  else Resultado incerto
    API->>DB: UNKNOWN; preservar reserva
  end
  A->>API: Webhook de confirmação
  API->>DB: Trava pagamento; PAID e ingressos ACTIVE uma vez
  API->>DB: Mesma transação grava o pedido de e-mail (EmailDelivery)
  API-->>C: QR disponível na conta; envio do e-mail logo após o commit
```

Chave igual com o mesmo pedido reutiliza o registro; chave igual com conteúdo diferente retorna conflito. Número/CVV não entram no banco, logs da API nem no identificador do pedido. A chamada externa não é repetida automaticamente após timeout, pois ela pode ter criado uma cobrança. O webhook consegue localizar o pedido pelo `externalReference` mesmo antes de o ID do gateway ser salvo.

Limites atuais: dez ingressos por pedido e três pedidos pendentes por comprador. Cupom considera usos concluídos e reservas. Valor zero conclui como `FREE`, sem criar cobrança de zero no gateway.

Pix e cartão à vista podem ser oferecidos pela casa. Cartão depende de `ENABLE_CREDIT_CARD=true` no servidor e recebe endereço real do titular. Parcelamento está recusado: o schema atual não modela parcelas e seus estornos. Não habilitar apenas trocando um limite na tela.

## Estoque, Pix e reembolso

- Compra reserva `soldQty` antes da cobrança. A recusa definitiva devolve reserva; timeout mantém a reserva para evitar duplicidade.
- `PAYMENT_OVERDUE` consulta a cobrança e confirma sua exclusão no Asaas antes de liberar. Se já estiver paga, confirma a compra. `PAYMENT_DELETED` também confere o estado remoto.
- Liberação trava o pagamento, cancela ingressos pendentes, devolve estoque e reserva do cupom e marca `FAILED`. Repetições não decrementam novamente. Registros antigos sem flag de reserva exigem revisão.
- Reembolso usa centavos rateados por preço original, com distribuição determinística do centavo restante. Dois ingressos de R$ 50 com desconto total de R$ 20 têm R$ 40 pagos por ingresso.
- Antes de estornar, reserva o valor no histórico do pagamento e torna o ingresso indisponível. Limite considera outros estornos locais e externos conhecidos.
- `DONE` conclui estorno e devolve a vaga uma vez. Recusa ou cancelamento definitivo restaura o ingresso; resultado incerto fica para reconciliação. Não interpretar HTTP 200 ou existência de um item em `refunds` como dinheiro devolvido.

Asaas: [Pix](https://docs.asaas.com/docs/cobrancas-via-pix), [exclusão de cobrança](https://docs.asaas.com/reference/excluir-cobranca), [estornos](https://docs.asaas.com/docs/estornos). Não foi configurado cron nesta entrega. Webhooks perdidos e operações `UNKNOWN` precisam de acompanhamento operacional; não há fila durável nem tela de conciliação completa.

## Administração da plataforma

`User.platformAdmin` marca o administrador da plataforma. É separado de `User.role` e dos vínculos de organização: não aparece em nenhuma tela de equipe e só é concedido por script com acesso ao banco (`node --env-file=.env scripts/platform-admin.mjs grant <email>`; também `list` e `revoke`). A pessoa precisa ter entrado na plataforma ao menos uma vez.

`Organization.status` é `PENDING` (em análise), `ACTIVE`, `SUSPENDED` ou `REJECTED` (pedido recusado). Organizações já existentes ficaram `ACTIVE`. Em `/admin`, pela rota `PATCH /api/admin/organizacoes/[id]`, o administrador aprova (`PENDING → ACTIVE`), recusa (`PENDING → REJECTED`), suspende (`ACTIVE → SUSPENDED`) e reativa (`SUSPENDED → ACTIVE`). Recusar e suspender exigem motivo. Um pedido recusado não volta: o solicitante envia outro. Cada mudança trava a organização e grava quem, quando, de qual situação para qual e o motivo em `OrganizationStatusChange`.

Organização que não está `ACTIVE`:

- Não vende: o checkout trava a organização com `FOR SHARE` na mesma transação que reserva o estoque e responde 409 `ORGANIZATION_INACTIVE`. Uma suspensão simultânea espera a venda em andamento terminar; as vendas seguintes já a enxergam.
- Não emite cortesias nem publica eventos, e seus eventos saem do catálogo. A página do evento continua aberta por link direto, com o aviso "Vendas suspensas".
- Não invalida o que já foi vendido: o evento continua `PUBLISHED`, a portaria valida normalmente, e pagamentos de pedidos criados antes da suspensão ainda são confirmados pelo webhook. Estornos seguem o fluxo normal.
- O organizador vê no painel um aviso com a situação.

`/admin` lista as organizações com equipe, eventos, situação e último motivo, e filtra por situação e período. Vendido, ingressos (pagos e cortesias) e comissão por organização usam a mesma consulta e o mesmo rateio do painel e do borderô, filtrados pela data do pagamento em dias de Brasília. A comissão usa a taxa gravada em cada pedido (ver "Taxa da plataforma por contrato"). Quem não é administrador recebe 404 na página e na API; sem sessão, a página leva ao login e a API responde 401.

## Cadastro de organizador pelo site

O botão "Quero vender ingressos" aparece na barra para quem ainda não é organizador. O organizador encontra "Nova organização" na busca. Os dois levam a `/quero-vender`. Sem sessão, a página explica o processo e pede login. Com sessão, mostra os pedidos da pessoa com a situação e o motivo da recusa, além do formulário: nome, tipo, CPF ou CNPJ, cidade, UF, responsável e telefone/WhatsApp.

- `POST /api/organizacoes/pedidos` ([organizer-request.service.ts](../src/services/organizer-request.service.ts)) valida os dígitos do CPF/CNPJ e o telefone com DDD, e grava só dígitos. O pedido vira uma `Organization` `PENDING`, com os dados do formulário e `requestedById`.
- Até a aprovação, o solicitante não é membro: não vê a Gestão e a organização não vende.
- O usuário é travado na transação, então só um pedido em análise por pessoa, mesmo com envios simultâneos. O segundo recebe 409 `REQUEST_PENDING`.
- Na aprovação, a mesma transação cria o vínculo `ORGANIZER` do solicitante e recalcula `User.role`. Ele passa a ver Gestão e Portaria. A recusa não cria vínculo.
- Aprovar ou recusar um pedido também grava, na mesma transação, o e-mail com o resultado (`ORGANIZATION_APPROVED` ou `ORGANIZATION_REJECTED`) na fila descrita abaixo. A recusa leva o motivo. Organizações criadas por script não têm solicitante e não geram e-mail.
- Em `/admin`, o pedido mostra quem pediu, documento, cidade, responsável e telefone (com link de WhatsApp). Esses dados só aparecem para o administrador.

## E-mails da fila

Cada envio é uma linha em `EmailDelivery` (tabela `email_deliveries`), gravada na mesma transação que ativa o ingresso (compra), emite a cortesia, troca o titular (transferência) ou decide o pedido de organização. Se o processo cair depois do commit, o pedido continua na fila. Uma restrição no banco exige ingresso com `qrHash` ou organização. O motivo (`PURCHASE`, `COURTESY`, `TRANSFER`, `RESEND`, `ORGANIZATION_APPROVED`, `ORGANIZATION_REJECTED`) escolhe o modelo e a frase de abertura do e-mail. Envios de organização usam `idempotencyKey` = `organization-email-<id>`. As regras abaixo de novas tentativas, trava e agendador valem para os dois tipos. As de QR e reenvio valem só para ingressos.

- Logo após o commit, a própria requisição tenta enviar e aproveita para processar até cinco tentativas atrasadas. O agendador chama `GET /api/cron/emails` com `Authorization: Bearer <CRON_SECRET>` (16+ caracteres; sem segredo a rota responde 404) e processa até cinquenta por chamada.
- A reserva usa `FOR UPDATE SKIP LOCKED` e uma trava de dois minutos, então agendadores simultâneos não enviam o mesmo pedido duas vezes. O Resend recebe `idempotencyKey` = `ticket-email-<id>`, o que cobre um processo que caia entre o envio e a gravação do resultado.
- Falha temporária (rede, 408, 429, 5xx, chave ausente) agenda nova tentativa em 1 min, 5 min, 15 min, 1 h e 6 h; depois da sexta tentativa o envio fica `FAILED`. Recusa definitiva (demais 4xx, como endereço ou remetente inválido) fica `FAILED` na hora.
- Antes de enviar, confere se o ingresso continua `ACTIVE` e com o mesmo `qrHash`. Envio antigo de um QR trocado na transferência vira `SKIPPED`, então o QR novo nunca vai para o endereço anterior.
- Reenvio manual: o comprador recebe no e-mail da própria conta (`POST /api/tickets/[ticketId]/resend`); o organizador da organização do evento reenvia para quem recebeu o QR atual — convidado da cortesia, novo titular ou comprador — e nunca para um endereço digitado (`POST /api/painel/eventos/[id]/ingressos/[ticketId]/reenviar`). Três reenvios por ingresso por hora. A tela `/painel/eventos/[id]/ingressos` mostra a situação do último envio de cada ingresso.
- Remetente: `EMAIL_FROM`, com domínio verificado no Resend. Vazio usa `onboarding@resend.dev`, que só entrega para o dono da conta Resend.

## Portaria e contingência

```mermaid
flowchart TD
  E[Selecionar evento publicado] --> Q[Ler QR ou digitar código]
  Q --> O{Conectado e servidor respondeu?}
  O -->|sim| V[Validar sessão, evento e ingresso]
  V --> U[Atualização condicional ACTIVE para USED]
  U --> R[Uma confirmação; demais leituras recebem conflito]
  O -->|não| K{Este aparelho é a contingência?}
  K -->|não| N[Recusar e indicar o aparelho de contingência]
  K -->|sim| L[Consultar lista do evento neste aparelho]
  L --> P[Registrar entrada e pendência local]
  P --> S[Reconectar e reenviar com mesmo operador e evento]
  S --> C[Preservar conflitos para revisão]
```

`eventId` é obrigatório. Ingresso de outro evento é recusado sem consumi-lo. O banco decide quem vence leituras simultâneas; uma variável no navegador não resolveria vários operadores.

A sincronização pagina mil ingressos por requisição e restringe o evento. IndexedDB separa operador e evento, preserva a fila e sinaliza dados de versões antigas que precisam de revisão. Cache offline não recebe cancelamentos ou transferências feitos depois do download. Dois aparelhos desconectados não conseguem garantir exclusão entre si; por isso só um por evento valida sem internet (TE-13).

### Um aparelho de contingência por evento (TE-13)

- **Reserva:** `gate_contingencies` tem o evento como chave primária, então o banco recusa um segundo aparelho mesmo com pedidos simultâneos. A vaga é do par aparelho + operador, porque a fila offline é separada por operador. API: `GET` e `POST /api/portaria/contingencia` (`ACQUIRE`, `RELEASE`); regras em [gate-contingency.service.ts](../src/services/gate-contingency.service.ts).
- **Ordem que sustenta a garantia:** ao ativar, o aparelho reserva no servidor, baixa a lista e só então passa a validar offline. Ao liberar, para de validar offline, confere que não há entradas sem enviar e só então devolve a vaga. Ter a lista baixada não basta para validar.
- **A vaga não vence sozinha:** um aparelho sem rede não saberia que a perdeu. Se ele quebrar, o organizador substitui pela tela. É a única brecha: o aparelho antigo, se continuar ligado e sem rede, ainda validaria; a tela avisa para tirá-lo da portaria. Ao reconectar, ele descobre a troca e para.
- **Lista fresca:** com internet, a contingência baixa a lista de novo a cada 3 minutos. Um ingresso lido online em outro portão depois da última lista ainda pode ser aceito por ela durante a queda; isso vira conflito ao reconectar.
- **Wi-Fi sem internet:** resposta em 5 segundos ou a contingência valida localmente, e segue sem consultar a rede por 30 segundos. Enquanto há pendências, a tela consulta `/api/health` a cada 15 segundos e envia sozinha quando o servidor responde. Falha interna do servidor conta como falta de conexão.
- **Leitura identificada:** cada leitura tem um `checkin_id`. Se o servidor gravou a entrada mas a resposta se perdeu, o reenvio devolve a mesma entrada em vez de conflito. Fora da contingência, reler o ingresso em até um minuto repete a leitura; depois, conta como outra pessoa.
- **Conflito:** o ingresso guarda o nome do aparelho (`checked_device`) e o horário real da entrada offline (`used_at`; no futuro ou com mais de 7 dias, vale o do servidor). A recusa e o conflito mostram participante, horário e aparelho da outra entrada. O conflito fica no aparelho que o encontrou até a revisão.
- A página precisa estar aberta antes da queda; não há PWA que garanta abertura fria sem rede.

## Taxa da plataforma por contrato

Cada organização tem a taxa do seu contrato em `organizations.platform_fee_bps` (pontos-base: 1000 = 10%, padrão de toda organização nova) e, opcionalmente, um mínimo por ingresso pago em `platform_fee_min_per_ticket`. Só o administrador muda a taxa, em `/admin` ou em `PATCH /api/admin/organizacoes/{id}/taxa`: até 50% com duas casas e mínimo de até R$ 1.000,00; cada mudança fica em `organization_fee_changes` com quem mudou e o valor anterior.

Na reserva do checkout, o pedido copia a taxa e o mínimo vigentes e grava o valor calculado em `payments.platform_fee`. A conta está em [platform-fee.ts](../src/lib/platform-fee.ts): o maior entre o percentual sobre o valor pago e o mínimo vezes os ingressos, nunca acima do pedido; pedido gratuito não paga taxa. Mudar o contrato só afeta pedidos novos.

O split do Asaas repassa ao organizador `100% − taxa do pedido ÷ valor do pedido`, com até 4 casas e arredondado para baixo. O Asaas aplica esse percentual sobre o valor líquido da cobrança, como já fazia com os 90% fixos: organizador e plataforma dividem a taxa do Asaas na mesma proporção. Sem carteira do organizador, ou se a taxa consome o pedido inteiro, não há split.

Painel, borderô e `/admin` somam, por ingresso, a parte da taxa do seu pedido que não foi estornada. A porcentagem exibida é a efetiva (comissão ÷ vendas após estornos). O borderô também agrupa os pedidos pela taxa gravada na compra. Pedidos anteriores à TE-04 sem taxa gravada continuam lidos como 10%; os gravados com 10% receberam o valor explícito na migração `20261210000100_platform_fee_by_contract`.

## Finanças e consultas sob pico

O banco agrega valores sem hidratar todos os ingressos no Node. Um pagamento é distribuído entre seus ingressos e somado uma vez. Snapshots comprovados têm prioridade; dados antigos usam rateio identificado como estimativa, mantendo o total do pagamento. A consulta considera todos os ingressos do pedido antes de separar eventos antigos que cruzavam eventos.

O painel pagina cinquenta eventos. O catálogo guarda um DTO com datas ISO e preços numéricos, evitando depender de classes Date/Decimal após a serialização do cache. Catálogo e detalhes usam cache público; a raiz que escolhe o perfil é dinâmica. APIs privadas usam `private, no-store`. Publicação/edição invalida o catálogo. Comissão e líquido são estimativas comerciais; ainda não há conciliação contábil completa de taxas, splits e extratos do Asaas.

O catálogo só retorna lista vazia após uma consulta bem-sucedida sem publicações futuras. Falhas da consulta saem do callback do cache e chegam a `src/app/eventos/error.tsx`, com mensagem de indisponibilidade e `retry()` do Next para refazer a requisição. Uma falha não é convertida em sucesso vazio; o cache de resultados válidos e seu prazo de 30 segundos são mantidos. O layout da rota preserva navegação e rodapé durante o erro.

Criação e edição convertem a entrada de Brasília para ISO explícito. O editor reconstrói a hora da casa em vez de tratar UTC como hora local. A conversão compartilhada está em [event-date-time.ts](../src/lib/event-date-time.ts); o contrato atual usa um fuso e precisão de minutos nos campos.

Travas por recurso preservam estoque, cupom, estorno e entrada entre instâncias. Elas também criam espera quando todos disputam o mesmo lote. Escalar processos sem dimensionar conexões pode piorar o pico. Não foi medido limite de requisições por segundo nem p95/p99 em infraestrutura de produção.

## Infraestrutura e implantação

Desenvolvimento: Supabase CLI 3.1.0 no Docker, PostgreSQL local `54322`, Auth/API `54321`, Studio `54323`; Next no Node do host, porta `3000`. Testes criam outro PostgreSQL descartável. Nunca usar seed destrutivo para testar concorrência.

O [gerenciador local](desenvolvimento-local.md) mantém o front independente do terminal. A suíte de navegador reutiliza o ambiente E2E, com Auth real, PostgreSQL descartável e Asaas simulado; o job `browser` prepara a mesma infraestrutura no CI.

Produção: build instala também ferramentas de compilação, gera Prisma e executa Next com `NODE_ENV=production`. Runtime precisa de `@prisma/client` em `dependencies`; a CLI pode ser removida depois do build. Conexão de runtime pode usar pool; migrations precisam da conexão direta. Hospedagem efetiva, limites do plano, região, backups, recuperação e configuração de segredos não foram inspecionados.

Migrations são aditivas. Banco vazio recebe baseline e expansão por `migrate deploy`. Banco existente precisa ser comparado ao baseline antes de marcar a baseline como aplicada. Não executar `migrate reset` em banco com dados. Não apagar colunas ou histórico de estornos para voltar uma versão.

## Fronteiras e limites

- Eventos e equipe são isolados por organização: um organizador de outra organização recebe 404 nos eventos e 403 na equipe, e o porteiro recebe 404 para eventos e ingressos de outra organização. Mudanças de equipe travam a organização e revalidam quem age, então remoções simultâneas não deixam a organização sem organizador.
- Ainda não há papéis finos por evento (TE-23). O pedido de organizador não confere CNPJ em base externa (Receita) nem verifica o telefone: a conferência é manual, na aprovação. A carteira Asaas continua no usuário criador do evento até a TE-06. A página pública do evento ainda mostra o nome de quem criou, não o da organização.
- O QR do e-mail é gerado como PNG no servidor e enviado como anexo inline por CID; não usa um gerador público externo. A conta do comprador continua sendo a fonte do ingresso.
- Sem agendador chamando `/api/cron/emails`, uma tentativa atrasada só anda quando outra compra, cortesia, transferência ou reenvio acontece. O agendador depende da hospedagem (TE-10). Entrega em Gmail, Outlook e celular ainda não foi testada; exige o domínio verificado. Cortesias emitidas antes da fila não têm o e-mail do convidado registrado: o reenvio pelo organizador vai para o e-mail da conta dona do ingresso.
- Limites de tentativas, cabeçalhos e a revisão das rotas estão em [Segurança](seguranca.md). Os contadores ficam no PostgreSQL (`rate_limits`); se a tabela falhar, a ação passa e o erro é registrado.
- Falhas internas retornam mensagem genérica e não serializam erros Axios com headers e cartão. Isso não substitui política de retenção, monitoramento e revisão dos demais endpoints.
- Testes com gateway simulado comprovam regras locais. Sandbox, câmera, áudio, leitor de tela e carga em infraestrutura equivalente são validações separadas.

Interface: [Design System](design-system.md). Jornadas e comandos: [validação local](testes-locais.md). Evidências, decisões e pendências: [relatório](relatorio-implementacao.md).

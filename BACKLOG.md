# Backlog do Ticket Engine (cartões para o Trello)

Objetivo: deixar a plataforma pronta para **fechar contratos** com casas de evento, atléticas e produtores de show, ganhando uma porcentagem sobre cada ingresso vendido.

Levantamento feito em 07/12/2026 a partir do código, do [System Design](docs/system-design.md) e do [relatório de implementação](docs/relatorio-implementacao.md). Cada cartão tem um código (`TE-01`, `TE-02`…) para as dependências poderem apontar umas para as outras.

---

## Como montar o quadro no Trello

**Listas (colunas) = andamento do trabalho**

| 📥 Backlog | 🎯 Próximos | 🔨 Fazendo | 🧪 Em teste | ✅ Concluído |
|---|---|---|---|---|
| Tudo que ainda não começou | Os próximos 3 a 5 cartões, na ordem | No máximo 2 ao mesmo tempo | Pronto, conferindo no sandbox ou com usuário | Testado e publicado |

**Etiquetas = fase e área**

- Fase (cor forte): 🔴 `Fase 0 · Piloto` · 🟠 `Fase 1 · Comercial` · 🟡 `Fase 2 · Diferencial` · ⚪ `Fase 3 · Futuro`
- Área (cor suave): `Multi-cliente` · `Pagamentos` · `Portaria` · `Organizador` · `Comprador` · `Jurídico` · `Infra` · `Vendas`
- Situação: ⛔ `Bloqueado` (use quando uma dependência ainda não terminou)

**Modelo de cartão**

- **Título:** `TE-XX · Nome curto da funcionalidade`
- **Descrição:**

  ```
  **História**
  Como <quem usa>, quero <o que precisa>, para <qual benefício>.

  **Hoje** (opcional)
  O que acontece no sistema atualmente e por que isso é um problema.

  **Depende de**
  TE-XX (cole o link do cartão) — ou "Nenhuma".
  ```

- **Checklist "Critérios de aceite":** um item por critério. O cartão só vai para ✅ quando todos estão marcados.
- **Dependências:** o Trello não bloqueia cartões sozinho. Anexe o link do cartão de que este depende e coloque a etiqueta ⛔ `Bloqueado` até ele terminar.

---

## Ordem recomendada (caminho crítico)

```mermaid
flowchart LR
  TE01[TE-01 Separar clientes] --> TE02[TE-02 Cadastro de organizador]
  TE01 --> TE03[TE-03 Painel admin]
  TE03 --> TE02
  TE01 --> TE04[TE-04 Taxa por contrato]
  TE04 --> TE05[TE-05 Quem paga a taxa]
  TE02 --> TE06[TE-06 Recebimento do organizador]
  TE04 --> TE06
  TE06 --> TE07[TE-07 Homologar Asaas]
  TE07 --> TE08[TE-08 Conciliação automática]
  TE07 --> TE12[TE-12 Cancelar evento e reembolsar]
  TE09[TE-09 E-mail garantido] --> TE12
  TE10[TE-10 Produção] --> TE15[TE-15 Teste de carga]
  TE05 --> TE11[TE-11 Jurídico]
  TE01 --> TE13[TE-13 QR sem entrada dupla]
  TE01 --> TE14[TE-14 Segurança]
```

Cartões sem dependência que podem andar em paralelo: **TE-09**, **TE-10**, **TE-18**, **TE-19**, **TE-26**, **TE-27**.

Sugestão de início: **TE-01** (destrava quase tudo) junto com **TE-10** (produção) e **TE-09** (e-mail), que não dependem de nada.

---

## 🔴 Fase 0 · Piloto — necessário para assinar com a primeira casa

### TE-01 · Separar os dados de cada cliente (organização)
**Etiquetas:** Fase 0 · Multi-cliente

**História**
Como dono de uma casa de eventos, quero que só a minha equipe veja e gerencie meus eventos, vendas e funcionários, para que outra casa ou atlética que também usa a plataforma não tenha acesso aos meus dados.

**Hoje**
Não existe o conceito de "organização". A tela Gestão de Equipe lista **todos** os organizadores e porteiros da plataforma; qualquer organizador pode mudar o cargo de qualquer usuário; um porteiro (`STAFF`) consegue validar ingressos de qualquer evento.

**Critérios de aceite**
- [x] Existe a entidade Organização (casa, atlética ou produtor), com nome e tipo.
- [x] Cada evento pertence a uma organização; cada membro da equipe pertence a uma ou mais organizações com um papel.
- [x] Gestão, Equipe, Borderô, Cupons, Cortesias e Portaria só mostram dados da organização do usuário.
- [x] Um organizador não consegue ver, alterar ou promover usuários de outra organização (teste automatizado retorna 403/404).
- [x] O porteiro só valida ingressos de eventos da sua organização.
- [x] Os eventos e usuários atuais são migrados para uma organização padrão, sem perder vendas nem ingressos.

**Depende de:** Nenhuma

---

### TE-02 · Cadastro de organizador pelo site
**Etiquetas:** Fase 0 · Organizador · Vendas

**História**
Como produtor de eventos ou atlética, quero pedir minha conta de organizador pelo próprio site, para começar a vender ingressos sem precisar que alguém configure tudo manualmente.

**Hoje**
Só é possível virar organizador por script ou sendo promovido por outro organizador.

**Critérios de aceite**
- [x] Botão "Quero vender ingressos" leva a um formulário: nome da organização, tipo (casa, atlética, produtor), CPF ou CNPJ, cidade, responsável, telefone/WhatsApp.
- [x] O pedido fica com status "Em análise" e o solicitante vê esse status.
- [x] O administrador da plataforma aprova ou recusa (TE-03); ao aprovar, a organização é criada e o solicitante vira dono dela.
- [x] O solicitante recebe e-mail com o resultado.

**Depende de:** TE-01, TE-03

---

### TE-03 · Painel do administrador da plataforma
**Etiquetas:** Fase 0 · Multi-cliente

**História**
Como dono da plataforma, quero ver todas as organizações, aprovar novos clientes, suspender contas e acompanhar quanto cada uma vendeu e quanto recebi de comissão, para administrar o negócio.

**Critérios de aceite**
- [x] Existe um papel de administrador da plataforma, separado de organizador e porteiro.
- [x] Lista de organizações com status (em análise, ativa, suspensa).
- [x] Por organização e período: total vendido, ingressos, comissão da plataforma.
- [x] Suspender uma organização bloqueia novas vendas sem invalidar ingressos já vendidos.
- [x] Apenas o administrador acessa essas páginas (teste automatizado).

**Depende de:** TE-01

---

### TE-04 · Taxa da plataforma definida por contrato
**Etiquetas:** Fase 0 · Pagamentos

**História**
Como dono da plataforma, quero definir a porcentagem de cada organização (por exemplo 5% para a atlética X e 7% para a casa Y), para negociar cada contrato.

**Hoje**
A taxa é fixa em 10% no código e o repasse ao organizador é fixo em 90%, em três lugares diferentes.

**Critérios de aceite**
- [x] Cada organização tem sua taxa (percentual e, opcionalmente, valor mínimo por ingresso).
- [x] O pedido grava a taxa usada no momento da compra; mudar a taxa só afeta pedidos novos.
- [x] O repasse ao organizador no Asaas usa a mesma taxa do pedido.
- [x] Painel e borderô mostram a taxa real de cada pedido, não um valor fixo.

Regras em [docs/system-design.md](docs/system-design.md#taxa-da-plataforma-por-contrato). Split conferido no sandbox do Asaas em 10/12/2026: repasse de 92,4992% e 92% aceitos e concluídos (DONE) sobre o valor líquido.

**Depende de:** TE-01

---

### TE-05 · Escolher quem paga a taxa
**Etiquetas:** Fase 0 · Pagamentos · Comprador

**História**
Como organizador, quero escolher se a taxa sai do meu valor ou é cobrada do comprador como taxa de serviço, para deixar o preço do ingresso competitivo.

**Critérios de aceite**
- [ ] Opção por evento: "taxa por conta do organizador" ou "taxa de serviço para o comprador".
- [ ] Na página do evento e no checkout, o comprador vê preço do ingresso e taxa separados antes de pagar.
- [ ] O borderô separa valor do ingresso, taxa e líquido do organizador.
- [ ] O reembolso segue a regra da política (TE-11) sobre devolver ou não a taxa.

**Depende de:** TE-04

---

### TE-06 · Organizador recebe direto na conta dele
**Etiquetas:** Fase 0 · Pagamentos · Organizador

**História**
Como organizador, quero receber a minha parte de cada venda automaticamente na minha conta, para não depender de repasse manual da plataforma.

**Hoje**
O repasse depende de o organizador colar a carteira do Asaas em Configurações. Se ele não preencher, **100% do valor fica na conta da plataforma**, e a carteira informada não é validada.

**Critérios de aceite**
- [ ] No cadastro aprovado (TE-02), a plataforma cria a subconta Asaas do organizador ou valida a carteira informada.
- [ ] Um evento não pode ser publicado enquanto a organização não tiver recebimento ativo.
- [ ] O repasse de cada venda usa a taxa do pedido (TE-04).
- [ ] O organizador vê em Configurações se o recebimento está ativo.
- [ ] Cenário testado no sandbox com venda, repasse e estorno.

**Depende de:** TE-02, TE-04

---

### TE-07 · Homologar pagamentos no sandbox do Asaas
**Etiquetas:** Fase 0 · Pagamentos

**História**
Como dono da plataforma, quero comprovar no sandbox que Pix, cartão, recusa, estorno e avisos automáticos funcionam, para não arriscar o dinheiro de clientes reais.

**Hoje**
Os testes usam um gateway simulado. O fluxo real do Asaas ainda não foi validado.

**Critérios de aceite**
- [ ] Webhooks configurados: pagamento confirmado, recebido, vencido, excluído e estornado.
- [ ] Cada cenário executado e registrado com evidência: Pix pago, Pix vencido, cartão aprovado, cartão recusado, cartão em análise, estorno total e parcial.
- [ ] Valores do borderô conferidos com o extrato do sandbox, incluindo taxas do Asaas.
- [ ] Roteiro salvo para repetir antes de cada mudança em pagamentos.

**Depende de:** TE-06

---

### TE-08 · Conciliação automática de pedidos pendentes
**Etiquetas:** Fase 0 · Pagamentos · Infra

**História**
Como dono da plataforma, quero que pedidos com resultado incerto e avisos do Asaas que se perderam sejam conferidos sozinhos, para que ninguém pague sem receber o ingresso e o estoque não fique preso.

**Hoje**
Não há rotina agendada. Pedidos em "verificação" e estornos incertos ficam parados até alguém agir.

**Critérios de aceite**
- [ ] Rotina agendada consulta o Asaas para pedidos pendentes antigos e estornos incertos.
- [ ] Aplica as mesmas regras de hoje: confirma pagos, libera cancelados, conclui estornos.
- [ ] Casos que precisam de uma pessoa aparecem em uma lista no painel do administrador (TE-03) com alerta.

**Depende de:** TE-07

---

### TE-09 · E-mail do ingresso com entrega garantida
**Etiquetas:** Fase 0 · Comprador · Infra

**História**
Como comprador, quero receber o ingresso por e-mail mesmo que o primeiro envio falhe, para não chegar à portaria sem ele.

**Hoje**
O e-mail é enviado uma vez, sem nova tentativa, e o remetente ainda não foi validado.

**Critérios de aceite**
- [ ] Domínio próprio verificado no Resend (remetente oficial da plataforma).
- [x] Envios ficam numa fila com novas tentativas automáticas.
- [x] Botão "Reenviar ingresso" para o comprador e para o organizador.
- [ ] E-mail testado em Gmail, Outlook e celular.

**Depende de:** Nenhuma

---

### TE-10 · Colocar o site em produção com segurança
**Etiquetas:** Fase 0 · Infra

**História**
Como dono da plataforma, quero o site no meu domínio, com backup e monitoramento de erros, para poder oferecer o serviço a clientes com confiança.

**Critérios de aceite**
- [ ] Hospedagem de produção definida (ex.: Vercel + Supabase em plano pago, sem pausa por inatividade) e domínio com HTTPS. _Pago; adiado._
- [ ] Ambientes separados: desenvolvimento, homologação e produção, cada um com seu banco. _Pago; adiado._
- [x] Senhas e chaves só nas variáveis do servidor, nunca no repositório. _Histórico limpo (gitleaks) e checagem no CI._
- [x] Backup diário do banco, com uma restauração testada. _Workflow pronto, liga com os segredos `BACKUP_*`; restauração testada em 10/12/2026._
- [ ] Alerta de erros (ex.: Sentry) e aviso quando o site cair. _Código e `/api/health` prontos; falta criar as contas no Sentry e no UptimeRobot._
- [ ] Publicação só acontece com o CI verde. _Job `deploy` pronto; liga quando houver projeto na Vercel._
- [x] Scripts soltos na raiz que contêm e-mails reais são removidos do repositório.

Guia para ligar cada peça: [docs/producao.md](docs/producao.md).

**Depende de:** Nenhuma

---

### TE-11 · Documentos jurídicos e política de reembolso
**Etiquetas:** Fase 0 · Jurídico

**História**
Como dono da plataforma, quero termos, contrato e política de privacidade revisados por um advogado, para fechar contratos com segurança jurídica.

**Critérios de aceite**
- [ ] Termos de uso do comprador.
- [ ] Contrato do organizador: taxa, prazo de repasse, chargeback, cancelamento de evento e responsabilidades.
- [ ] Política de privacidade conforme a LGPD (dados coletados, uso do CPF, exclusão de conta).
- [ ] Política de reembolso revisada, avaliando o direito de arrependimento do CDC (art. 49).
- [ ] O aceite fica registrado com a versão do documento aceito.

**Depende de:** TE-05

---

### TE-12 · Cancelar evento e reembolsar todos os compradores
**Etiquetas:** Fase 0 · Organizador · Pagamentos

**História**
Como organizador, quero cancelar um evento e devolver o dinheiro de todos os compradores de uma vez, para resolver um imprevisto sem fazer estorno um por um.

**Hoje**
Mudar o evento para "Cancelado" não estorna os pagamentos nem avisa os compradores.

**Critérios de aceite**
- [ ] Botão "Cancelar evento" com confirmação dupla e motivo.
- [ ] Todos os ingressos pagos entram no fluxo de estorno já existente.
- [ ] Compradores recebem e-mail informando cancelamento e reembolso.
- [ ] O painel mostra o andamento: estornados, pendentes, com problema.
- [ ] Ingressos do evento cancelado são recusados na portaria.

**Depende de:** TE-07, TE-09

---

### TE-13 · Impedir entrada dupla com o mesmo QR Code, inclusive offline
**Etiquetas:** Fase 0 · Portaria

**História**
Como segurança, quero ter certeza de que uma cópia do mesmo QR Code não seja validada em duas catracas ao mesmo tempo, para impedir que duas pessoas entrem com um único ingresso.

**Hoje**
Com internet, já é garantido: o banco aceita só a primeira leitura. Sem internet, dois aparelhos não se comunicam e podem aceitar o mesmo QR.

**Critérios de aceite**
- [x] Duas leituras simultâneas online: uma confirma e a outra mostra "Ingresso já utilizado" (teste automatizado mantido).
- [x] Modo offline limitado a um aparelho de contingência por evento, ou lista dividida por portão, para que dois aparelhos offline nunca validem o mesmo ingresso. _Escolhido: um aparelho por evento._
- [x] Ao reconectar, conflitos aparecem com nome, horário e aparelho.
- [ ] Teste com dois celulares reais, online e offline. _Automatizado com dois navegadores e rede cortada; falta repetir em celulares._

Regras em [docs/system-design.md](docs/system-design.md#um-aparelho-de-contingência-por-evento-te-13).

**Depende de:** TE-01

---

### TE-14 · Proteção contra robôs e revisão de segurança
**Etiquetas:** Fase 0 · Infra

**História**
Como dono da plataforma, quero limites contra robôs e uma revisão de segurança antes de lançar, para evitar fraude, compra em massa e vazamento de dados.

**Critérios de aceite**
- [x] Limite de tentativas por IP e por usuário em login, cadastro, checkout, cupom e check-in.
- [x] Revisão de todas as rotas antigas: permissão, upload de imagens e campos de texto.
- [x] Cabeçalhos de segurança configurados.
- [x] Relatório com o que foi encontrado e corrigido: [docs/seguranca.md](docs/seguranca.md).

**Depende de:** TE-01

---

### TE-15 · Teste de carga na abertura de vendas
**Etiquetas:** Fase 0 · Infra

**História**
Como produtor de show, quero que o site aguente a abertura de um lote concorrido, para não perder vendas nem gerar ingressos a mais.

**Critérios de aceite**
- [ ] Cenário definido (ex.: 2.000 compradores disputando um lote em 5 minutos).
- [ ] Medidos tempo de resposta, erros e conexões do banco na infraestrutura de produção.
- [ ] Nenhum ingresso vendido acima do estoque.
- [ ] Ajustes e limites documentados.

**Depende de:** TE-10

---

## 🟠 Fase 1 · Comercial — o que ajuda a fechar contratos

### TE-16 · Página "Para organizadores" com simulador de taxa
**Etiquetas:** Fase 1 · Vendas

**História**
Como dono de casa de eventos, quero entender rapidamente quanto vou pagar e quanto recebo em comparação com outras plataformas, para decidir assinar.

**Critérios de aceite**
- [ ] Página pública com benefícios, comparação de taxas e perguntas frequentes.
- [ ] Simulador: preço do ingresso × quantidade → quanto o organizador recebe.
- [ ] Botão para o cadastro de organizador (TE-02) e contato por WhatsApp.
- [ ] Espaço para depoimentos e casos de clientes.

**Depende de:** TE-02, TE-04

---

### TE-17 · Página própria de cada organização
**Etiquetas:** Fase 1 · Organizador · Vendas

**História**
Como atlética, quero um link meu (ex.: `ticketengine.com.br/atletica-x`) com meus eventos, logo e cores, para divulgar na bio do Instagram.

**Critérios de aceite**
- [ ] Cada organização tem endereço próprio, logo, capa, descrição e redes sociais.
- [ ] A página lista só os eventos daquela organização.
- [ ] Cores da marca aplicadas na página da organização e nas páginas dos seus eventos.

**Depende de:** TE-01

---

### TE-18 · Meia-entrada
**Etiquetas:** Fase 1 · Comprador · Jurídico

**História**
Como estudante, quero comprar meia-entrada informando meu documento, para pagar o valor previsto em lei.

**Critérios de aceite**
- [ ] O organizador cria ingresso "meia" no lote, com cota (a Lei 12.933/2013 limita a 40% do total; confirmar regras com advogado).
- [ ] No checkout, o comprador escolhe o tipo de benefício (estudante, PcD, jovem de baixa renda, pessoa idosa).
- [ ] Na portaria, o resultado mostra "MEIA — conferir documento".
- [ ] O borderô separa inteiras e meias.

**Depende de:** Nenhuma

---

### TE-19 · Virada automática de lote
**Etiquetas:** Fase 1 · Organizador

**História**
Como organizador, quero que o próximo lote abra sozinho quando o atual esgotar ou chegar a data, para não precisar virar lote manualmente de madrugada.

**Hoje**
Os lotes têm datas de início e fim, mas um lote esgotado não abre o próximo.

**Critérios de aceite**
- [ ] Opção por lote: "abrir quando o anterior esgotar".
- [ ] A página do evento mostra "Próximo lote em breve" quando aplicável.
- [ ] A regra funciona com muitas compras ao mesmo tempo, sem vender acima do estoque.

**Depende de:** Nenhuma

---

### TE-20 · Promoters com link de venda rastreável
**Etiquetas:** Fase 1 · Organizador · Vendas

**História**
Como atlética, quero dar a cada membro um link de venda e ver quantos ingressos cada um vendeu, para premiar quem mais vende.

**Critérios de aceite**
- [ ] Cadastro de promoters por evento, cada um com link e código próprios.
- [ ] A venda fica registrada com o promoter que a gerou.
- [ ] Ranking de vendas por promoter no painel.
- [ ] Opcional: comissão do promoter calculada no borderô.

**Depende de:** TE-01

---

### TE-21 · Exportar lista de participantes e relatórios
**Etiquetas:** Fase 1 · Organizador

**História**
Como organizador, quero baixar a lista de participantes e os relatórios de venda em planilha, para conferir com minha equipe e ter um plano B em papel na portaria.

**Critérios de aceite**
- [ ] Lista por evento em CSV/Excel: nome, CPF (com opção de mascarar), lote, situação e horário de entrada.
- [ ] Relatório de vendas por dia, lote e cupom (e por promoter, quando TE-20 existir).
- [ ] Só a equipe da organização consegue baixar.

**Depende de:** TE-01

---

### TE-22 · Painel de vendas em tempo real
**Etiquetas:** Fase 1 · Organizador

**História**
Como organizador, quero acompanhar as vendas do dia e quanto falta de cada lote, para decidir quando divulgar mais ou abrir lote extra.

**Critérios de aceite**
- [ ] Por evento: vendidos e restantes por lote, faturamento e líquido com a taxa real (TE-04).
- [ ] Gráfico de vendas por dia.
- [ ] Atualiza sem recarregar a página.

**Depende de:** TE-04

---

### TE-23 · Papéis da equipe dentro da organização
**Etiquetas:** Fase 1 · Multi-cliente · Organizador

**História**
Como dono de casa, quero convidar pessoas com acessos diferentes (gestor, financeiro, portaria só de um evento), para que cada um veja apenas o que precisa.

**Critérios de aceite**
- [ ] Papéis: dono, gestor, financeiro e portaria.
- [ ] Convite por e-mail; a pessoa aceita e entra na organização.
- [ ] Portaria pode ser limitada a eventos específicos e removida após o evento.
- [ ] Financeiro vê borderô e relatórios, mas não edita eventos.

**Depende de:** TE-01

---

### TE-24 · Nota fiscal da comissão
**Etiquetas:** Fase 1 · Jurídico · Pagamentos

**História**
Como dono da plataforma, quero emitir a nota fiscal da comissão para cada organização, para cumprir minhas obrigações e atender casas que exigem nota.

**Critérios de aceite**
- [ ] Total de comissão por organização e mês disponível no painel do administrador.
- [ ] Emissão de NFS-e (manual no início ou integrada a um emissor).
- [ ] Organização consegue baixar suas notas.

**Depende de:** TE-03, TE-04

---

### TE-25 · Excluir conta e dados pessoais (LGPD)
**Etiquetas:** Fase 1 · Comprador · Jurídico

**História**
Como comprador, quero pedir a exclusão da minha conta e dos meus dados, para exercer meu direito previsto na LGPD.

**Critérios de aceite**
- [ ] Opção "Excluir minha conta" em Minha conta.
- [ ] Dados pessoais anonimizados, mantendo os registros de venda exigidos por lei.
- [ ] Confirmação por e-mail e prazo informado.

**Depende de:** TE-11

---

### TE-26 · Compartilhamento bonito e SEO
**Etiquetas:** Fase 1 · Vendas

**História**
Como organizador, quero que o link do evento apareça com capa, nome e data no WhatsApp e no Instagram, para que a divulgação converta mais.

**Critérios de aceite**
- [ ] Prévia de link (Open Graph) com capa, título, data e local.
- [ ] Botão "Compartilhar" na página do evento.
- [ ] Páginas de evento indexáveis pelo Google.

**Depende de:** Nenhuma

---

### TE-27 · Perguntas frequentes por evento
**Etiquetas:** Fase 1 · Organizador

**História**
Como organizador, quero cadastrar perguntas frequentes do meu evento, para reduzir as dúvidas no Instagram e no WhatsApp.

**Critérios de aceite**
- [ ] Na edição do evento, seção FAQ com adicionar, editar e excluir perguntas.
- [ ] Na página pública, seção "Dúvidas frequentes" em formato sanfona.

**Depende de:** Nenhuma

---

## 🟡 Fase 2 · Diferenciais — motivos para escolherem você

### TE-28 · QR Code dinâmico contra print
**Etiquetas:** Fase 2 · Portaria

**História**
Como segurança, quero que o QR Code mude a cada poucos segundos no celular do comprador, para que print ou foto repassada não funcione.

**Critérios de aceite**
- [ ] QR com código que muda com o tempo e é assinado pela plataforma.
- [ ] A portaria aceita apenas códigos dentro da janela de tempo.
- [ ] Alternativa definida para quem precisa do ingresso impresso.
- [ ] Funciona na portaria offline.

**Depende de:** TE-13

---

### TE-29 · Parcelamento no cartão
**Etiquetas:** Fase 2 · Pagamentos · Comprador

**História**
Como comprador de um show caro, quero parcelar no cartão, para conseguir comprar o ingresso.

**Hoje**
Recusado de propósito: o sistema não registra parcelas nem como estornar cada uma.

**Critérios de aceite**
- [ ] Modelo de dados para parcelas e para o estorno de compras parceladas.
- [ ] Organizador define número máximo de parcelas e quem paga os juros.
- [ ] Comprador vê valor de cada parcela e total antes de pagar.
- [ ] Cenários testados no sandbox.

**Depende de:** TE-07

---

### TE-30 · Lembretes e avisos ao comprador
**Etiquetas:** Fase 2 · Comprador

**História**
Como comprador, quero receber um lembrete no dia anterior com meu ingresso e avisos de mudança de horário ou local, para não perder o evento.

**Critérios de aceite**
- [ ] Lembrete automático por e-mail um dia antes, com acesso ao QR.
- [ ] Organizador envia aviso a todos os compradores de um evento.
- [ ] Opcional: envio por WhatsApp.

**Depende de:** TE-09

---

### TE-31 · Lista de espera para evento esgotado
**Etiquetas:** Fase 2 · Comprador · Vendas

**História**
Como comprador, quero entrar numa lista de espera quando o evento esgotar, para ser avisado se abrir lote extra ou sobrar ingresso.

**Critérios de aceite**
- [ ] Botão "Avise-me" em evento esgotado.
- [ ] Organizador vê quantas pessoas estão na lista.
- [ ] Aviso automático quando novos ingressos são liberados.

**Depende de:** TE-09

---

## ⚪ Fase 3 · Futuro

### TE-32 · Domínio próprio da casa (white-label completo)
**Etiquetas:** Fase 3 · Multi-cliente

**História**
Como casa de eventos, quero vender no meu próprio domínio (ex.: `ingressos.minhacasa.com.br`) com a minha marca, para que o cliente sinta que está comprando direto comigo.

**Critérios de aceite**
- [ ] Organização configura um domínio próprio e o site responde nele com HTTPS.
- [ ] Logo, cores e nome da casa em todas as páginas e e-mails.

**Depende de:** TE-17

---

### TE-33 · Mapa 3D do local
**Etiquetas:** Fase 3 · Comprador

**História**
Como organizador, quero mostrar um mapa 3D interativo do local, com palcos, bares, banheiros e camarotes, para o comprador visualizar o espaço antes de comprar.

**Critérios de aceite**
- [ ] Botão "Abrir mapa 3D" na página do evento.
- [ ] Mapa com giro e zoom por mouse e toque.
- [ ] Opcional: pontos clicáveis nas áreas importantes.

**Depende de:** modelo 3D do local feito por um designer

---

## ✅ Já concluído

Cartões do backlog anterior que já estão no código, para registrar na coluna Concluído:

- Apelido (@nickname) único com validação.
- Entrar com Google.
- Foto de perfil com recorte.
- Lista "Quem vai" no evento, com opção de se ocultar.
- Esqueci minha senha.
- Identidade visual preto e amarelo.
- Barra de navegação com botões diretos.

Também já existem e não precisam de cartão: compra com Pix e cartão à vista, cupons, cortesias, transferência de titular, reembolso proporcional, borderô em PDF e portaria com câmera e lista offline.

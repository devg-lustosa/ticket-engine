# Segurança: limites, cabeçalhos e revisão (TE-14)

Revisão feita em 19/12/2026 lendo o código de todas as rotas de API, das Server Actions e dos serviços que elas chamam. Não é um teste de invasão: nenhum ambiente publicado foi atacado, e dependências não foram auditadas nesta rodada.

Gravidade: **média** = afeta outras pessoas ou organizações; **baixa** = exige condição incomum ou tem efeito pequeno. Nada crítico ou alto foi encontrado.

## O que foi encontrado e corrigido

| # | Achado | Gravidade | Correção |
|---|---|---|---|
| 1 | A capa do evento era gravada sem validação. Um caminho com `?` fazia o `next/image` lançar erro e podia tirar do ar o catálogo de **todas** as organizações. A foto de perfil tinha a mesma origem de problema | Média | Validação ao gravar ([event-input.ts](../src/lib/event-input.ts)) e filtro ao ler ([images.ts](../src/lib/images.ts)): uma capa inválida antiga some, a página continua |
| 2 | "Quem vai" mostrava só o primeiro nome, mas a página pública levava o **nome completo** e o id interno de cada comprador | Média | O servidor envia só primeiro nome, nickname e foto |
| 3 | O envio de foto aceitava qualquer tipo declarado pelo navegador (HTML, SVG), sem limite de tamanho, para um endereço público | Média | Tipo definido pelos bytes do arquivo (PNG, JPEG, WebP), até 2 MB; nome e extensão definidos pelo servidor |
| 4 | Códigos de cupom podiam ser testados sem login e sem limite | Média | Exige sessão e tem limite por pessoa e por IP |
| 5 | O perfil aceitava nickname fora das regras (`Admin` ao lado de `admin`), CPF inválido e CPF de outra conta com pontuação diferente; devolvia o cadastro inteiro | Média | Mesmas regras em todas as entradas ([user-input.ts](../src/lib/user-input.ts)); CPF novo é gravado só com dígitos; a resposta não traz dados |
| 6 | O cadastro local copiava nome, CPF e foto dos metadados do Supabase, que a própria pessoa controla. Um CPF repetido deixava a conta sem cadastro | Baixa | Metadados validados; CPF inválido ou repetido fica vazio ([account.service.ts](../src/services/account.service.ts)) |
| 7 | Criar evento e cupom não tinha a validação da edição (preço negativo, desconto acima de 100%, datas inválidas, endereço livre) | Baixa | A mesma validação nas duas telas |
| 8 | O retorno do login (`next`) podia apontar para outro site | Baixa | Só caminhos internos |
| 9 | Trocar senha, foto, perfil e carteira Asaas não conferia a origem da requisição; a carteira aceitava qualquer texto | Baixa | Origem conferida e formato validado |
| 10 | Senha mínima de 6 caracteres em uma tela e 8 em outra; trocar a senha não encerrava os outros aparelhos | Baixa | 8 em todas; as outras sessões são encerradas |
| 11 | Os cookies da sessão podiam ser lidos por JavaScript | Baixa | `HttpOnly`, e `Secure` quando o site usa HTTPS |
| 12 | O IP era lido do começo de `x-forwarded-for`, trecho que o cliente pode escrever | Baixa | Usa o endereço acrescentado pelo proxy ([client-ip.ts](../src/lib/client-ip.ts)) |
| 13 | Nada impedia publicar com o `TICKET_SECRET_HASH` de exemplo, que é público | Baixa | Em produção, o exemplo, vazio ou curto impede a emissão |

## O que foi conferido e estava certo

- Isolamento entre organizações em eventos, cupons, cortesias, borderô, ingressos, equipe e portaria (404 ou 403 para quem é de fora).
- Reembolso, transferência, reenvio e situação do ingresso só para o dono; administração só para o administrador da plataforma (404 para os demais).
- Preço, taxa e desconto calculados no servidor; webhook e agendador comparam o segredo em tempo constante.
- Banco: RLS ligado em todas as tabelas e nenhuma política aberta, então a chave pública do Supabase não lê nem altera dados. A migração `rate_limits` grava isso no repositório, para valer também em um banco novo.

## Limites de tentativas

Contadores no PostgreSQL ([rate-limit.service.ts](../src/services/rate-limit.service.ts)), valendo para todas as instâncias do servidor. A chave é um hash: IP e e-mail não ficam legíveis. Passou do limite, a API responde `429` com `Retry-After`, e a tela diz quanto esperar.

| Ação | Por pessoa ou conta | Por IP |
|---|---|---|
| Login (só erros contam) | 10 por conta e IP, 50 por conta, em 15 min | 100 em 15 min |
| Cadastro | 5 por e-mail, por hora | 60 por hora |
| Recuperar senha | 5 por e-mail, por hora | 30 por hora |
| Checkout | 30 em 10 min | 300 em 10 min |
| Cupom | 20 em 10 min | 200 em 10 min |
| Check-in | 1.200 por minuto | 3.000 por minuto |
| Trocar senha / foto / perfil | 10 / 20 / 30 por hora | — |
| Pedido de organizador / equipe | 10 / 60 por hora | — |
| Cortesia (envia e-mail) | 60 em 10 min | — |

- Os limites por IP são folgados: numa faculdade ou na fila da casa, muita gente sai pelo mesmo IP.
- O check-in é alto porque o aparelho envia de uma vez a fila guardada sem internet. Se receber `429`, ele mantém a fila e tenta de novo.
- Se a tabela de contadores falhar, a ação **passa** e o erro vai para o log: o limite não pode derrubar login nem venda.
- Contadores vencidos são apagados pelo agendador de e-mails e, às vezes, pelo login.

## Cabeçalhos

Em todas as respostas ([security-headers.ts](../src/config/security-headers.ts)): `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` (câmera só para o próprio site), `Cross-Origin-Opener-Policy` e, com HTTPS, `Strict-Transport-Security`. `X-Powered-By` foi removido.

A política bloqueia scripts e conexões de outros sites, molduras, plugins e formulários para fora. Ela ainda permite scripts embutidos (`'unsafe-inline'`): bloqueá-los exigiria um código por requisição e tiraria o cache estático das páginas de evento. **Ao usar um serviço externo novo no navegador** (mapa, imagem, análise), acrescente o endereço nesse arquivo; para imagens, em [image-hosts.ts](../src/config/image-hosts.ts).

## O que continua em aberto

**Configurar antes de lançar** (fora do código):

1. Trocar `TICKET_SECRET_HASH` na hospedagem por um valor aleatório. Ingressos já emitidos continuam válidos.
2. No Supabase → Authentication: senha mínima de 8 e revisar os limites de envio e de login. A chave pública permite chamar o Auth direto, sem passar pelos limites do site.
3. No Supabase → Authentication, ligar CAPTCHA quando houver domínio: os limites seguram insistência, mas não uma rede grande de robôs.
4. No Supabase → Storage, limitar o bucket `avatars` a PNG, JPEG e WebP de até 2 MB, como segunda barreira.

**Decisões do dono:**

- "Quem vai" mostra o comprador por padrão; ele precisa se esconder no perfil. Pela LGPD, o mais seguro é o contrário.
- A página pública envia ao navegador a quantidade vendida de cada lote; concorrentes podem acompanhar as vendas.
- O repasse vai para a carteira de quem criou o evento, mesmo que a pessoa saia da organização. Resolve-se na TE-06.

**Limites desta revisão:** hospedagem real, dependências e carga não foram testadas (a carga é a TE-15).

## Testes

- `test/unit/security.test.ts`: IP, imagens, campos, cabeçalhos e segredo.
- `test/integration/security.test.ts`: limites (inclusive simultâneos), conta, foto, perfil, eventos, cupons e carteira.
- `test/e2e/http.test.mjs`: cabeçalhos nas respostas reais e limite de cupom.
- `test/browser/journeys.spec.ts`: dez telas sem violar a política, sessão fora do alcance de scripts e bloqueio do login.

Rodada de 19/12/2026: unidade 88/88, integração 101/101, HTTP 27/27, navegador 32/32, lint, tipos e build. Com o build de produção, o mapa (Mapbox) e o botão "Continuar com Google" foram conferidos no navegador sob a política; o login com Google não foi concluído.

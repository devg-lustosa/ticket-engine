# Ticket Engine

Plataforma de venda e validação de ingressos para casas de show, atléticas e produtores. Cada organização vende seus eventos, recebe a parte dela de cada venda direto na conta (split do Asaas) e valida a entrada com QR Code, inclusive sem internet na portaria.

![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React 19](https://img.shields.io/badge/React-19-149eca?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-5.22-2d3748?logo=prisma)
![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-336791?logo=postgresql&logoColor=white)
![Node 24](https://img.shields.io/badge/Node-24-5fa04e?logo=node.js&logoColor=white)

## Sumário

- [O que a plataforma faz](#o-que-a-plataforma-faz)
- [Arquitetura](#arquitetura)
- [Como rodar](#como-rodar)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Comandos](#comandos)
- [Testes](#testes)
- [CI e publicação](#ci-e-publicação)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Documentação](#documentação)
- [Estado atual](#estado-atual)

## O que a plataforma faz

| Perfil | Principais recursos |
|---|---|
| **Comprador** | Catálogo de eventos, compra com Pix ou cartão à vista, cupom de desconto, ingressos com QR Code, troca do participante, reenvio do ingresso por e-mail e pedido de reembolso. |
| **Organizador** | Eventos e lotes, cupons, cortesias, equipe (organizadores e portaria), painel de vendas e borderô em PDF com comissão, estornos e líquido. |
| **Portaria** | Leitura do QR Code, lista de eventos da organização e validação sem internet em um único aparelho de contingência por evento, com sincronização quando a internet volta. |
| **Administrador da plataforma** | Aprovar, suspender ou reativar organizações, acompanhar vendas e comissão por período e definir a taxa de cada contrato. |

Quem quer vender pede a conta em `/quero-vender`; o administrador analisa e aprova em `/admin`.

**Regras que valem para todos**

- **Organizações isoladas.** Cada evento pertence a uma organização, e a equipe só vê e opera o que é dela.
- **Taxa por contrato.** Cada organização tem sua porcentagem e, se quiser, um mínimo por ingresso. O pedido grava a taxa da compra, e o repasse do Asaas usa essa taxa.
- **Pagamento confiável.** O webhook do Asaas é autenticado e idempotente. Estoque e cupom ficam reservados enquanto o Pix não é pago, e o estorno é limitado ao valor pago.
- **E-mails com nova tentativa.** Os ingressos saem por uma fila que tenta de novo quando o envio falha.

## Arquitetura

Um único app Next.js (App Router) com páginas, Server Actions e APIs no mesmo deploy. Não há microsserviços, fila externa nem Redis.

```mermaid
flowchart LR
  Users[Comprador · Organizador · Portaria · Admin] --> Next[Next.js · páginas e APIs]
  Next --> Services[Serviços · checkout, pagamento, estorno, vendas, portaria]
  Services --> DB[(PostgreSQL · Prisma)]
  Next --> Auth[Supabase Auth e Storage]
  Services --> Asaas[Asaas · Pix, cartão, split, estorno]
  Asaas -->|webhook autenticado| Next
  Services --> Resend[Resend · e-mails]
```

| Camada | Tecnologia |
|---|---|
| Interface | Next.js 16, React 19, Tailwind CSS 4, lucide-react |
| Dados | PostgreSQL 17 com Prisma 5.22 |
| Login e arquivos | Supabase Auth e Storage |
| Pagamentos | Asaas (Pix, cartão à vista, split e estorno) |
| E-mail | Resend com React Email |
| Portaria offline | IndexedDB no navegador (idb-keyval) |
| Erros em produção | Sentry, opcional |

Detalhes de entidades, fluxos e limites estão no [System Design](docs/system-design.md).

## Como rodar

**Pré-requisitos:** Node 24 e Docker Desktop com a engine Linux. O Supabase CLI já vem nas dependências do projeto.

```bash
git clone https://github.com/devg-lustosa/ticket-engine.git
cd ticket-engine
npm ci --include=dev
npm run local:up
```

O `local:up` sobe o Supabase deste projeto no Docker, aplica as migrações, gera o Prisma e inicia o app. Num clone sem `.env`, ele cria a configuração local com o Asaas em sandbox.

| Serviço | Endereço |
|---|---|
| Aplicação | http://localhost:3000 |
| Supabase Studio | http://localhost:54323 |
| Caixa de e-mails do Auth | http://localhost:54324 |
| PostgreSQL | porta `54322` |

Use `npm run local:status` para ver se está tudo no ar e `npm run local:down` para parar sem perder dados. Se preferir manter o terminal aberto, use `npm run dev`. Problemas comuns, como porta ocupada no Windows, estão em [Desenvolvimento local](docs/desenvolvimento-local.md).

**Primeiro administrador.** Não há tela para isso, de propósito. Depois de a pessoa entrar uma vez no site:

```bash
node --env-file=.env scripts/platform-admin.mjs grant pessoa@exemplo.com
```

## Variáveis de ambiente

Copie o [.env.example](.env.example) para `.env`. Ele explica cada variável.

| Variável | Para que serve | Obrigatória |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Login e arquivos | Sim |
| `DATABASE_URL`, `DIRECT_URL` | Banco do app e banco das migrações | Sim |
| `NEXT_PUBLIC_SITE_URL` | Endereço público, usado em links e na checagem de origem | Sim |
| `TICKET_SECRET_HASH` | Assina o QR Code dos ingressos. Não troque depois de vender. | Sim |
| `ASAAS_API_KEY`, `ASAAS_WEBHOOK_SECRET`, `ASAAS_ENV` | Cobrança, split e webhook (`sandbox` ou `production`) | Para vender |
| `ENABLE_CREDIT_CARD` | Mostra o cartão à vista no checkout | Não |
| `RESEND_API_KEY`, `EMAIL_FROM` | Envio dos ingressos. `EMAIL_FROM` exige domínio verificado no Resend. | Para enviar e-mail |
| `CRON_SECRET` | Protege o agendador da fila de e-mails | Em produção |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | Mapa na página do evento | Não |
| `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | Alerta de erros | Não |

Nunca faça commit do `.env`. O CI procura segredos em todo o histórico com o gitleaks.

## Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | App em modo de desenvolvimento |
| `npm run build` / `npm start` | Build e servidor de produção |
| `npm run local:up` / `local:status` / `local:down` | Ambiente local gerenciado (Supabase no Docker e app) |
| `npm run lint` | ESLint |
| `npm run check:ui` | Confere se todo botão de ícone tem tooltip e nome acessível |
| `npm test` | Testes unitários |
| `npm run test:integration` | Integração com PostgreSQL descartável (Testcontainers) |
| `npm run test:e2e:server` → `test:e2e:http` → `test:e2e:stop` | HTTP de ponta a ponta com login real e Asaas simulado |
| `npm run test:browser` | Jornadas no Chromium com Playwright, em desktop e celular |

## Testes

| Suíte | Onde | O que cobre |
|---|---|---|
| Unitários | `test/unit` | Dinheiro em centavos, taxa da plataforma, validações e regras sem banco |
| Integração | `test/integration` | Serviços e rotas contra um PostgreSQL descartável: concorrência de estoque, estorno, webhook, isolamento entre organizações, administração e taxa |
| E2E HTTP | `test/e2e` | Rotas reais com Supabase Auth local, banco próprio e simulador do Asaas |
| Navegador | `test/browser` | Jornadas por perfil, teclado, tema, compra Pix e portaria em 1440 px e 375 px |

Os testes nunca usam o banco de desenvolvimento nem os seeds. A integração exige Docker. No Windows, se o Testcontainers não achar o Docker Desktop:

```powershell
$env:DOCKER_HOST='npipe:////./pipe/dockerDesktopLinuxEngine'
```

Resultados e limites de cada rodada: [Validação local](docs/testes-locais.md).

## CI e publicação

O workflow [verify.yml](.github/workflows/verify.yml) roda em todo pull request e em todo push na `main`:

1. **secrets:** gitleaks em todo o histórico.
2. **verify:** lint, `check:ui`, testes unitários, integração e build.
3. **browser:** jornadas Playwright com Supabase próprio.
4. **deploy:** só na `main` e só com tudo verde. Aplica as migrações e publica na Vercel.

Também há um [backup diário criptografado](.github/workflows/backup.yml) do banco e um [agendador da fila de e-mails](.github/workflows/emails-cron.yml) a cada 15 minutos. Cada peça fica desligada até os segredos serem cadastrados. Como ligar: [Produção](docs/producao.md).

## Estrutura do repositório

```text
src/
  app/          páginas e rotas de API (comprador, organizador, portaria, admin)
  components/   componentes de interface
  services/     regras de negócio: checkout, pagamento, estorno, vendas, portaria, plataforma
  lib/          utilidades: Asaas, Supabase, dinheiro, taxa, autenticação de API
  emails/       modelos de e-mail (React Email)
prisma/         schema e migrações
test/           unit, integration, e2e e browser
scripts/        ambiente local, backup e administração
docs/           documentação técnica
```

## Documentação

| Documento | Conteúdo |
|---|---|
| [System Design](docs/system-design.md) | Stack, entidades, fluxos de compra, estorno, portaria, taxa e limites |
| [Design System](docs/design-system.md) | Jornadas por perfil, navegação, componentes e acessibilidade |
| [Segurança](docs/seguranca.md) | Revisão das rotas, limites de tentativas, cabeçalhos e o que falta configurar |
| [Produção](docs/producao.md) | Saúde, alerta de erros, backup, agendadores e publicação |
| [Desenvolvimento local](docs/desenvolvimento-local.md) | Ambiente gerenciado, diagnóstico e Playwright |
| [Validação local](docs/testes-locais.md) | Resultados das rodadas de teste e comandos E2E |
| [Relatório da implementação](docs/relatorio-implementacao.md) | Correções, trade-offs e pendências |
| [Revisão técnica](docs/revisao-tecnica.md) | Achados corrigidos e evidências |
| [Backlog](BACKLOG.md) | Histórias (TE-xx) e critérios de aceite |
| [Guia para agentes](AGENTS.md) | Comandos e convenções para quem automatiza o projeto |

## Estado atual

- Pix, cartão à vista, split e estorno funcionam no **sandbox** do Asaas.
- O envio de e-mail para qualquer pessoa depende de um domínio verificado no Resend (`EMAIL_FROM`). Sem ele, só o dono da conta Resend recebe.
- A publicação automática e o backup estão prontos, mas desligados até os segredos serem cadastrados.
- Build e testes aprovados não significam produção homologada. O que foi exercitado e o que falta está no [relatório](docs/relatorio-implementacao.md) e no [backlog](BACKLOG.md).

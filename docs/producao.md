# Produção: o que já está pronto e como ligar

Tudo aqui é gratuito e fica **desligado sem erro** até os segredos serem cadastrados. Nada muda no site enquanto isso.

| Peça | Onde | Liga quando |
|---|---|---|
| Verificação de saúde | `GET /api/health` | já funciona |
| Alerta de erros | Sentry (`src/instrumentation*.ts`) | `NEXT_PUBLIC_SENTRY_DSN` no servidor |
| Aviso de site fora do ar | UptimeRobot (externo) | criar o monitor |
| Backup diário criptografado | `.github/workflows/backup.yml` | segredos `BACKUP_*` |
| Fila de e-mails a cada 15 min | `.github/workflows/emails-cron.yml` | segredos `SITE_URL` e `CRON_SECRET` |
| Segredos barrados no CI | job `secrets` em `verify.yml` | já funciona |
| Publicação só com CI verde | job `deploy` em `verify.yml` | segredos da Vercel |

Os segredos ficam em GitHub → repositório → **Settings → Secrets and variables → Actions**. Nunca no código nem em `.env` versionado.

## Verificação de saúde

`GET /api/health` (ou `HEAD`) responde `200 {"status":"ok","database":"ok"}` quando o site e o banco respondem, e `503` quando o banco não responde em 3 segundos. Não exige login, não passa pelo proxy de sessão e não mostra detalhes internos.

## Aviso de site fora do ar (UptimeRobot, grátis)

1. Crie a conta em uptimerobot.com.
2. **New monitor → HTTP(s)**, URL `https://<seu-site>/api/health`, intervalo de 5 minutos.
3. Em **Alert contacts**, deixe o seu e-mail (ou o app no celular).

O aviso chega quando o site cai ou quando o banco para de responder (inclusive se o Supabase gratuito pausar).

## Alerta de erros (Sentry, grátis)

1. Crie a conta em sentry.io e um projeto **Next.js**.
2. Copie o DSN (Settings → Projects → Client Keys). O DSN não é segredo; ele vai para o navegador.
3. Na hospedagem, cadastre `NEXT_PUBLIC_SENTRY_DSN` e, se quiser, `NEXT_PUBLIC_SENTRY_ENVIRONMENT=production`. Como é `NEXT_PUBLIC_`, precisa de um novo build.

O que vai para o Sentry: só erros (sem rastreamento de desempenho), sem cookies, corpo de formulário, parâmetros de URL, IP ou e-mail. Do usuário, só o id. O filtro fica em `src/lib/observability.ts` e tem teste em `test/unit/observability.test.ts`.

Sem `withSentryConfig`, os erros do navegador aparecem com o código minificado. Para ver o código original, adicione `withSentryConfig` no `next.config.ts` com um `SENTRY_AUTH_TOKEN`; isso pode ficar para depois.

## Backup diário criptografado

Todo dia às 03:00 (Brasília), o GitHub Actions:

1. copia os esquemas `public` e `auth` com `pg_dump` 17, criptografando com AES-256 durante a cópia (o arquivo sem criptografia nunca é gravado);
2. restaura a cópia num PostgreSQL vazio e descartável e confere as migrações e a contagem de usuários, organizações, eventos e ingressos (o resultado aparece no resumo da execução);
3. guarda o arquivo criptografado por 30 dias, como artefato da execução.

O repositório é **público**: qualquer pessoa logada no GitHub pode baixar os artefatos. Por isso a criptografia é obrigatória, e a senha nunca pode ir para o repositório.

### Ligar

1. Gere uma senha longa (24+ caracteres) e guarde-a **também fora do GitHub** (gerenciador de senhas). Sem ela, a cópia não serve para nada.
2. Cadastre os segredos:
   - `BACKUP_DATABASE_URL`: a conexão **direta** (porta 5432), a mesma do `DIRECT_URL`.
   - `BACKUP_PASSPHRASE`: a senha do passo 1.
3. Em **Actions → Backup do banco → Run workflow**, rode uma vez e confira o resumo.

Se o backup falhar, o GitHub manda e-mail para quem alterou o agendamento por último. Em repositório público sem nenhuma atividade por 60 dias, o GitHub desliga os agendamentos; basta reativar em Actions.

### Restaurar de verdade

Baixe o artefato `backup-banco` da execução desejada e, com PostgreSQL 17 e gpg instalados:

```bash
gpg --decrypt ticket-engine-AAAAMMDDTHHMMSSZ.dump.gpg > banco.dump
pg_restore --dbname="<conexão direta do banco NOVO>" --no-owner --no-privileges --schema=public banco.dump
rm banco.dump   # contém CPF e e-mails sem criptografia
```

- Restaure num **projeto Supabase novo**. Nunca por cima do banco em uso.
- A cópia também tem o esquema `auth` (as contas de login). Ele só existe dentro de um projeto Supabase; para restaurá-lo, siga o guia de migração entre projetos da documentação do Supabase. O comando acima restaura só os dados da plataforma.
- Para só conferir uma cópia, use `scripts/backup/db-restore-check.sh`: ele recusa bancos que já têm tabelas.

O teste de restauração foi feito em 10/12/2026 com o banco hospedado: 6 migrações, 6 usuários, 2 organizações, 1 evento e 54 ingressos voltaram; senha errada e banco não vazio foram recusados.

## Fila de e-mails a cada 15 minutos

O agendador gratuito do GitHub chama `GET /api/cron/emails` com `Authorization: Bearer <CRON_SECRET>`. Cadastre os segredos `SITE_URL` (ex.: `https://ticket-engine.vercel.app`) e `CRON_SECRET` (o mesmo valor do servidor). O GitHub pode atrasar alguns minutos; a fila tolera isso.

## Segredos barrados no CI

O job **Segredos no repositório** roda o gitleaks em todo o histórico a cada push e PR, e falha se encontrar uma senha ou chave. Em 10/12/2026 o histórico inteiro (72 commits) estava limpo.

Recomendado, grátis em repositório público: em **Settings → Code security**, ligue **Secret scanning** e **Push protection**. Assim o próprio GitHub bloqueia o push antes de a chave chegar ao repositório.

## Publicação só com CI verde (Vercel)

O `vercel.json` desliga a publicação automática da Vercel a cada push. Quem publica é o job **Publicar em produção**, que só roda em push na `main` e só depois de *Segredos*, *Verificar* e *Navegador* passarem. Antes de publicar, ele aplica as migrações no banco de produção.

### Ligar

1. Crie o projeto na Vercel importando o repositório e cadastre as variáveis do `.env.example` em **Settings → Environment Variables** (Production).
2. Gere um token em vercel.com/account/tokens.
3. Pegue `orgId` e `projectId` rodando `npx vercel link` localmente (ficam em `.vercel/project.json`, que é ignorado pelo Git).
4. No GitHub, em **Settings → Environments**, crie o ambiente `production` e cadastre nele `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` e `PRODUCTION_DIRECT_URL` (conexão direta do banco de produção).
5. Recomendado: em **Settings → Branches**, proteja a `main` exigindo os checks *Verificar aplicação*.

O plano gratuito da Vercel (Hobby) é só para uso não comercial; para vender ingressos, use o plano Pro. O HTTPS no endereço `.vercel.app` é gratuito; o domínio próprio depende do cartão do Resend/domínio.

## O que continua pago (fica para depois)

- **Domínio próprio:** cerca de R$ 40 por ano no Registro.br; serve para o site e para o e-mail.
- **Supabase sem pausa e com backup automático:** plano Pro. O gratuito pausa por inatividade.
- **Ambientes separados** (desenvolvimento, homologação e produção, cada um com seu banco): o Supabase gratuito tem limite de projetos ativos.
- **Hospedagem comercial:** Vercel Pro.

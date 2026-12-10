#!/usr/bin/env bash
# Restaura uma cópia criptografada num banco VAZIO e confere se os dados voltaram.
# Restaura só o esquema public (o esquema auth depende de um projeto Supabase).
#
# Uso: RESTORE_DATABASE_URL=... BACKUP_PASSPHRASE=... scripts/backup/db-restore-check.sh arquivo.dump.gpg
# Requer pg_restore 17, psql e gpg.
set -euo pipefail

file="${1:?informe o arquivo .dump.gpg}"
: "${RESTORE_DATABASE_URL:?defina RESTORE_DATABASE_URL (banco vazio e descartável)}"
: "${BACKUP_PASSPHRASE:?defina BACKUP_PASSPHRASE}"

query() { psql "$RESTORE_DATABASE_URL" --no-psqlrc --tuples-only --no-align --set ON_ERROR_STOP=1 -c "$1"; }

# Proteção: nunca restaurar por cima de um banco que já tem tabelas.
existing="$(query "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
if [ "$existing" != "0" ]; then
  echo "o banco de destino não está vazio ($existing tabelas em public); restauração cancelada" >&2
  exit 1
fi

gpg --batch --quiet --decrypt --pinentry-mode loopback --passphrase-fd 3 "$file" 3<<<"$BACKUP_PASSPHRASE" \
  | pg_restore --dbname="$RESTORE_DATABASE_URL" --schema=public --no-owner --no-privileges --exit-on-error

migrations="$(query "SELECT count(*) FROM public._prisma_migrations WHERE finished_at IS NOT NULL")"
if [ "$migrations" = "0" ]; then
  echo "restauração sem migrações aplicadas; cópia inválida" >&2
  exit 1
fi

echo "Restauração conferida: $migrations migrações"
for table in users organizations events tickets; do
  echo "  $table: $(query "SELECT count(*) FROM public.\"$table\"")"
done

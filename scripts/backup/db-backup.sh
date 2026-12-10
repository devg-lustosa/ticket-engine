#!/usr/bin/env bash
# Cópia de segurança criptografada do banco (esquemas public e auth).
# O conteúdo sem criptografia nunca é gravado em disco: pg_dump vai direto para o gpg.
#
# Uso: BACKUP_DATABASE_URL=... BACKUP_PASSPHRASE=... scripts/backup/db-backup.sh [pasta]
# Requer pg_dump 17 e gpg. Imprime o caminho do arquivo gerado.
set -euo pipefail

: "${BACKUP_DATABASE_URL:?defina BACKUP_DATABASE_URL (conexão direta, porta 5432)}"
: "${BACKUP_PASSPHRASE:?defina BACKUP_PASSPHRASE}"
if [ "${#BACKUP_PASSPHRASE}" -lt 24 ]; then
  echo "BACKUP_PASSPHRASE precisa ter pelo menos 24 caracteres" >&2
  exit 1
fi

out_dir="${1:-backup}"
mkdir -p "$out_dir"
file="$out_dir/ticket-engine-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"

pg_dump "$BACKUP_DATABASE_URL" \
  --format=custom --no-owner --no-privileges \
  --schema=public --schema=auth \
  | gpg --batch --yes --quiet --symmetric --cipher-algo AES256 \
      --pinentry-mode loopback --passphrase-fd 3 \
      --output "$file" 3<<<"$BACKUP_PASSPHRASE"

if [ ! -s "$file" ]; then
  echo "cópia vazia: $file" >&2
  exit 1
fi
echo "$file"

-- TE-02: cadastro de organizador pelo site.
-- O pedido é uma organização PENDING com os dados do formulário; a recusa vira REJECTED.
-- A fila de e-mails passa a levar também o resultado do pedido (organização em vez de ingresso).

-- AlterEnum (PostgreSQL 12+ aceita vários ADD VALUE na mesma migração, desde que não sejam usados nela)
ALTER TYPE "EmailReason" ADD VALUE 'ORGANIZATION_APPROVED';
ALTER TYPE "EmailReason" ADD VALUE 'ORGANIZATION_REJECTED';

-- AlterEnum
ALTER TYPE "OrganizationStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "email_deliveries" ADD COLUMN     "organization_id" TEXT,
ALTER COLUMN "ticket_id" DROP NOT NULL,
ALTER COLUMN "qr_hash" DROP NOT NULL;

-- Cada envio é de um ingresso (com o QR vigente) ou de uma organização.
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_target_check"
  CHECK (("ticket_id" IS NOT NULL AND "qr_hash" IS NOT NULL) OR "organization_id" IS NOT NULL);

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "city" TEXT,
ADD COLUMN     "contact_name" TEXT,
ADD COLUMN     "contact_phone" TEXT,
ADD COLUMN     "document" TEXT,
ADD COLUMN     "requested_by_id" TEXT,
ADD COLUMN     "state" TEXT;

-- CreateIndex
CREATE INDEX "email_deliveries_organization_id_idx" ON "email_deliveries"("organization_id");

-- CreateIndex
CREATE INDEX "organizations_requested_by_id_idx" ON "organizations"("requested_by_id");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

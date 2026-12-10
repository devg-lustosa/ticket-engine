-- TE-04: taxa da plataforma definida por contrato.
-- Cada organização tem sua taxa (pontos-base) e, opcionalmente, um mínimo por ingresso.
-- O pedido guarda a taxa e o valor calculado na compra: mudar o contrato só afeta pedidos novos.

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "platform_fee_bps" INTEGER NOT NULL DEFAULT 1000,
ADD COLUMN     "platform_fee_min_per_ticket" DECIMAL(10,2);

ALTER TABLE "organizations" ADD CONSTRAINT "organizations_platform_fee_check"
  CHECK ("platform_fee_bps" BETWEEN 0 AND 10000 AND ("platform_fee_min_per_ticket" IS NULL OR "platform_fee_min_per_ticket" >= 0));

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "platform_fee" DECIMAL(10,2),
ADD COLUMN     "platform_fee_min_per_ticket" DECIMAL(10,2);

ALTER TABLE "payments" ADD CONSTRAINT "payments_platform_fee_check"
  CHECK (("platform_fee_bps" IS NULL OR "platform_fee_bps" BETWEEN 0 AND 10000)
    AND ("platform_fee" IS NULL OR ("platform_fee" >= 0 AND "platform_fee" <= "amount")));

-- Pedidos já gravados com a taxa (sempre 10% até aqui) passam a ter o valor explícito.
-- Pedidos mais antigos, sem taxa, continuam vazios e são lidos como 10%.
UPDATE "payments" SET "platform_fee" = ROUND("amount" * "platform_fee_bps" / 10000.0, 2)
WHERE "platform_fee_bps" IS NOT NULL AND "platform_fee" IS NULL;

-- CreateTable
CREATE TABLE "organization_fee_changes" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "from_bps" INTEGER NOT NULL,
    "to_bps" INTEGER NOT NULL,
    "from_min_per_ticket" DECIMAL(10,2),
    "to_min_per_ticket" DECIMAL(10,2),
    "changed_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_fee_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organization_fee_changes_organization_id_created_at_idx" ON "organization_fee_changes"("organization_id", "created_at");

-- AddForeignKey
ALTER TABLE "organization_fee_changes" ADD CONSTRAINT "organization_fee_changes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_fee_changes" ADD CONSTRAINT "organization_fee_changes_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

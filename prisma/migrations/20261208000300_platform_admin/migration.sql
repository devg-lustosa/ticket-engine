-- TE-03: papel de administrador da plataforma e situação de cada organização.
-- Organizações existentes ficam ACTIVE (continuam vendendo). Nenhum usuário vira administrador aqui:
-- o acesso é concedido depois, por script, a uma conta escolhida pelo dono da plataforma.

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "platform_admin" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "organization_status_changes" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "from_status" "OrganizationStatus" NOT NULL,
    "to_status" "OrganizationStatus" NOT NULL,
    "reason" TEXT,
    "changed_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organization_status_changes_organization_id_created_at_idx" ON "organization_status_changes"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "organizations_status_idx" ON "organizations"("status");

-- AddForeignKey
ALTER TABLE "organization_status_changes" ADD CONSTRAINT "organization_status_changes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_status_changes" ADD CONSTRAINT "organization_status_changes_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

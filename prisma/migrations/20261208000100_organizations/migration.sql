-- TE-01: cada cliente (casa, atlética ou produtor) é uma organização.
-- Eventos e equipe passam a pertencer a uma organização. Vendas e ingressos não mudam.

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('HOUSE', 'ATHLETIC', 'PRODUCER');

-- CreateTable
CREATE TABLE "organizations" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "OrganizationType" NOT NULL DEFAULT 'PRODUCER',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "organization_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("organization_id","user_id"),
    -- Comprador não é membro de equipe.
    CONSTRAINT "organization_members_role_check" CHECK ("role" IN ('ORGANIZER', 'STAFF'))
);

-- CreateIndex
CREATE INDEX "organization_members_user_id_idx" ON "organization_members"("user_id");

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Organização padrão: recebe os eventos e a equipe existentes.
-- Em um banco vazio nada é criado.
INSERT INTO "organizations" ("id", "name", "type", "updated_at")
SELECT '00000000-0000-4000-8000-000000000001', 'Organização padrão', 'PRODUCER', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "events")
   OR EXISTS (SELECT 1 FROM "users" WHERE "role" IN ('ORGANIZER', 'STAFF'));

INSERT INTO "organization_members" ("organization_id", "user_id", "role")
SELECT o."id", u."id", u."role"
FROM "users" u
JOIN "organizations" o ON o."id" = '00000000-0000-4000-8000-000000000001'
WHERE u."role" IN ('ORGANIZER', 'STAFF');

-- AlterTable
ALTER TABLE "events" ADD COLUMN "organization_id" TEXT;

UPDATE "events" SET "organization_id" = '00000000-0000-4000-8000-000000000001';

ALTER TABLE "events" ALTER COLUMN "organization_id" SET NOT NULL;

-- CreateIndex
CREATE INDEX "events_organization_id_idx" ON "events"("organization_id");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

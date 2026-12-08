import type { OrganizationType, Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";

export const ORGANIZATION_TYPE_LABELS: Record<OrganizationType, string> = {
  HOUSE: "Casa de shows",
  ATHLETIC: "Atlética",
  PRODUCER: "Produtor",
};

type Db = Prisma.TransactionClient | typeof prisma;

/** Eventos que o usuário administra: ele é organizador da organização dona do evento. */
export function managedBy(userId: string): Prisma.EventWhereInput {
  return { organization: { members: { some: { userId, role: "ORGANIZER" } } } };
}

/** Eventos cuja portaria o usuário opera: organizador ou porteiro da organização. */
export function gateBy(userId: string): Prisma.EventWhereInput {
  return { organization: { members: { some: { userId, role: { in: ["ORGANIZER", "STAFF"] } } } } };
}

export async function organizationsOf(userId: string, role?: Role) {
  const rows = await prisma.organizationMember.findMany({
    where: { userId, ...(role ? { role } : {}) },
    select: { role: true, organization: { select: { id: true, name: true, type: true } } },
    orderBy: [{ organization: { name: "asc" } }, { organizationId: "asc" }],
  });
  return rows.map(row => ({ ...row.organization, role: row.role }));
}

export type MemberOrganization = Awaited<ReturnType<typeof organizationsOf>>[number];

/**
 * Organização em que o usuário é organizador. Sem `requested`, usa a primeira.
 * Uma organização da qual ele não é organizador responde 404.
 */
export async function managedOrganization(userId: string, requested?: string | null) {
  const organizations = await organizationsOf(userId, "ORGANIZER");
  const current = requested ? organizations.find(item => item.id === requested) : organizations[0];
  if (!current) throw requested ? new ApiError(404, "Organização não encontrada.") : new ApiError(403, "Acesso negado.", "FORBIDDEN");
  return { current, organizations };
}

/**
 * Garante que a organização pode vender agora (status ACTIVE). Chame dentro da transação que cria ingressos:
 * o FOR SHARE faz uma suspensão simultânea esperar esta venda terminar, e as vendas seguintes já a enxergam.
 * Ingressos já emitidos não passam por aqui: continuam válidos na portaria.
 */
export async function assertOrganizationSelling(db: Db, organizationId: string) {
  const [row] = await db.$queryRaw<{ status: string }[]>`SELECT status FROM organizations WHERE id = ${organizationId} FOR SHARE`;
  if (row?.status !== "ACTIVE") throw new ApiError(409, "As vendas deste evento estão suspensas no momento.", "ORGANIZATION_INACTIVE");
}

/**
 * `User.role` resume os vínculos (organizador > porteiro > comprador) e só serve para navegação.
 * Bloqueia o usuário para que alterações simultâneas em organizações diferentes não deixem o resumo errado.
 */
export async function syncUserRole(db: Db, userId: string): Promise<Role> {
  await db.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  const memberships = await db.organizationMember.findMany({ where: { userId }, select: { role: true } });
  const role: Role = memberships.some(item => item.role === "ORGANIZER") ? "ORGANIZER" : memberships.length ? "STAFF" : "BUYER";
  await db.user.update({ where: { id: userId }, data: { role } });
  return role;
}

import type { OrganizationStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, requireActor } from "@/lib/api";
import { createClient } from "@/lib/supabase/server";
import { emptySales, salesByOrganization } from "@/services/sales.service";

export const ORGANIZATION_STATUS_LABELS: Record<OrganizationStatus, string> = {
  PENDING: "Em análise",
  ACTIVE: "Ativa",
  SUSPENDED: "Suspensa",
};

/** Mudanças permitidas ao administrador. Recusar um pedido em análise também usa SUSPENDED. */
const TRANSITIONS: Record<OrganizationStatus, OrganizationStatus[]> = {
  PENDING: ["ACTIVE", "SUSPENDED"],
  ACTIVE: ["SUSPENDED"],
  SUSPENDED: ["ACTIVE"],
};

/** Administrador logado, ou null. Para páginas: quem não é administrador recebe 404. */
export async function currentPlatformAdmin() {
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return null;
  const actor = await prisma.user.findUnique({ where: { authId: user.id } });
  return actor?.platformAdmin ? actor : null;
}

/** Para APIs: sem sessão 401; sessão sem o papel 404, para não revelar a área. */
export async function requirePlatformAdmin() {
  const actor = await requireActor();
  if (!actor.platformAdmin) throw new ApiError(404, "Página não encontrada.", "NOT_FOUND");
  return actor;
}

export async function changeOrganizationStatus(actorId: string, organizationId: string, to: OrganizationStatus, rawReason: unknown) {
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  if (reason.length > 500) throw new ApiError(400, "Motivo com no máximo 500 caracteres.");
  if (to === "SUSPENDED" && reason.length < 5) throw new ApiError(400, "Informe o motivo da suspensão (mínimo de 5 caracteres).");
  return prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ status: OrganizationStatus }[]>`SELECT status FROM organizations WHERE id = ${organizationId} FOR UPDATE`;
    if (!row) throw new ApiError(404, "Organização não encontrada.");
    if (!TRANSITIONS[row.status].includes(to)) throw new ApiError(409, `A organização já está ${ORGANIZATION_STATUS_LABELS[row.status].toLowerCase()}; essa mudança não se aplica.`, "INVALID_TRANSITION");
    await tx.organization.update({ where: { id: organizationId }, data: { status: to } });
    await tx.organizationStatusChange.create({ data: { organizationId, fromStatus: row.status, toStatus: to, reason: reason || null, changedById: actorId } });
    return { from: row.status, to };
  });
}

export type Period = { from: Date; to: Date; fromDay: string; toDay: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Datas de Brasília (UTC-3, sem horário de verão) para instantes UTC. O fim é inclusivo no dia. */
export function parsePeriod(rawFrom?: string, rawTo?: string, now = new Date()): Period {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
  const fromDay = rawFrom && DAY.test(rawFrom) ? rawFrom : today.slice(0, 8) + "01";
  const toDay = rawTo && DAY.test(rawTo) ? rawTo : today;
  const from = new Date(fromDay + "T00:00:00-03:00");
  const to = new Date(new Date(toDay + "T00:00:00-03:00").getTime() + 24 * 60 * 60_000);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to) return parsePeriod(undefined, undefined, now);
  return { from, to, fromDay, toDay };
}

/** Organizações com equipe, eventos e vendas do período. */
export async function organizationsOverview(period: Period, status?: OrganizationStatus) {
  const [organizations, sales] = await Promise.all([
    prisma.organization.findMany({
      where: status ? { status } : {},
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, type: true, status: true, createdAt: true,
        _count: { select: { members: true, events: true } },
        statusChanges: { orderBy: { createdAt: "desc" }, take: 1, select: { toStatus: true, reason: true, createdAt: true } } },
    }),
    salesByOrganization(period),
  ]);
  const rows = organizations.map(organization => ({ ...organization, sales: sales.get(organization.id) ?? emptySales() }));
  const total = rows.reduce((sum, row) => ({
    grossRevenue: sum.grossRevenue + row.sales.grossRevenue, netSales: sum.netSales + row.sales.netSales,
    tickets: sum.tickets + row.sales.totalTicketsValid, platformFee: sum.platformFee + row.sales.platformFee,
  }), { grossRevenue: 0, netSales: 0, tickets: 0, platformFee: 0 });
  for (const key of ["grossRevenue", "netSales", "platformFee"] as const) total[key] = Math.round(total[key] * 100) / 100;
  return { rows, total };
}

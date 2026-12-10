import type { OrganizationStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, requireActor } from "@/lib/api";
import { fromCents, toCents } from "@/lib/money";
import { formatFeeBps, MAX_FEE_BPS } from "@/lib/platform-fee";
import { createClient } from "@/lib/supabase/server";
import { emptySales, salesByOrganization } from "@/services/sales.service";
import { syncUserRole } from "@/services/organization.service";
import { deliverNow, enqueueOrganizationEmail } from "@/services/email-delivery.service";

export const ORGANIZATION_STATUS_LABELS: Record<OrganizationStatus, string> = {
  PENDING: "Em análise",
  ACTIVE: "Ativa",
  SUSPENDED: "Suspensa",
  REJECTED: "Recusada",
};

/** Mudanças permitidas ao administrador. Um pedido recusado não volta: o solicitante envia outro. */
const TRANSITIONS: Record<OrganizationStatus, OrganizationStatus[]> = {
  PENDING: ["ACTIVE", "REJECTED"],
  ACTIVE: ["SUSPENDED"],
  SUSPENDED: ["ACTIVE"],
  REJECTED: [],
};
/** Mudanças que exigem motivo, mostrado ao solicitante ou guardado no histórico. */
const NEEDS_REASON: OrganizationStatus[] = ["SUSPENDED", "REJECTED"];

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

/**
 * Aprova, recusa, suspende ou reativa. Decidir um pedido feito pelo site (TE-02) também
 * torna o solicitante organizador (na aprovação) e agenda o e-mail com o resultado.
 */
export async function changeOrganizationStatus(actorId: string, organizationId: string, to: OrganizationStatus, rawReason: unknown, now = new Date()) {
  const reason = typeof rawReason === "string" ? rawReason.trim() : "";
  if (reason.length > 500) throw new ApiError(400, "Motivo com no máximo 500 caracteres.");
  if (NEEDS_REASON.includes(to) && reason.length < 5) throw new ApiError(400, `Informe o motivo da ${to === "REJECTED" ? "recusa" : "suspensão"} (mínimo de 5 caracteres).`);
  const result = await prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ status: OrganizationStatus; requested_by_id: string | null }[]>`SELECT status, requested_by_id FROM organizations WHERE id = ${organizationId} FOR UPDATE`;
    if (!row) throw new ApiError(404, "Organização não encontrada.");
    if (!TRANSITIONS[row.status].includes(to)) throw new ApiError(409, `A organização já está ${ORGANIZATION_STATUS_LABELS[row.status].toLowerCase()}; essa mudança não se aplica.`, "INVALID_TRANSITION");
    await tx.organization.update({ where: { id: organizationId }, data: { status: to } });
    await tx.organizationStatusChange.create({ data: { organizationId, fromStatus: row.status, toStatus: to, reason: reason || null, changedById: actorId, createdAt: now } });

    let emailId: string | null = null;
    const requester = row.status === "PENDING" && row.requested_by_id
      ? await tx.user.findUnique({ where: { id: row.requested_by_id }, select: { id: true, email: true } }) : null;
    if (requester) {
      if (to === "ACTIVE") {
        // O solicitante vira dono (organizador) da organização aprovada.
        await tx.organizationMember.upsert({
          where: { organizationId_userId: { organizationId, userId: requester.id } },
          create: { organizationId, userId: requester.id, role: "ORGANIZER" }, update: { role: "ORGANIZER" },
        });
        await syncUserRole(tx, requester.id);
      }
      emailId = await enqueueOrganizationEmail(tx, { organizationId, to: requester.email, reason: to === "ACTIVE" ? "ORGANIZATION_APPROVED" : "ORGANIZATION_REJECTED" }, now);
    }
    return { from: row.status, to, emailId };
  });
  if (result.emailId) await deliverNow([result.emailId], now);
  return { from: result.from, to: result.to };
}

/**
 * Entrada do formulário de taxa: percentual com até 2 casas (ex.: 7,5) e mínimo por ingresso
 * opcional em reais. Devolve pontos-base e o mínimo como texto decimal, ou erro 400.
 */
export function organizationFeeInput(body: Record<string, unknown>) {
  const percent = typeof body.feePercent === "string" ? Number(body.feePercent.replace(",", ".")) : body.feePercent;
  if (typeof percent !== "number" || !Number.isFinite(percent)) throw new ApiError(400, "Informe a taxa em percentual.");
  const bps = Math.round(percent * 100);
  if (Math.abs(bps - percent * 100) > 1e-6 || bps < 0 || bps > MAX_FEE_BPS) throw new ApiError(400, `A taxa deve ficar entre 0% e ${formatFeeBps(MAX_FEE_BPS)}, com até duas casas decimais.`);
  const raw = body.minPerTicket;
  let minPerTicket: string | null = null;
  if (raw !== null && raw !== undefined && raw !== "") {
    const text = typeof raw === "number" ? raw.toFixed(2) : typeof raw === "string" ? raw.trim().replace(",", ".") : "";
    let cents: number;
    try { cents = toCents(text); } catch { throw new ApiError(400, "Mínimo por ingresso inválido. Use reais com até dois centavos, ex.: 2,50."); }
    if (cents > 100_000) throw new ApiError(400, "Mínimo por ingresso de no máximo R$ 1.000,00.");
    minPerTicket = cents === 0 ? null : fromCents(cents);
  }
  return { bps, minPerTicket };
}

/** Muda a taxa do contrato. Vale só para pedidos novos: os antigos guardam a taxa da compra. */
export async function changeOrganizationFee(actorId: string, organizationId: string, input: { bps: number; minPerTicket: string | null }, now = new Date()) {
  return prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ status: OrganizationStatus; platform_fee_bps: number; platform_fee_min_per_ticket: Prisma.Decimal | null }[]>`
      SELECT status, platform_fee_bps, platform_fee_min_per_ticket FROM organizations WHERE id = ${organizationId} FOR UPDATE`;
    if (!row) throw new ApiError(404, "Organização não encontrada.");
    if (row.status === "REJECTED") throw new ApiError(409, "Pedido recusado não tem contrato.", "INVALID_TRANSITION");
    const fromMin = row.platform_fee_min_per_ticket === null ? null : fromCents(toCents(row.platform_fee_min_per_ticket));
    if (row.platform_fee_bps === input.bps && fromMin === input.minPerTicket) return { changed: false, bps: input.bps, minPerTicket: input.minPerTicket };
    await tx.organization.update({ where: { id: organizationId }, data: { platformFeeBps: input.bps, platformFeeMinPerTicket: input.minPerTicket } });
    await tx.organizationFeeChange.create({ data: { organizationId, fromBps: row.platform_fee_bps, toBps: input.bps,
      fromMinPerTicket: fromMin, toMinPerTicket: input.minPerTicket, changedById: actorId, createdAt: now } });
    return { changed: true, bps: input.bps, minPerTicket: input.minPerTicket };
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
        document: true, city: true, state: true, contactName: true, contactPhone: true,
        requestedBy: { select: { name: true, email: true } },
        platformFeeBps: true, platformFeeMinPerTicket: true,
        feeChanges: { orderBy: { createdAt: "desc" }, take: 1, select: { fromBps: true, createdAt: true, changedBy: { select: { name: true } } } },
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

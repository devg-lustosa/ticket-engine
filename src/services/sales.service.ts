import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toCents } from "@/lib/money";
import { LEGACY_FEE_BPS } from "@/lib/platform-fee";

type Row = {
  organizationId: string; eventId: string; batchId: string; saleDate: string; gross: Prisma.Decimal; fee: Prisma.Decimal; refunded: Prisma.Decimal; pendingRefund: Prisma.Decimal;
  paidCount: bigint; freeCount: bigint; checkins: bigint; legacyCount: bigint; untrackedCancellation: bigint;
};

export function emptySales() {
  return { grossRevenue: 0, refundedAmount: 0, pendingRefundAmount: 0, netSales: 0, platformFee: 0, netRevenue: 0,
    /** Taxa efetiva das vendas (comissão ÷ vendas após estornos), com até 2 casas; null sem vendas. */
    platformFeePercentage: null as number | null, financialEstimate: true, cortesias: 0, totalPaidTickets: 0, totalCheckins: 0,
    totalTicketsValid: 0, noShowCount: 0, noShowRate: 0, legacyPricingTickets: 0, unreconciledCancellations: 0 };
}

function summarize(rows: Row[]) {
  const result = emptySales();
  let grossCents = 0, refundedCents = 0, pendingCents = 0, fee = 0;
  for (const row of rows) {
    fee += Number(row.fee);
    grossCents += toCents(row.gross);
    refundedCents += toCents(row.refunded);
    pendingCents += toCents(row.pendingRefund);
    result.totalPaidTickets += Number(row.paidCount);
    result.cortesias += Number(row.freeCount);
    result.totalCheckins += Number(row.checkins);
    result.legacyPricingTickets += Number(row.legacyCount);
    result.unreconciledCancellations += Number(row.untrackedCancellation);
  }
  result.grossRevenue = grossCents / 100;
  result.refundedAmount = refundedCents / 100;
  result.pendingRefundAmount = pendingCents / 100;
  result.netSales = Math.round((result.grossRevenue - result.refundedAmount) * 100) / 100;
  // Taxa gravada em cada pedido, proporcional ao que não foi estornado. Estimativa comercial:
  // não substitui o extrato do Asaas.
  result.platformFee = Math.round(fee * 100) / 100;
  result.platformFeePercentage = result.netSales > 0 ? Math.round(result.platformFee / result.netSales * 10000) / 100 : null;
  result.netRevenue = Math.round((result.netSales - result.platformFee) * 100) / 100;
  result.totalTicketsValid = result.totalPaidTickets + result.cortesias;
  result.noShowCount = result.totalTicketsValid - result.totalCheckins;
  result.noShowRate = result.totalTicketsValid ? result.noShowCount / result.totalTicketsValid * 100 : 0;
  return result;
}

/**
 * Linhas de venda por evento, lote e dia. Sem `eventIds`, considera a plataforma inteira.
 * `period` filtra pela data do pagamento (pago ou criado), com fim exclusivo.
 */
async function salesRows(filter: { eventIds?: string[]; period?: { from: Date; to: Date } }) {
  const { eventIds, period } = filter;
  const byEvent = eventIds ? Prisma.sql`b.event_id IN (${Prisma.join(eventIds)})` : Prisma.sql`TRUE`;
  const byEventOut = eventIds ? Prisma.sql`event_id IN (${Prisma.join(eventIds)})` : Prisma.sql`TRUE`;
  const byPeriod = period ? Prisma.sql`AND COALESCE(p.paid_at, p.created_at) >= ${period.from} AND COALESCE(p.paid_at, p.created_at) < ${period.to}` : Prisma.empty;
  return prisma.$queryRaw<Row[]>(Prisma.sql`
    WITH relevant_payments AS (
      SELECT DISTINCT t.payment_id FROM tickets t JOIN batches b ON b.id = t.batch_id
      WHERE ${byEvent} AND t.payment_id IS NOT NULL
    ), weights AS (
      SELECT t.id, t.batch_id, b.event_id, e.organization_id, t.status, t.paid_amount, p.method,
        p.amount * 100 AS order_cents,
        -- Fração do pedido que é taxa da plataforma (TE-04). Pedido antigo sem taxa: 10%.
        CASE WHEN p.amount > 0 THEN COALESCE(p.platform_fee, ROUND(p.amount * COALESCE(p.platform_fee_bps, ${LEGACY_FEE_BPS}) / 10000.0, 2)) / p.amount ELSE 0 END AS fee_ratio,
        COALESCE(t.unit_price, b.price) AS weight,
        SUM(COALESCE(t.unit_price, b.price)) OVER (PARTITION BY p.id) AS total_weight,
        COUNT(*) OVER (PARTITION BY p.id) AS ticket_count,
        (BOOL_AND(t.paid_amount IS NOT NULL) OVER (PARTITION BY p.id) AND SUM(t.paid_amount) OVER (PARTITION BY p.id) = p.amount) AS has_snapshot,
        p.id AS payment_id, TO_CHAR(COALESCE(p.paid_at, p.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS sale_date,
        CASE WHEN r.status = 'DONE' THEN r.amount ELSE 0 END AS refunded,
        CASE WHEN r.status IN ('STARTED', 'PENDING', 'UNKNOWN') THEN r.amount ELSE 0 END AS pending_refund,
        r.status AS refund_status
      FROM tickets t JOIN batches b ON b.id = t.batch_id JOIN events e ON e.id = b.event_id JOIN payments p ON p.id = t.payment_id
      LEFT JOIN refunds r ON r.ticket_id = t.id
      WHERE p.id IN (SELECT payment_id FROM relevant_payments) AND p.status IN ('PAID', 'REFUNDED') ${byPeriod}
    ), amounts AS (
      SELECT *, CASE WHEN has_snapshot THEN paid_amount * 100
        WHEN total_weight > 0 THEN order_cents * weight / total_weight
        ELSE order_cents / ticket_count END AS raw_cents FROM weights
    ), ranked AS (
      SELECT *, FLOOR(raw_cents) AS floor_cents,
        order_cents - SUM(FLOOR(raw_cents)) OVER (PARTITION BY payment_id) AS remaining,
        ROW_NUMBER() OVER (PARTITION BY payment_id ORDER BY raw_cents - FLOOR(raw_cents) DESC, id) AS remainder_rank
      FROM amounts
    )
    SELECT organization_id AS "organizationId", event_id AS "eventId", batch_id AS "batchId", sale_date AS "saleDate",
      SUM(floor_cents + CASE WHEN NOT has_snapshot AND remainder_rank <= remaining THEN 1 ELSE 0 END) / 100 AS gross,
      SUM(GREATEST(floor_cents + CASE WHEN NOT has_snapshot AND remainder_rank <= remaining THEN 1 ELSE 0 END - refunded * 100, 0) * fee_ratio) / 100 AS fee,
      SUM(refunded) AS refunded, SUM(pending_refund) AS "pendingRefund",
      COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'USED') AND method <> 'FREE') AS "paidCount",
      COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'USED') AND method = 'FREE') AS "freeCount",
      COUNT(*) FILTER (WHERE status = 'USED') AS checkins,
      COUNT(*) FILTER (WHERE NOT has_snapshot AND method <> 'FREE') AS "legacyCount",
      COUNT(*) FILTER (WHERE status = 'CANCELLED' AND refund_status IS NULL AND method <> 'FREE') AS "untrackedCancellation"
    FROM ranked WHERE ${byEventOut} GROUP BY organization_id, event_id, batch_id, sale_date
  `);
}

type FeeRateRow = { bps: number | null; minPerTicket: Prisma.Decimal | null; orders: bigint; amount: Prisma.Decimal; fee: Prisma.Decimal };

/**
 * Pedidos pagos de um evento agrupados pela taxa gravada na compra (TE-04), antes de estornos.
 * Mostra no borderô a taxa real de cada pedido, inclusive quando o contrato mudou no meio das vendas.
 */
export async function feeRatesForEvent(eventId: string) {
  const rows = await prisma.$queryRaw<FeeRateRow[]>(Prisma.sql`
    SELECT p.platform_fee_bps AS bps, p.platform_fee_min_per_ticket AS "minPerTicket", COUNT(*) AS orders, SUM(p.amount) AS amount,
      SUM(COALESCE(p.platform_fee, ROUND(p.amount * COALESCE(p.platform_fee_bps, ${LEGACY_FEE_BPS}) / 10000.0, 2))) AS fee
    FROM payments p
    WHERE p.status IN ('PAID', 'REFUNDED') AND p.method <> 'FREE'
      AND EXISTS (SELECT 1 FROM tickets t JOIN batches b ON b.id = t.batch_id WHERE t.payment_id = p.id AND b.event_id = ${eventId})
    GROUP BY p.platform_fee_bps, p.platform_fee_min_per_ticket
    ORDER BY p.platform_fee_bps NULLS FIRST, p.platform_fee_min_per_ticket NULLS FIRST`);
  return rows.map(row => ({
    bps: row.bps ?? LEGACY_FEE_BPS, legacy: row.bps === null,
    minPerTicket: row.minPerTicket === null ? null : Number(row.minPerTicket),
    orders: Number(row.orders), amount: Number(row.amount), fee: Number(row.fee),
  }));
}

/** Vendas de cada organização no período, pela mesma regra de rateio do painel e do borderô. */
export async function salesByOrganization(period: { from: Date; to: Date }) {
  const rows = await salesRows({ period });
  const grouped = new Map<string, Row[]>();
  for (const row of rows) grouped.set(row.organizationId, [...(grouped.get(row.organizationId) ?? []), row]);
  return new Map([...grouped].map(([id, items]) => [id, summarize(items)]));
}

export async function salesForEvents(eventIds: string[]) {
  if (!eventIds.length) return { events: new Map<string, ReturnType<typeof emptySales>>(), batches: new Map<string, { paidCount: number; cortesiaCount: number; revenue: number; refundedAmount: number; checkins: number }>(), daily: [] as { date: string; vendas: number }[] };
  const rows = await salesRows({ eventIds });
  const events = new Map(eventIds.map(id => [id, summarize(rows.filter(row => row.eventId === id))]));
  const batches = new Map<string, { paidCount: number; cortesiaCount: number; revenue: number; refundedAmount: number; checkins: number }>();
  const days = new Map<string, number>();
  for (const row of rows) {
    const batch = batches.get(row.batchId) ?? { paidCount: 0, cortesiaCount: 0, revenue: 0, refundedAmount: 0, checkins: 0 };
    batch.paidCount += Number(row.paidCount); batch.cortesiaCount += Number(row.freeCount); batch.checkins += Number(row.checkins);
    batch.revenue = Math.round((batch.revenue + Number(row.gross)) * 100) / 100;
    batch.refundedAmount = Math.round((batch.refundedAmount + Number(row.refunded)) * 100) / 100;
    batches.set(row.batchId, batch);
    days.set(row.saleDate, Math.round(((days.get(row.saleDate) ?? 0) + Number(row.gross)) * 100) / 100);
  }
  return { events, batches, daily: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, vendas]) => ({ date, vendas })) };
}

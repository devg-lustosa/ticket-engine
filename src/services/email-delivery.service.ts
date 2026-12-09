import { randomUUID } from "node:crypto";
import { Prisma, type EmailReason } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { sendOrganizationEmail, sendTicketEmail, type EmailSendError } from "@/services/email.service";

type Db = Prisma.TransactionClient | typeof prisma;

/** Espera antes de cada nova tentativa (após a 1ª, 2ª, ...). Depois da última, o envio vira FAILED. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** Tempo que um envio fica reservado para um processo antes de outro poder assumi-lo. */
const LOCK_MS = 2 * 60_000;
/** Reenvios manuais por ingresso a cada hora. */
export const RESEND_LIMIT_PER_HOUR = 3;

type TicketReason = "PURCHASE" | "COURTESY" | "TRANSFER" | "RESEND";
export type OrganizationReason = Extract<EmailReason, "ORGANIZATION_APPROVED" | "ORGANIZATION_REJECTED">;

const INTRO: Record<TicketReason, (event: string) => string> = {
  PURCHASE: event => `Seu pagamento foi aprovado e seu ingresso para ${event} já está disponível.`,
  COURTESY: event => `Você recebeu uma cortesia para ${event}. Seu ingresso já está disponível.`,
  TRANSFER: event => `Um ingresso para ${event} foi transferido para você.`,
  RESEND: event => `Aqui está novamente o seu ingresso para ${event}.`,
};

function siteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
}

const eventDateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "long", timeStyle: "short" });

export type EmailRequest = { ticketId: string; to: string; qrHash: string; reason: TicketReason };

/**
 * Grava pedidos de envio. Chame dentro da mesma transação que libera ou altera o ingresso:
 * se o processo cair depois do commit, o envio continua na fila.
 */
export async function enqueueTicketEmails(db: Db, requests: EmailRequest[], now = new Date()) {
  if (!requests.length) return [];
  // Datas pelo relógio da aplicação, o mesmo usado para decidir o que está devido.
  const rows = requests.map(request => ({ id: randomUUID(), ...request, nextAttemptAt: now, createdAt: now }));
  await db.emailDelivery.createMany({ data: rows });
  return rows.map(row => row.id);
}

/** Resultado do pedido de organizador. Chame na transação que aprova ou recusa. */
export async function enqueueOrganizationEmail(db: Db, request: { organizationId: string; to: string; reason: OrganizationReason }, now = new Date()) {
  const id = randomUUID();
  await db.emailDelivery.create({ data: { id, ...request, nextAttemptAt: now, createdAt: now } });
  return id;
}

/** Monta e envia o e-mail do envio reservado. "SKIPPED" quando não deve mais sair. */
async function send(id: string) {
  const delivery = await prisma.emailDelivery.findUniqueOrThrow({ where: { id }, include: {
    ticket: { include: { batch: { include: { event: true } } } },
    organization: { select: { name: true, requestedBy: { select: { name: true } },
      statusChanges: { where: { toStatus: "REJECTED" }, orderBy: { createdAt: "desc" }, take: 1, select: { reason: true } } } },
  } });
  if (delivery.organization) {
    const { organization } = delivery;
    const approved = delivery.reason === "ORGANIZATION_APPROVED";
    return sendOrganizationEmail(delivery.to, {
      recipientName: organization.requestedBy?.name ?? "organizador", organizationName: organization.name, approved,
      reason: approved ? null : organization.statusChanges[0]?.reason ?? null,
      actionUrl: siteUrl() + (approved ? "/painel" : "/quero-vender"),
    }, { idempotencyKey: "organization-email-" + delivery.id });
  }
  const { ticket } = delivery;
  // Um QR trocado (transferência) ou ingresso cancelado/usado não deve sair por e-mail.
  if (!ticket) return { skipped: "Ingresso removido." };
  const stale = ticket.status !== "ACTIVE" ? "Ingresso não está ativo." : ticket.qrHash !== delivery.qrHash ? "QR substituído antes do envio." : null;
  if (stale) return { skipped: stale };
  return sendTicketEmail(delivery.to, {
    participantName: ticket.participantName, eventName: ticket.batch.event.title,
    eventDate: eventDateFormat.format(ticket.batch.event.date), venue: ticket.batch.event.venue,
    qrHash: ticket.qrHash, shortCode: ticket.id.slice(0, 8).toUpperCase(), intro: INTRO[delivery.reason as TicketReason](ticket.batch.event.title),
  }, { idempotencyKey: "ticket-email-" + delivery.id });
}

/** Reserva envios devidos (ou os indicados) sem disputar com outro processo. Cada reserva conta uma tentativa. */
async function claim(ids: string[] | null, limit: number, now: Date) {
  const lockedUntil = new Date(now.getTime() + LOCK_MS);
  const filter = ids ? Prisma.sql`AND id IN (${Prisma.join(ids)})` : Prisma.empty;
  return prisma.$queryRaw<{ id: string; attempts: number }[]>`
    UPDATE email_deliveries SET attempts = attempts + 1, locked_until = ${lockedUntil}, updated_at = ${now}
    WHERE id IN (
      SELECT id FROM email_deliveries
      WHERE status = 'PENDING' AND next_attempt_at <= ${now} AND (locked_until IS NULL OR locked_until < ${now}) ${filter}
      ORDER BY next_attempt_at LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, attempts`;
}

async function deliver(id: string, attempts: number, now: Date) {
  try {
    const result = await send(id);
    if (result && "skipped" in result) {
      await prisma.emailDelivery.updateMany({ where: { id, status: "PENDING" }, data: { status: "SKIPPED", lastError: result.skipped, lockedUntil: null } });
      return "SKIPPED" as const;
    }
    await prisma.emailDelivery.updateMany({ where: { id, status: "PENDING" }, data: { status: "SENT", sentAt: now, providerId: result?.id ?? null, lockedUntil: null, lastError: null } });
    return "SENT" as const;
  } catch (error) {
    // Erros sem a marcação (rede, renderização) são tratados como temporários.
    const retryable = (error as Partial<EmailSendError>).retryable !== false;
    const reason = (error instanceof Error ? error.message : "Falha desconhecida").slice(0, 300);
    const exhausted = !retryable || attempts >= MAX_ATTEMPTS;
    await prisma.emailDelivery.updateMany({ where: { id, status: "PENDING" }, data: exhausted
      ? { status: "FAILED", lastError: reason, lockedUntil: null }
      : { lastError: reason, lockedUntil: null, nextAttemptAt: new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]) } });
    console.error("[EmailDelivery] Envio falhou:", reason, exhausted ? "(sem nova tentativa)" : "(nova tentativa agendada)");
    return exhausted ? "FAILED" as const : "RETRY" as const;
  }
}

async function run(ids: string[] | null, limit: number, now: Date) {
  const summary = { SENT: 0, RETRY: 0, FAILED: 0, SKIPPED: 0 };
  for (const item of await claim(ids, limit, now)) summary[await deliver(item.id, item.attempts, now)]++;
  return summary;
}

/** Envia agora os pedidos indicados (logo após o commit). Falhas ficam agendadas; nunca lança. */
export async function deliverNow(ids: string[], now = new Date()) {
  if (!ids.length) return;
  try {
    await run(ids, ids.length, now);
    // Aproveita a requisição para destravar tentativas atrasadas, mesmo sem agendador.
    await run(null, 5, now);
  } catch (error) {
    console.error("[EmailDelivery] Fila indisponível:", error instanceof Error ? error.name : "UnknownError");
  }
}

/** Processa tentativas devidas. Usado pelo agendador (/api/cron/emails). */
export function processDueEmails(limit = 50, now = new Date()) {
  return run(null, limit, now);
}

/** Pede um reenvio manual, respeitando o limite por hora. */
export async function requestResend(ticketId: string, to: string, now = new Date()) {
  const id = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM tickets WHERE id = ${ticketId} FOR UPDATE`;
    const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    if (ticket.status !== "ACTIVE") throw new ApiError(409, "Só é possível reenviar um ingresso ativo.");
    const recent = await tx.emailDelivery.count({ where: { ticketId, reason: "RESEND", createdAt: { gt: new Date(now.getTime() - 60 * 60_000) } } });
    if (recent >= RESEND_LIMIT_PER_HOUR) throw new ApiError(429, "Limite de reenvios atingido. Tente novamente em uma hora.", "RESEND_LIMIT");
    return (await enqueueTicketEmails(tx, [{ ticketId, to, qrHash: ticket.qrHash, reason: "RESEND" }], now))[0];
  });
  await deliverNow([id], now);
  return prisma.emailDelivery.findUniqueOrThrow({ where: { id }, select: { status: true, nextAttemptAt: true } });
}

/** Último endereço que recebeu o QR atual do ingresso; sem histórico, o e-mail do comprador. */
export async function currentRecipient(ticketId: string) {
  const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, select: { qrHash: true, user: { select: { email: true } } } });
  const last = await prisma.emailDelivery.findFirst({ where: { ticketId, qrHash: ticket.qrHash, reason: { not: "RESEND" } }, orderBy: { createdAt: "desc" }, select: { to: true } });
  return last?.to ?? ticket.user.email;
}

/** Mostra só o começo do usuário do e-mail. */
export function maskEmail(email: string) {
  const [user, domain] = email.split("@");
  if (!domain) return "***";
  return user.slice(0, 2) + "***@" + domain;
}

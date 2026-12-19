import { prisma } from "@/lib/prisma";
import { ApiError, type Actor } from "@/lib/api";
import { gateBy } from "@/services/organization.service";

/** Organizadores e porteiros só operam a portaria dos eventos da própria organização. */
export async function gateEvent(actor: Actor, eventId: string) {
  const event = await prisma.event.findFirst({ where: {
    id: eventId, status: "PUBLISHED", ...gateBy(actor.id),
  }, select: { id: true, title: true, date: true } });
  if (!event) throw new ApiError(404, "Evento não disponível para esta portaria.", "EVENT_NOT_AVAILABLE");
  return event;
}

/**
 * `checkinId`: identificador da leitura. Repetir a mesma leitura (a resposta se perdeu na queda da rede)
 * devolve a entrada já registrada em vez de acusar ingresso usado.
 * `offlineAt`: horário real de uma entrada validada sem internet.
 */
export type CheckinOptions = { checkinId?: string | null; device?: string | null; offlineAt?: Date | null };

const WEEK = 7 * 24 * 60 * 60_000;
/** O relógio é do aparelho: horário no futuro ou antigo demais vira o horário do servidor. */
function entryTime(offlineAt: Date | null | undefined, now = new Date()) {
  const time = offlineAt?.getTime() ?? NaN;
  return time <= now.getTime() && time >= now.getTime() - WEEK ? new Date(time) : now;
}

export async function performCheckin(actor: Actor, eventId: string, qrHash: string, { checkinId, device, offlineAt }: CheckinOptions = {}) {
  await gateEvent(actor, eventId);
  const short = qrHash.length === 8;
  const find = () => prisma.ticket.findMany({ where: {
    ...(short ? { id: { startsWith: qrHash.toLowerCase() } } : { qrHash }),
    // Ingressos de outra organização nem aparecem: a resposta não revela o evento deles.
    batch: { event: gateBy(actor.id) },
  }, take: 2, select: {
    id: true, status: true, usedAt: true, participantName: true, checkinId: true, checkedBy: true, checkedDevice: true,
    batch: { select: { name: true, eventId: true, event: { select: { title: true } } } },
  } });
  type Found = Awaited<ReturnType<typeof find>>[number];
  const result = (ticket: Found, usedAt: Date) => ({ id: ticket.id, buyerName: ticket.participantName, batchName: ticket.batch.name, eventName: ticket.batch.event.title, usedAt });
  /** Ingresso fora de ACTIVE: devolve a entrada se for a mesma leitura repetida; senão, recusa com o motivo. */
  const settled = (ticket: Found) => {
    if (ticket.status === "USED" && ticket.usedAt && checkinId && ticket.checkinId === checkinId && ticket.checkedBy === actor.id) return result(ticket, ticket.usedAt);
    if (ticket.status === "USED") throw new ApiError(409, "Ingresso já utilizado.", "ALREADY_USED", undefined, { checkin: { participantName: ticket.participantName, usedAt: ticket.usedAt, device: ticket.checkedDevice } });
    throw new ApiError(409, ticket.status === "PENDING" ? "Pagamento não confirmado." : ticket.status === "CANCELLED" ? "Ingresso cancelado." : "Ingresso indisponível.", "TICKET_NOT_ACTIVE");
  };

  const tickets = await find();
  if (!tickets.length) throw new ApiError(404, "Ingresso não encontrado ou inválido.", "TICKET_NOT_FOUND");
  if (tickets.length > 1) throw new ApiError(409, "Código ambíguo. Use o QR completo.", "AMBIGUOUS_CODE");
  const ticket = tickets[0];
  if (ticket.batch.eventId !== eventId) throw new ApiError(409, `Ingresso inválido para este evento (Válido para: ${ticket.batch.event.title})`, "WRONG_EVENT");
  if (ticket.status !== "ACTIVE") return settled(ticket);
  const usedAt = entryTime(offlineAt);
  const consumed = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: "ACTIVE", batch: { eventId, event: { status: "PUBLISHED" } } },
    data: { status: "USED", usedAt, checkedBy: actor.id, checkinId: checkinId ?? null, checkedDevice: device ?? null },
  });
  if (consumed.count === 1) return result(ticket, usedAt);
  // Outra leitura venceu entre a consulta e a gravação: relê para dizer quem entrou e onde.
  const [latest] = await find();
  if (!latest) throw new ApiError(404, "Ingresso não encontrado ou inválido.", "TICKET_NOT_FOUND");
  return settled(latest);
}

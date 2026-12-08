import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, requireActor, uuid } from "@/lib/api";
import { managedBy } from "@/services/organization.service";
import { currentRecipient, maskEmail, requestResend } from "@/services/email-delivery.service";

type Context = { params: Promise<{ id: string; ticketId: string }> };

/**
 * O organizador reenvia um ingresso do próprio evento. O destino é quem recebeu o QR atual
 * (comprador, convidado da cortesia ou novo titular); não aceita endereço livre.
 */
export async function POST(request: Request, context: Context) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    const { id, ticketId } = await context.params;
    const ticket = await prisma.ticket.findFirst({ where: { id: uuid(ticketId, "Ingresso"), batch: { eventId: uuid(id, "Evento"), event: managedBy(actor.id) } }, select: { id: true } });
    if (!ticket) throw new ApiError(404, "Ingresso não encontrado neste evento.");
    const to = await currentRecipient(ticket.id);
    const delivery = await requestResend(ticket.id, to);
    return NextResponse.json({ success: true, status: delivery.status, to: maskEmail(to) });
  } catch (error) { return apiError(error); }
}

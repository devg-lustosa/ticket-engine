import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, requireActor, uuid } from "@/lib/api";
import { maskEmail, requestResend } from "@/services/email-delivery.service";

/** O comprador pede o ingresso de novo no e-mail da própria conta. */
export async function POST(request: Request, { params }: { params: Promise<{ ticketId: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    const ticketId = uuid((await params).ticketId, "Ingresso");
    const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, userId: actor.id }, select: { id: true } });
    if (!ticket) throw new ApiError(404, "Ingresso não encontrado.");
    const delivery = await requestResend(ticket.id, actor.email);
    return NextResponse.json({ success: true, status: delivery.status, to: maskEmail(actor.email) });
  } catch (error) { return apiError(error); }
}

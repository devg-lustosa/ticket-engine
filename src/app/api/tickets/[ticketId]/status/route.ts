import { NextResponse } from "next/server";
import { ApiError, apiError, requireActor, uuid } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export async function GET(_request: Request, { params }: { params: Promise<{ ticketId: string }> }) {
  try {
    const actor = await requireActor();
    const ticket = await prisma.ticket.findFirst({ where: { id: uuid((await params).ticketId, "Ingresso"), userId: actor.id }, select: { status: true } });
    if (!ticket) throw new ApiError(404, "Ticket não encontrado.");
    return NextResponse.json({ status: ticket.status }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
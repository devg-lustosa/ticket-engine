import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor, uuid } from "@/lib/api";
import { managedBy } from "@/services/organization.service";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    const eventId = uuid((await params).id, "Evento");

    const event = await prisma.event.findFirst({ where: { id: eventId, ...managedBy(actor.id) }, select: { id: true } });
    if (!event) throw new ApiError(404, "Evento não encontrado.");

    const { code, discountType, discountValue, maxUses, validUntil } = await jsonBody(request);
    if (typeof code !== "string" || !code.trim() || (discountType !== "PERCENTAGE" && discountType !== "FIXED") || !discountValue) {
      throw new ApiError(400, "Código, tipo e valor são obrigatórios.");
    }

    const cleanCode = code.toUpperCase().trim().replace(/\s+/g, "");

    const existing = await prisma.coupon.findUnique({
      where: { eventId_code: { eventId, code: cleanCode } }
    });
    if (existing) throw new ApiError(409, "Já existe um cupom com este código para este evento.");

    const coupon = await prisma.coupon.create({
      data: {
        code: cleanCode,
        eventId,
        discountType,
        discountValue: parseFloat(String(discountValue)),
        maxUses: maxUses ? parseInt(String(maxUses)) : null,
        validUntil: validUntil ? new Date(String(validUntil)) : null,
      }
    });

    return NextResponse.json({ success: true, coupon });
  } catch (error) { return apiError(error); }
}

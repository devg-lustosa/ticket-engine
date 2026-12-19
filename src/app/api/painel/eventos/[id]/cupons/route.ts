import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor, uuid } from "@/lib/api";
import { toCents } from "@/lib/money";
import { managedBy } from "@/services/organization.service";

/** Desconto maior que zero, com até 2 casas; percentual até 100. Limite de usos e validade são opcionais. */
function couponInput(body: Record<string, unknown>) {
  const code = typeof body.code === "string" ? body.code.toUpperCase().replace(/\s+/g, "") : "";
  if (!/^[\p{L}\p{N}._%-]{2,64}$/u.test(code)) throw new ApiError(400, "Código do cupom: de 2 a 64 letras, números, ponto, hífen, % ou underline.");
  const { discountType } = body;
  if (discountType !== "PERCENTAGE" && discountType !== "FIXED") throw new ApiError(400, "Escolha o tipo de desconto.");
  let cents = 0;
  try { cents = toCents(String(body.discountValue)); } catch { /* Recusado abaixo. */ }
  if (cents <= 0 || cents > 9999999999 || (discountType === "PERCENTAGE" && cents > 10000)) throw new ApiError(400, "Valor do desconto inválido.");
  const maxUses = body.maxUses == null || body.maxUses === "" ? null : Number(body.maxUses);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10000000)) throw new ApiError(400, "Limite de usos inválido.");
  const validUntil = body.validUntil == null || body.validUntil === "" ? null : new Date(String(body.validUntil));
  if (validUntil && !Number.isFinite(validUntil.getTime())) throw new ApiError(400, "Validade inválida.");
  return { code, discountType: discountType as "PERCENTAGE" | "FIXED", discountValue: cents / 100, maxUses, validUntil };
}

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

    const input = couponInput(await jsonBody(request));

    const existing = await prisma.coupon.findUnique({
      where: { eventId_code: { eventId, code: input.code } }
    });
    if (existing) throw new ApiError(409, "Já existe um cupom com este código para este evento.");

    const coupon = await prisma.coupon.create({ data: { ...input, eventId } });

    return NextResponse.json({ success: true, coupon });
  } catch (error) { return apiError(error); }
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor, uuid } from "@/lib/api";
import { byIp, enforceRateLimits } from "@/services/rate-limit.service";

/** Confere um cupom no checkout. Exige sessão, como a própria compra, para não servir de teste de códigos. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "couponUser", subject: actor.id }, byIp("couponIp", request.headers)]);
    const { code, eventId: rawEventId } = await jsonBody(request, 2048);
    if (typeof code !== "string" || !code.trim() || code.length > 64) throw new ApiError(400, "Informe o código do cupom.");
    const eventId = uuid(rawEventId, "Evento");
    const coupon = await prisma.coupon.findUnique({ where: { eventId_code: { eventId, code: code.toUpperCase().replace(/\s+/g, "") } } });

    if (!coupon) throw new ApiError(404, "Cupom inválido ou não encontrado");
    if (!coupon.active) throw new ApiError(400, "Este cupom está inativo");
    if (coupon.validUntil && coupon.validUntil < new Date()) throw new ApiError(400, "Este cupom está expirado");
    if (coupon.maxUses && coupon.usedCount >= coupon.maxUses) throw new ApiError(400, "Este cupom atingiu o limite de usos");

    return NextResponse.json({ success: true, coupon: { id: coupon.id, code: coupon.code, discountType: coupon.discountType, discountValue: Number(coupon.discountValue) } });
  } catch (error) { return apiError(error); }
}
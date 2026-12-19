import { NextResponse } from "next/server";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    const { asaasWalletId } = await jsonBody(request, 2048);
    if (asaasWalletId != null && typeof asaasWalletId !== "string") throw new ApiError(400, "Carteira inválida.");
    const wallet = asaasWalletId?.trim() || null;
    if (wallet && !/^[\w-]{8,64}$/.test(wallet)) throw new ApiError(400, "Carteira inválida. Copie o Wallet ID da sua conta Asaas.");
    await prisma.user.update({ where: { id: actor.id }, data: { asaasWalletId: wallet } });
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
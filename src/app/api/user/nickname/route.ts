import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { nicknameOf } from "@/lib/user-input";
import { enforceRateLimits } from "@/services/rate-limit.service";

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "profileUser", subject: actor.id }]);
    const nickname = nicknameOf((await jsonBody(request, 2048)).nickname);
    if (!nickname) throw new ApiError(400, "O nickname deve ter de 3 a 20 letras, números, pontos (.) ou underlines (_).");

    const taken = await prisma.user.findFirst({ where: { nickname: { equals: nickname, mode: "insensitive" }, id: { not: actor.id } }, select: { id: true } });
    if (taken) throw new ApiError(409, "Esse nickname já está em uso");
    await prisma.user.update({ where: { id: actor.id }, data: { nickname } });
    return NextResponse.json({ success: true, nickname });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return apiError(new ApiError(409, "Esse nickname já está em uso"));
    return apiError(error);
  }
}
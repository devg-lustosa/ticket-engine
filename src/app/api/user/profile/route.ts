import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { cpfOf, nicknameOf, personName } from "@/lib/user-input";
import { cpfInUse } from "@/services/account.service";
import { enforceRateLimits } from "@/services/rate-limit.service";

const CPF_TAKEN = "Este CPF já está em uso por outra conta.", NICKNAME_TAKEN = "Este nickname já está em uso. Escolha outro.";

/** Campos ausentes ficam como estão. CPF e nickname vazios também; telefone e nascimento vazios são apagados. */
function profileInput(body: Record<string, unknown>) {
  const data: { name?: string; cpf?: string; nickname?: string; phone?: string | null; birthDate?: Date | null } = {};
  if (body.name !== undefined) {
    const name = personName(body.name);
    if (!name) throw new ApiError(400, "Nome inválido: use de 2 a 120 caracteres.");
    data.name = name;
  }
  if (body.cpf) {
    const cpf = cpfOf(body.cpf);
    if (!cpf) throw new ApiError(400, "CPF inválido.");
    data.cpf = cpf;
  }
  if (body.nickname) {
    const nickname = nicknameOf(body.nickname);
    if (!nickname) throw new ApiError(400, "O nickname deve ter de 3 a 20 letras, números, pontos (.) ou underlines (_).");
    data.nickname = nickname;
  }
  if (body.phone !== undefined) {
    if (body.phone && (typeof body.phone !== "string" || !/^\+?[\d\s()-]{8,20}$/.test(body.phone))) throw new ApiError(400, "Telefone inválido.");
    data.phone = (body.phone as string) || null;
  }
  if (body.birthDate !== undefined) {
    const raw = body.birthDate;
    const date = typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw) && raw.length <= 30 ? new Date(raw) : null;
    if (raw && (!date || !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1900 || date > new Date())) throw new ApiError(400, "Data de nascimento inválida.");
    data.birthDate = raw ? date : null;
  }
  return data;
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "profileUser", subject: actor.id }]);
    const data = profileInput(await jsonBody(request, 8192));

    if (data.cpf && await cpfInUse(data.cpf, actor.authId)) throw new ApiError(409, CPF_TAKEN);
    if (data.nickname && await prisma.user.findFirst({ where: { nickname: { equals: data.nickname, mode: "insensitive" }, id: { not: actor.id } }, select: { id: true } })) throw new ApiError(409, NICKNAME_TAKEN);
    await prisma.user.update({ where: { id: actor.id }, data });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return apiError(new ApiError(409, String(error.meta?.target).includes("cpf") ? CPF_TAKEN : NICKNAME_TAKEN));
    }
    return apiError(error);
  }
}
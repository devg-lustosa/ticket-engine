import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor, uuid } from "@/lib/api";
import { managedOrganization } from "@/services/organization.service";
import { enforceRateLimits } from "@/services/rate-limit.service";
import { removeTeamMember, setTeamRole } from "@/services/team.service";

/** Sem organização informada, usa a primeira que o organizador administra. */
async function organizationFor(actorId: string, requested: unknown) {
  if (requested != null && requested !== "") return uuid(requested, "Organização");
  return (await managedOrganization(actorId)).current.id;
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    // A resposta diz se o e-mail tem conta: sem limite, serviria para testar listas de e-mails.
    await enforceRateLimits([{ name: "teamUser", subject: actor.id }]);
    const { email: rawEmail, role, organizationId } = await jsonBody(request);
    const email = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
    if (!email || email.length > 254 || (role !== "STAFF" && role !== "ORGANIZER")) throw new ApiError(400, "Dados inválidos.");
    const organization = await organizationFor(actor.id, organizationId);
    const target = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (!target) throw new ApiError(404, "Usuário não encontrado. Peça para a pessoa criar uma conta na plataforma primeiro.");
    await setTeamRole(actor.id, organization, target.id, role);
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    const { searchParams } = new URL(request.url);
    const target = uuid(searchParams.get("userId"), "Usuário");
    await removeTeamMember(actor.id, await organizationFor(actor.id, searchParams.get("organizationId")), target);
    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}

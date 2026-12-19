import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { eventInput } from "@/lib/event-input";
import { managedOrganization } from "@/services/organization.service";

/** O formulário novo começa com um lote em branco, que pode ficar sem preencher. */
function filledBatches(value: unknown) {
  if (!Array.isArray(value)) return value ?? [];
  return value.filter(item => !item || typeof item !== "object" || (item.name && item.totalQty));
}

export async function POST(request: Request) {
  let slug = "";
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    // A capa pode vir em base64, como no editor.
    const body = await jsonBody(request, 8 * 1024 * 1024);
    // O evento nasce na organização escolhida; só vale uma em que o usuário é organizador.
    const organization = (await managedOrganization(actor.id, typeof body.organizationId === "string" ? body.organizationId : null)).current;
    const { data, batches } = eventInput({ ...body, batches: filledBatches(body.batches) });
    slug = data.slug;
    const event = await prisma.event.create({ data: { ...data, status: "DRAFT", organizerId: actor.id, organizationId: organization.id, batches: { create: batches } } });
    return NextResponse.json({ event }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return apiError(new ApiError(409, `O slug "${slug}" já está em uso. Altere o nome do evento.`));
    return apiError(error);
  }
}
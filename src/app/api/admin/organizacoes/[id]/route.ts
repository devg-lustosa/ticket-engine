import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import type { OrganizationStatus } from "@prisma/client";
import { ApiError, apiError, assertSameOrigin, jsonBody, uuid } from "@/lib/api";
import { changeOrganizationStatus, requirePlatformAdmin } from "@/services/platform.service";

const TARGETS: OrganizationStatus[] = ["ACTIVE", "SUSPENDED", "REJECTED"];

/** Aprova, recusa, suspende ou reativa uma organização. Só o administrador da plataforma. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin();
    const id = uuid((await params).id, "Organização");
    const body = await jsonBody(request);
    if (typeof body.status !== "string" || !TARGETS.includes(body.status as OrganizationStatus)) throw new ApiError(400, "Status inválido.");
    const result = await changeOrganizationStatus(actor.id, id, body.status as OrganizationStatus, body.reason);
    // O catálogo e a página do evento passam a refletir a mudança.
    revalidateTag("events", { expire: 0 });
    revalidateTag("event-details", { expire: 0 });
    return NextResponse.json({ success: true, ...result });
  } catch (error) { return apiError(error); }
}

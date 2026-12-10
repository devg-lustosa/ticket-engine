import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, jsonBody, uuid } from "@/lib/api";
import { changeOrganizationFee, organizationFeeInput, requirePlatformAdmin } from "@/services/platform.service";

/** Define a taxa da plataforma no contrato da organização (TE-04). Só o administrador da plataforma. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requirePlatformAdmin();
    const id = uuid((await params).id, "Organização");
    const input = organizationFeeInput(await jsonBody(request));
    const result = await changeOrganizationFee(actor.id, id, input);
    return NextResponse.json({ success: true, ...result });
  } catch (error) { return apiError(error); }
}

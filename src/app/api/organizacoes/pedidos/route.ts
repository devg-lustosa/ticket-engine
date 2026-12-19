import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { requestOrganization } from "@/services/organizer-request.service";
import { enforceRateLimits } from "@/services/rate-limit.service";

/** Pedido de cadastro de organizador ("Quero vender ingressos"). Qualquer conta logada. */
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "organizerRequestUser", subject: actor.id }]);
    const organization = await requestOrganization(actor, await jsonBody(request, 8192));
    return NextResponse.json({ success: true, organization }, { status: 201 });
  } catch (error) { return apiError(error); }
}

import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, jsonBody, requireActor, uuid } from "@/lib/api";
import { clientIp } from "@/lib/client-ip";
import { checkout, checkoutInput } from "@/services/checkout.service";
import { byIp, enforceRateLimits } from "@/services/rate-limit.service";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "checkoutUser", subject: actor.id }, byIp("checkoutIp", request.headers)]);
    const key = uuid(request.headers.get("idempotency-key"), "Chave do pedido");
    const input = checkoutInput(await jsonBody(request));
    const result = await checkout(actor, input, key, clientIp(request.headers));
    return NextResponse.json(result, { status: result.pending ? 202 : 200, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}

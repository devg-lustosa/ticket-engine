import { NextResponse } from "next/server";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor, uuid } from "@/lib/api";
import { deviceNameOf } from "@/lib/user-input";
import { acquireContingency, contingencyState, releaseContingency } from "@/services/gate-contingency.service";

const noStore = { headers: { "Cache-Control": "private, no-store" } };

export async function GET(request: Request) {
  try {
    const actor = await requireActor(["STAFF", "ORGANIZER"]);
    const params = new URL(request.url).searchParams;
    const state = await contingencyState(actor, uuid(params.get("eventId"), "Evento"), uuid(params.get("deviceId"), "Aparelho"));
    return NextResponse.json({ actorId: actor.id, ...state }, noStore);
  } catch (error) { return apiError(error); }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["STAFF", "ORGANIZER"]);
    const body = await jsonBody(request);
    if (body.actorId !== undefined && body.actorId !== actor.id) throw new ApiError(409, "A sessão mudou. Recarregue a portaria.", "SESSION_CHANGED");
    const eventId = uuid(body.eventId, "Evento"), deviceId = uuid(body.deviceId, "Aparelho");
    if (body.action === "RELEASE") return NextResponse.json({ actorId: actor.id, ...await releaseContingency(actor, eventId, deviceId) }, noStore);
    if (body.action !== "ACQUIRE") throw new ApiError(400, "Ação inválida.");
    const name = deviceNameOf(body.deviceName);
    if (!name) throw new ApiError(400, "Dê um nome de até 40 caracteres a este aparelho.");
    const replace = body.replaceLeaseId === undefined ? undefined : uuid(body.replaceLeaseId, "Aparelho");
    return NextResponse.json({ actorId: actor.id, ...await acquireContingency(actor, eventId, { id: deviceId, name }, replace) }, noStore);
  } catch (error) { return apiError(error); }
}

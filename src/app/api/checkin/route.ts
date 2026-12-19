import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, jsonBody, requireActor, uuid, ApiError } from "@/lib/api";
import { deviceNameOf } from "@/lib/user-input";
import { performCheckin } from "@/services/gate.service";
import { byIp, enforceRateLimits } from "@/services/rate-limit.service";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["STAFF", "ORGANIZER"]);
    await enforceRateLimits([{ name: "checkinUser", subject: actor.id }, byIp("checkinIp", request.headers)]);
    const body = await jsonBody(request);
    if (body.actorId !== undefined && body.actorId !== actor.id) throw new ApiError(409, "A sessão mudou. Recarregue a portaria.", "SESSION_CHANGED");
    const eventId = uuid(body.eventId, "Evento");
    if (typeof body.qrHash !== "string" || !body.qrHash.trim() || body.qrHash.length > 256) throw new ApiError(400, "QR ou código obrigatório.");
    const ticket = await performCheckin(actor, eventId, body.qrHash.trim(), {
      checkinId: body.checkinId === undefined ? null : uuid(body.checkinId, "Leitura"),
      // Nome ou horário fora do padrão não pode prender uma entrada já feita na fila do aparelho.
      device: deviceNameOf(body.deviceName),
      offlineAt: typeof body.offlineAt === "string" ? new Date(body.offlineAt) : null,
    });
    return NextResponse.json({ success: true, ticket });
  } catch (error) { return apiError(error); }
}

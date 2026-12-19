import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { apiError } from "@/lib/api";
import { processDueEmails } from "@/services/email-delivery.service";
import { clearExpiredRateLimits } from "@/services/rate-limit.service";

/**
 * Agendador de novas tentativas de e-mail. Chame a cada poucos minutos com
 * `Authorization: Bearer <CRON_SECRET>` (formato usado pelo Vercel Cron e por agendadores HTTP).
 */
function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  if (!authorized(request)) return new NextResponse(null, { status: 404 });
  try {
    const summary = await processDueEmails();
    await clearExpiredRateLimits();
    return NextResponse.json({ success: true, ...summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return apiError(error); }
}

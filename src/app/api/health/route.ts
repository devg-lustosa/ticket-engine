import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/** Tempo máximo esperando o banco antes de considerar o site fora do ar. */
const DATABASE_TIMEOUT_MS = 3000;

async function databaseUp() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), DATABASE_TIMEOUT_MS); }),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verificação de saúde para monitores de disponibilidade (ex.: UptimeRobot).
 * 200 quando aplicação e banco respondem; 503 quando o banco não responde.
 * Não expõe versão, erro nem dados internos.
 */
async function check() {
  const database = await databaseUp();
  return NextResponse.json(
    { status: database ? "ok" : "degraded", database: database ? "ok" : "down" },
    { status: database ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET() {
  return check();
}

export async function HEAD() {
  const response = await check();
  return new NextResponse(null, { status: response.status, headers: response.headers });
}

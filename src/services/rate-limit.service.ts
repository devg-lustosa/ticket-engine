import { createHash } from "node:crypto";
import { ApiError } from "@/lib/api";
import { clientIp, ipNetwork } from "@/lib/client-ip";
import { prisma } from "@/lib/prisma";

const MINUTE = 60_000, HOUR = 60 * MINUTE;

/**
 * Limites por ação (TE-14). Os de IP são folgados de propósito: numa faculdade ou na fila da casa,
 * centenas de pessoas saem pelo mesmo IP. Os de usuário e conta é que barram a insistência.
 */
export const RATE_LIMITS = {
  // Login: só as tentativas com falha ficam contadas.
  loginAccountIp: { max: 10, windowMs: 15 * MINUTE },
  loginAccount: { max: 50, windowMs: 15 * MINUTE },
  loginIp: { max: 100, windowMs: 15 * MINUTE },
  signupEmail: { max: 5, windowMs: HOUR },
  signupIp: { max: 60, windowMs: HOUR },
  passwordResetEmail: { max: 5, windowMs: HOUR },
  passwordResetIp: { max: 30, windowMs: HOUR },
  passwordChangeUser: { max: 10, windowMs: HOUR },
  checkoutUser: { max: 30, windowMs: 10 * MINUTE },
  checkoutIp: { max: 300, windowMs: 10 * MINUTE },
  couponUser: { max: 20, windowMs: 10 * MINUTE },
  couponIp: { max: 200, windowMs: 10 * MINUTE },
  // A portaria envia em sequência a fila guardada sem internet: precisa de folga.
  checkinUser: { max: 1200, windowMs: MINUTE },
  checkinIp: { max: 3000, windowMs: MINUTE },
  profileUser: { max: 30, windowMs: HOUR },
  avatarUser: { max: 20, windowMs: HOUR },
  organizerRequestUser: { max: 10, windowMs: HOUR },
  courtesyUser: { max: 60, windowMs: 10 * MINUTE },
  teamUser: { max: 60, windowMs: HOUR },
} as const;

export type RateRule = { name: keyof typeof RATE_LIMITS; subject: string | null };

/** Monta a regra por IP; sem IP conhecido, a regra é ignorada. */
export function byIp(name: keyof typeof RATE_LIMITS, headers: Pick<Headers, "get">): RateRule {
  const ip = clientIp(headers);
  return { name, subject: ip && ipNetwork(ip) };
}

function keyOf(rule: RateRule) {
  return rule.name + ":" + createHash("sha256").update(rule.subject!).digest("hex");
}

async function hit(rule: RateRule, now: Date) {
  const { windowMs } = RATE_LIMITS[rule.name];
  const resetAt = new Date(now.getTime() + windowMs);
  // Uma instrução só: requisições simultâneas, em qualquer instância, contam todas.
  const [row] = await prisma.$queryRaw<{ count: number; reset_at: Date }[]>`
    INSERT INTO rate_limits (key, count, reset_at) VALUES (${keyOf(rule)}, 1, ${resetAt})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.reset_at <= ${now} THEN 1 ELSE LEAST(rate_limits.count + 1, 1000000) END,
      reset_at = CASE WHEN rate_limits.reset_at <= ${now} THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
    RETURNING count, reset_at`;
  return row;
}

function waitText(seconds: number) {
  if (seconds < 60) return "Aguarde alguns segundos";
  const minutes = Math.ceil(seconds / 60);
  return `Aguarde ${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

/**
 * Conta a tentativa e responde 429 quando passa do limite. Se os contadores estiverem
 * indisponíveis, deixa passar e registra o erro: o limite não pode derrubar login nem venda.
 */
export async function enforceRateLimits(rules: RateRule[], now = new Date()) {
  for (const rule of rules) {
    if (!rule.subject) continue;
    let row;
    try { row = await hit(rule, now); }
    catch (error) {
      console.error("[rate-limit] Contador indisponível:", error instanceof Error ? error.name : "UnknownError");
      return;
    }
    if (row.count > RATE_LIMITS[rule.name].max) {
      const seconds = Math.max(1, Math.ceil((row.reset_at.getTime() - now.getTime()) / 1000));
      throw new ApiError(429, `Muitas tentativas. ${waitText(seconds)} e tente de novo.`, "RATE_LIMITED", seconds);
    }
  }
}

/** Devolve a tentativa (login que deu certo não conta contra ninguém). */
export async function releaseRateLimits(rules: RateRule[]) {
  const keys = rules.filter(rule => rule.subject).map(keyOf);
  if (!keys.length) return;
  try { await prisma.rateLimit.updateMany({ where: { key: { in: keys }, count: { gt: 0 } }, data: { count: { decrement: 1 } } }); }
  catch (error) { console.error("[rate-limit] Contador indisponível:", error instanceof Error ? error.name : "UnknownError"); }
}

/** Apaga contadores vencidos. Chamado pelo agendador de e-mails e, às vezes, pelo login. */
export async function clearExpiredRateLimits(now = new Date()) {
  try { return (await prisma.rateLimit.deleteMany({ where: { resetAt: { lte: now } } })).count; }
  catch (error) { console.error("[rate-limit] Limpeza indisponível:", error instanceof Error ? error.name : "UnknownError"); return 0; }
}
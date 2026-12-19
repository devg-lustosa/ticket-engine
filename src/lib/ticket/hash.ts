import crypto from "crypto";

/**
 * O valor do .env.example é público no repositório. Em produção, um segredo ausente, curto ou
 * igual ao exemplo impede a emissão em vez de gerar QR Codes previsíveis.
 * Trocar o segredo não invalida ingressos já emitidos: o QR fica gravado no ingresso.
 */
function secret() {
  const value = process.env.TICKET_SECRET_HASH ?? "";
  if (process.env.NODE_ENV === "production" && (value.length < 32 || value.startsWith("change-me"))) throw new Error("TICKET_SECRET_HASH ausente ou fraco.");
  return value;
}

/**
 * Gera um hash HMAC-SHA256 seguro para o QR Code do ingresso.
 * Payload: ticketId + eventId + userId
 */
export function generateTicketHash(
  ticketId: string,
  eventId: string,
  userId: string
): string {
  return crypto
    .createHmac("sha256", secret())
    .update(`${ticketId}:${eventId}:${userId}`)
    .digest("hex");
}

/**
 * Verifica se um hash de ingresso é válido.
 * Usa comparação segura (timing-safe) para evitar timing attacks.
 */
export function verifyTicketHash(
  hash: string,
  ticketId: string,
  eventId: string,
  userId: string
): boolean {
  const expected = generateTicketHash(ticketId, eventId, userId);
  const expectedBuffer = Buffer.from(expected, "hex");
  const hashBuffer = Buffer.from(hash, "hex");

  if (expectedBuffer.length !== hashBuffer.length) return false;

  return crypto.timingSafeEqual(expectedBuffer, hashBuffer);
}

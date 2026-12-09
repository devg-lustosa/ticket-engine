import type { OrganizationType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, type Actor } from "@/lib/api";
import { BRAZIL_STATES, normalizeDocument, normalizePhone } from "@/lib/document";

const TYPES: OrganizationType[] = ["HOUSE", "ATHLETIC", "PRODUCER"];

function text(value: unknown, field: string, min: number, max: number) {
  const clean = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (clean.length < min || clean.length > max) throw new ApiError(400, `${field}: de ${min} a ${max} caracteres.`);
  return clean;
}

/** Valida o formulário "Quero vender ingressos". Documento e telefone ficam só com dígitos. */
export function organizerRequestInput(body: Record<string, unknown>) {
  const name = text(body.name, "Nome da organização", 3, 80);
  if (typeof body.type !== "string" || !TYPES.includes(body.type as OrganizationType)) throw new ApiError(400, "Escolha o tipo: casa, atlética ou produtor.");
  const document = typeof body.document === "string" ? normalizeDocument(body.document) : null;
  if (!document) throw new ApiError(400, "Informe um CPF ou CNPJ válido.");
  const city = text(body.city, "Cidade", 2, 80);
  const state = typeof body.state === "string" ? body.state.trim().toUpperCase() : "";
  if (!(BRAZIL_STATES as readonly string[]).includes(state)) throw new ApiError(400, "Escolha o estado (UF).");
  const contactName = text(body.contactName, "Responsável", 3, 80);
  const contactPhone = typeof body.contactPhone === "string" ? normalizePhone(body.contactPhone) : null;
  if (!contactPhone) throw new ApiError(400, "Informe um telefone/WhatsApp com DDD.");
  return { name, type: body.type as OrganizationType, document, city, state, contactName, contactPhone };
}

/**
 * Registra o pedido como organização em análise. O solicitante ainda não é membro:
 * vira organizador quando o administrador aprovar (TE-03). Um pedido em análise por vez.
 */
export async function requestOrganization(actor: Actor, body: Record<string, unknown>) {
  const data = organizerRequestInput(body);
  return prisma.$transaction(async tx => {
    // Pedidos simultâneos do mesmo usuário esperam um ao outro.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
    const pending = await tx.organization.count({ where: { requestedById: actor.id, status: "PENDING" } });
    if (pending) throw new ApiError(409, "Você já tem um pedido em análise. Aguarde a resposta por e-mail.", "REQUEST_PENDING");
    return tx.organization.create({ data: { ...data, status: "PENDING", requestedById: actor.id }, select: { id: true, name: true, status: true, createdAt: true } });
  });
}

/** Pedidos feitos pelo usuário, do mais recente, com a última decisão (motivo da recusa). */
export function requestsOf(userId: string) {
  return prisma.organization.findMany({
    where: { requestedById: userId },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: { id: true, name: true, type: true, status: true, createdAt: true,
      statusChanges: { orderBy: { createdAt: "desc" }, take: 1, select: { toStatus: true, reason: true, createdAt: true } } },
  });
}

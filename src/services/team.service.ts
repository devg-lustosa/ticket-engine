import type { Prisma, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { syncUserRole } from "@/services/organization.service";

export type TeamRole = Extract<Role, "ORGANIZER" | "STAFF">;

/**
 * Trava a organização e revalida o cargo de quem age. Alterações de equipe de uma organização
 * ficam em fila, então duas remoções simultâneas não deixam a organização sem organizador.
 */
async function lockTeam(tx: Prisma.TransactionClient, organizationId: string, actorId: string, targetId: string) {
  if (actorId === targetId) throw new ApiError(400, "Você não pode alterar o próprio cargo.");
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE`;
  const actor = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: actorId } } });
  if (actor?.role !== "ORGANIZER") throw new ApiError(403, "Acesso negado.", "FORBIDDEN");
  return tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: targetId } } });
}

/** Adiciona alguém à equipe da organização ou muda o cargo dele nela. Não toca em outras organizações. */
export async function setTeamRole(actorId: string, organizationId: string, targetId: string, role: TeamRole) {
  if (role !== "ORGANIZER" && role !== "STAFF") throw new ApiError(400, "Cargo inválido.");
  return prisma.$transaction(async tx => {
    const current = await lockTeam(tx, organizationId, actorId, targetId);
    if (current?.role === role) throw new ApiError(400, "O usuário já possui este cargo.");
    if (!await tx.user.findUnique({ where: { id: targetId }, select: { id: true } })) throw new ApiError(404, "Usuário não encontrado.");
    await tx.organizationMember.upsert({
      where: { organizationId_userId: { organizationId, userId: targetId } },
      create: { organizationId, userId: targetId, role },
      update: { role },
    });
    await syncUserRole(tx, targetId);
  });
}

/** Remove alguém da equipe desta organização. Vínculos com outras organizações continuam. */
export async function removeTeamMember(actorId: string, organizationId: string, targetId: string) {
  return prisma.$transaction(async tx => {
    const current = await lockTeam(tx, organizationId, actorId, targetId);
    if (!current) throw new ApiError(404, "Membro não encontrado nesta organização.");
    await tx.organizationMember.delete({ where: { organizationId_userId: { organizationId, userId: targetId } } });
    await syncUserRole(tx, targetId);
  });
}

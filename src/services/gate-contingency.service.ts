import { randomUUID } from "node:crypto";
import { ApiError, type Actor } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { gateEvent } from "@/services/gate.service";
import { managedBy } from "@/services/organization.service";

/**
 * Contingência da portaria (TE-13): sem internet, só um aparelho por evento valida entradas.
 * Quem tem a vaga é o par aparelho + operador, porque a fila offline é separada por operador.
 * A vaga não vence sozinha: um aparelho desconectado não teria como saber que a perdeu.
 */
export type GateDevice = { id: string; name: string };

export async function contingencyState(actor: Actor, eventId: string, deviceId: string) {
  await gateEvent(actor, eventId);
  const [holder, managed] = await Promise.all([
    prisma.gateContingency.findUnique({ where: { eventId }, include: { user: { select: { name: true } } } }),
    prisma.event.count({ where: { id: eventId, ...managedBy(actor.id) } }),
  ]);
  return {
    holder: holder && {
      leaseId: holder.leaseId, deviceName: holder.deviceName, operatorName: holder.user.name, acquiredAt: holder.acquiredAt,
      mine: holder.deviceId === deviceId && holder.userId === actor.id,
    },
    canReplace: managed > 0,
  };
}

/**
 * Reserva a vaga para este aparelho. Com `replaceLeaseId`, o organizador substitui um aparelho perdido
 * ou quebrado; a troca só vale se a vaga ainda for a que ele viu na tela.
 */
export async function acquireContingency(actor: Actor, eventId: string, device: GateDevice, replaceLeaseId?: string) {
  const before = await contingencyState(actor, eventId, device.id);
  const data = { leaseId: randomUUID(), deviceId: device.id, deviceName: device.name, userId: actor.id, acquiredAt: new Date() };
  if (before.holder?.mine) {
    await prisma.gateContingency.updateMany({ where: { eventId, deviceId: device.id, userId: actor.id }, data: { deviceName: device.name } });
  } else {
    if (replaceLeaseId) {
      if (!before.canReplace) throw new ApiError(403, "Só o organizador pode substituir o aparelho de contingência.", "FORBIDDEN");
      await prisma.gateContingency.updateMany({ where: { eventId, leaseId: replaceLeaseId }, data });
    }
    // Pedidos simultâneos: a chave primária deixa passar só o primeiro.
    await prisma.gateContingency.createMany({ data: [{ eventId, ...data }], skipDuplicates: true });
  }
  const state = await contingencyState(actor, eventId, device.id);
  if (!state.holder?.mine) {
    throw new ApiError(409, `A contingência deste evento já está com ${state.holder?.deviceName ?? "outro aparelho"}.`, "CONTINGENCY_TAKEN", undefined, { contingency: state });
  }
  return state;
}

/** Só o próprio aparelho libera a vaga; a tela exige antes que a fila dele tenha sido enviada. */
export async function releaseContingency(actor: Actor, eventId: string, deviceId: string) {
  await gateEvent(actor, eventId);
  await prisma.gateContingency.deleteMany({ where: { eventId, deviceId, userId: actor.id } });
  return contingencyState(actor, eventId, deviceId);
}

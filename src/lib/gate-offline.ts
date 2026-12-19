/** Entrada que venceu a disputa, segundo o servidor. */
export type OtherEntry = { participantName: string; usedAt: string | null; device: string | null };
export type PendingCheckin = { id: string; eventId: string; qrHash: string; at: string; state: "PENDING" | "CONFLICT"; name?: string; message?: string; other?: OtherEntry };
export type GateJournal = { used: string[]; queue: PendingCheckin[] };
export type GateDevice = { id: string; name: string };
export type Contingency = { holder: { leaseId: string; deviceName: string; operatorName: string; acquiredAt: string; mine: boolean } | null; canReplace: boolean };

export function appendOfflineEntry(journal: GateJournal, ticketId: string, entry: PendingCheckin): GateJournal {
  if (journal.used.includes(ticketId)) throw new Error("Ingresso já registrado neste aparelho.");
  return { used: [...journal.used, ticketId], queue: [...journal.queue, entry] };
}

export function gateStorageKey(actorId: string, eventId: string): string {
  return `portaria:v2:${actorId}:${eventId}`;
}

export function canReplay(entry: Pick<PendingCheckin, "eventId" | "state">, eventId: string): boolean {
  return entry.eventId === eventId && entry.state === "PENDING";
}

/** Identidade do navegador, criada no primeiro uso. O nome inicial distingue os aparelhos sem exigir digitação. */
export function newDevice(id: string): GateDevice {
  return { id, name: "Aparelho " + id.slice(0, 4).toUpperCase() };
}

/** Motivo para não validar sem internet, ou null se este aparelho pode (TE-13). */
export function offlineBlock(contingency: boolean, downloadedAt: string | null, holder: Contingency["holder"]): string | null {
  if (!contingency) {
    return holder && !holder.mine
      ? `Sem conexão. Este aparelho não valida sem internet: encaminhe a fila para ${holder.deviceName}.`
      : "Sem conexão. Este aparelho não é a contingência do evento e não valida sem internet.";
  }
  return downloadedAt ? null : "Baixe os ingressos deste evento antes de usar o modo offline.";
}

const when = (value: string) => new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** "Maria entrou em 11/11, 22:05 (Portão 1)" */
export function entryText(entry: OtherEntry): string {
  return `${entry.participantName} entrou${entry.usedAt ? " em " + when(entry.usedAt) : ""} (${entry.device ?? "aparelho não identificado"})`;
}

const ATTEMPT_MS = 60_000;
/**
 * Leituras sem resposta do servidor. Reler o mesmo ingresso em até um minuto repete a mesma leitura;
 * depois disso é outra pessoa com o mesmo QR e precisa ser recusada.
 */
export function attemptId(pending: Map<string, { id: string; at: number }>, code: string, now: number, create: () => string): string {
  const previous = pending.get(code);
  if (previous && now - previous.at < ATTEMPT_MS) return previous.id;
  const id = create();
  pending.set(code, { id, at: now });
  return id;
}

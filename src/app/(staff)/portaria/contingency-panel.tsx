"use client";

import { useState } from "react";
import type { Contingency, GateDevice } from "@/lib/gate-offline";

const button = "rounded-lg bg-brand px-4 py-2 text-brand-fg disabled:opacity-40";
const secondary = "rounded-lg border border-border px-4 py-2 disabled:opacity-40";

type Props = {
  device: GateDevice; lease: Contingency | null; active: boolean; online: boolean; busy: boolean; pending: number;
  onRename: (name: string) => void; onActivate: (replaceLeaseId?: string) => void; onRelease: () => void;
};

/** Qual aparelho valida entradas sem internet neste evento (TE-13). */
export function ContingencyPanel({ device, lease, active, online, busy, pending, onRename, onActivate, onRelease }: Props) {
  const [replacing, setReplacing] = useState<string | null>(null);
  const holder = lease?.holder ?? null;
  const locked = busy || !online;
  return <section aria-labelledby="gate-contingency" className="rounded-xl border border-border bg-card p-4 space-y-3 text-sm">
    <h2 id="gate-contingency" className="text-base font-semibold">Contingência sem internet</h2>
    <label className="block" htmlFor="gate-device">Nome deste aparelho</label>
    <input id="gate-device" key={device.name} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-foreground" defaultValue={device.name} maxLength={40} placeholder="Ex.: Portão 1" onBlur={event => { if (event.target.value.trim()) onRename(event.target.value); else event.target.value = device.name; }} />
    {active ? <>
      <p><strong>Este aparelho é a contingência.</strong> Se a internet cair, continue validando aqui, com esta página aberta.</p>
      <button className={secondary} disabled={locked || pending > 0} onClick={onRelease}>Liberar contingência</button>
      {pending > 0 && <p className="text-muted-fg">Envie as entradas pendentes antes de liberar.</p>}
    </> : holder?.mine ? <>
      <p>A vaga está reservada para este aparelho, mas a lista não terminou de baixar. Ele ainda não valida sem internet.</p>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={locked} onClick={() => onActivate()}>Concluir ativação</button><button className={secondary} disabled={locked} onClick={onRelease}>Liberar contingência</button></div>
    </> : holder ? <>
      <p>Contingência: <strong>{holder.deviceName}</strong> ({holder.operatorName}), desde {new Date(holder.acquiredAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}. Sem internet, só ele valida entradas.</p>
      {lease?.canReplace && (replacing === holder.leaseId
        ? <div role="group" aria-label="Substituir contingência" className="space-y-3 rounded-lg border border-error p-3">
            <p>Só substitua se <strong>{holder.deviceName}</strong> quebrou ou foi perdido, e tire-o da portaria. Se ele continuar validando sem internet, o mesmo ingresso pode entrar duas vezes.</p>
            <div className="flex flex-wrap gap-2"><button className={button} disabled={locked} onClick={() => { setReplacing(null); onActivate(holder.leaseId); }}>Substituir por este aparelho</button><button className={secondary} onClick={() => setReplacing(null)}>Voltar</button></div>
          </div>
        : <button className={secondary} disabled={locked} onClick={() => setReplacing(holder.leaseId)}>O aparelho quebrou ou foi perdido</button>)}
    </> : lease ? <>
      <p>Nenhum aparelho foi escolhido. Sem internet, ninguém consegue validar entradas neste evento.</p>
      <button className={button} disabled={locked} onClick={() => onActivate()}>Usar este aparelho como contingência</button>
    </> : <p className="text-muted-fg">{online ? "Consultando qual aparelho é a contingência…" : "Conecte para saber qual aparelho é a contingência."}</p>}
  </section>;
}

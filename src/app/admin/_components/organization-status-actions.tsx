"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, CheckCircle2, Loader2, RotateCcw, XCircle } from "lucide-react";

type Status = "PENDING" | "ACTIVE" | "SUSPENDED" | "REJECTED";
type Target = "ACTIVE" | "SUSPENDED" | "REJECTED";

const DONE: Record<Target, string> = {
  ACTIVE: "Organização ativa: vendas liberadas.",
  SUSPENDED: "Organização suspensa: novas vendas bloqueadas.",
  REJECTED: "Pedido recusado: o solicitante recebe o motivo por e-mail.",
};

/** Aprovar, recusar, suspender ou reativar. Recusar e suspender pedem o motivo, que fica no histórico. */
export function OrganizationStatusActions({ organizationId, name, status }: { organizationId: string; name: string; status: Status }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<{ loading: boolean; message: string; error: boolean }>({ loading: false, message: "", error: false });
  if (status === "REJECTED" && !state.message) return null;
  const refusing = status === "PENDING";

  async function change(to: Target) {
    setState({ loading: true, message: "", error: false });
    try {
      const res = await fetch(`/api/admin/organizacoes/${organizationId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: to, reason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Não foi possível alterar a situação.");
      setAsking(false); setReason("");
      setState({ loading: false, error: false, message: DONE[to] });
      router.refresh();
    } catch (error) {
      setState({ loading: false, error: true, message: error instanceof Error ? error.message : "Não foi possível alterar a situação." });
    }
  }

  const spinner = <Loader2 size={15} className="animate-spin" aria-hidden="true" />;
  return (
    <div className="flex flex-col items-end gap-2">
      {!asking && status !== "REJECTED" && (
        <div className="flex flex-wrap justify-end gap-2">
          {status !== "ACTIVE" && (
            <button type="button" onClick={() => change("ACTIVE")} disabled={state.loading} className="ui-button text-sm"
              aria-label={(refusing ? "Aprovar " : "Reativar ") + name} data-tooltip={refusing ? "Aprovar e liberar as vendas" : "Reativar e liberar as vendas"}>
              {state.loading ? spinner : refusing ? <CheckCircle2 size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}
              {refusing ? "Aprovar" : "Reativar"}
            </button>
          )}
          {status !== "SUSPENDED" && (
            <button type="button" onClick={() => setAsking(true)} disabled={state.loading} className="nav-control border border-border text-sm text-error"
              aria-label={(refusing ? "Recusar " : "Suspender ") + name} data-tooltip={refusing ? "Recusar o pedido" : "Bloquear novas vendas"}>
              {refusing ? <XCircle size={15} aria-hidden="true" /> : <Ban size={15} aria-hidden="true" />}{refusing ? "Recusar" : "Suspender"}
            </button>
          )}
        </div>
      )}
      {asking && (
        <form className="w-full max-w-sm space-y-2" onSubmit={event => { event.preventDefault(); change(refusing ? "REJECTED" : "SUSPENDED"); }}>
          <label htmlFor={"reason-" + organizationId} className="block text-xs text-muted-fg">
            {refusing
              ? "Motivo (recusa). O solicitante recebe este texto por e-mail e pode enviar um novo pedido."
              : "Motivo (suspensão). Novas vendas, cortesias e publicações ficam bloqueadas; ingressos vendidos continuam válidos."}
          </label>
          <textarea id={"reason-" + organizationId} value={reason} onChange={event => setReason(event.target.value)} required minLength={5} maxLength={500} rows={2} className="ui-input" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setAsking(false); setReason(""); }} className="nav-control border border-border text-sm" data-tooltip="Cancelar">Cancelar</button>
            <button type="submit" disabled={state.loading || reason.trim().length < 5} className="nav-control border border-error/60 bg-error/10 text-sm text-error"
              aria-label={(refusing ? "Confirmar recusa de " : "Confirmar suspensão de ") + name} data-tooltip={refusing ? "Confirmar e avisar o solicitante" : "Confirmar e bloquear as vendas"}>
              {state.loading ? spinner : <Ban size={15} aria-hidden="true" />}Confirmar
            </button>
          </div>
        </form>
      )}
      {state.message && <p role={state.error ? "alert" : "status"} className={`text-xs ${state.error ? "text-error" : "text-muted-fg"}`}>{state.message}</p>}
    </div>
  );
}

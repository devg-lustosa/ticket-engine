"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Save } from "lucide-react";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const percent = (bps: number) => (bps / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/** Taxa da plataforma no contrato (TE-04). A mudança vale só para pedidos novos. */
export function OrganizationFeeForm({ organizationId, name, bps, minPerTicket, editable }: {
  organizationId: string; name: string; bps: number; minPerTicket: number | null; editable: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [fee, setFee] = useState(percent(bps));
  const [minimum, setMinimum] = useState(minPerTicket ? minPerTicket.toFixed(2).replace(".", ",") : "");
  const [state, setState] = useState<{ loading: boolean; message: string; error: boolean }>({ loading: false, message: "", error: false });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setState({ loading: true, message: "", error: false });
    try {
      const res = await fetch(`/api/admin/organizacoes/${organizationId}/taxa`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feePercent: fee.trim(), minPerTicket: minimum.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Não foi possível salvar a taxa.");
      setEditing(false);
      setState({ loading: false, error: false, message: data.changed ? "Taxa salva. Vale para os próximos pedidos." : "Nada mudou." });
      router.refresh();
    } catch (error) {
      setState({ loading: false, error: true, message: error instanceof Error ? error.message : "Não foi possível salvar a taxa." });
    }
  }

  const current = `${percent(bps)}%${minPerTicket ? ` · mínimo de ${money.format(minPerTicket)} por ingresso` : ""}`;
  return (
    <div className="text-xs">
      {!editing ? (
        <div className="flex flex-wrap items-center gap-2">
          <span><span className="text-muted-fg">Taxa da plataforma </span><span className="font-semibold">{current}</span></span>
          {editable && (
            <button type="button" onClick={() => { setEditing(true); setState({ loading: false, message: "", error: false }); }} className="nav-control border border-border text-xs"
              aria-label={"Alterar taxa de " + name} data-tooltip="Alterar a taxa do contrato">
              <Pencil size={13} aria-hidden="true" />Alterar
            </button>
          )}
        </div>
      ) : (
        <form onSubmit={save} className="flex flex-wrap items-end gap-2" aria-label={"Taxa de " + name}>
          <div>
            <label htmlFor={"fee-" + organizationId} className="block text-muted-fg mb-1">Taxa (%)</label>
            <input id={"fee-" + organizationId} value={fee} onChange={event => setFee(event.target.value)} inputMode="decimal" required
              pattern="\d{1,2}([.,]\d{1,2})?" className="ui-input w-24" />
          </div>
          <div>
            <label htmlFor={"min-" + organizationId} className="block text-muted-fg mb-1">Mínimo por ingresso (R$, opcional)</label>
            <input id={"min-" + organizationId} value={minimum} onChange={event => setMinimum(event.target.value)} inputMode="decimal"
              pattern="\d{1,4}([.,]\d{1,2})?" placeholder="sem mínimo" className="ui-input w-32" />
          </div>
          <button type="button" onClick={() => { setEditing(false); setFee(percent(bps)); setMinimum(minPerTicket ? minPerTicket.toFixed(2).replace(".", ",") : ""); }}
            className="nav-control border border-border text-xs" data-tooltip="Cancelar">Cancelar</button>
          <button type="submit" disabled={state.loading} className="ui-button text-xs" aria-label={"Salvar taxa de " + name} data-tooltip="Salvar: vale para os próximos pedidos">
            {state.loading ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />}Salvar
          </button>
          <p className="basis-full text-muted-fg">Pedidos já feitos mantêm a taxa da compra.</p>
        </form>
      )}
      {state.message && <p role={state.error ? "alert" : "status"} className={`mt-1 ${state.error ? "text-error" : "text-muted-fg"}`}>{state.message}</p>}
    </div>
  );
}

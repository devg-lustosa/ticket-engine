"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { BRAZIL_STATES } from "@/lib/document";

const TYPES = [
  { value: "HOUSE", label: "Casa de shows ou balada" },
  { value: "ATHLETIC", label: "Atlética" },
  { value: "PRODUCER", label: "Produtor de eventos" },
];

/** Formulário "Quero vender ingressos". O servidor valida tudo de novo. */
export function OrganizerRequestForm({ defaultContactName, defaultPhone }: { defaultContactName: string; defaultPhone: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ loading: boolean; error: string }>({ loading: false, error: "" });

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ loading: true, error: "" });
    const body = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const res = await fetch("/api/organizacoes/pedidos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Não foi possível enviar o pedido.");
      setState({ loading: false, error: "" });
      router.refresh();
    } catch (error) {
      setState({ loading: false, error: error instanceof Error ? error.message : "Não foi possível enviar o pedido." });
    }
  }

  const label = "block text-sm font-medium mb-1";
  return (
    <form onSubmit={submit} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2" aria-label="Pedido de conta de organizador">
      <div className="sm:col-span-2">
        <label htmlFor="org-name" className={label}>Nome da organização</label>
        <input id="org-name" name="name" required minLength={3} maxLength={80} className="ui-input" autoComplete="organization" />
      </div>
      <div>
        <label htmlFor="org-type" className={label}>Tipo</label>
        <select id="org-type" name="type" required defaultValue="" className="ui-input">
          <option value="" disabled>Escolha</option>
          {TYPES.map(type => <option key={type.value} value={type.value}>{type.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="org-document" className={label}>CPF ou CNPJ</label>
        <input id="org-document" name="document" required inputMode="numeric" maxLength={18} className="ui-input" aria-describedby="org-document-help" />
        <p id="org-document-help" className="mt-1 text-xs text-muted-fg">Do responsável legal ou da empresa. Só a equipe da plataforma vê.</p>
      </div>
      <div>
        <label htmlFor="org-city" className={label}>Cidade</label>
        <input id="org-city" name="city" required minLength={2} maxLength={80} className="ui-input" autoComplete="address-level2" />
      </div>
      <div>
        <label htmlFor="org-state" className={label}>Estado (UF)</label>
        <select id="org-state" name="state" required defaultValue="" className="ui-input" autoComplete="address-level1">
          <option value="" disabled>Escolha</option>
          {BRAZIL_STATES.map(uf => <option key={uf} value={uf}>{uf}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="org-contact" className={label}>Responsável</label>
        <input id="org-contact" name="contactName" required minLength={3} maxLength={80} defaultValue={defaultContactName} className="ui-input" autoComplete="name" />
      </div>
      <div>
        <label htmlFor="org-phone" className={label}>Telefone/WhatsApp</label>
        <input id="org-phone" name="contactPhone" type="tel" required maxLength={20} defaultValue={defaultPhone} placeholder="(11) 91234-5678" className="ui-input" autoComplete="tel-national" />
      </div>
      {state.error && <p role="alert" className="sm:col-span-2 rounded-lg bg-error/15 p-3 text-sm text-error">{state.error}</p>}
      <div className="sm:col-span-2 flex justify-end">
        <button type="submit" disabled={state.loading} className="ui-button" data-tooltip="Enviar o pedido para análise">
          {state.loading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}Enviar pedido
        </button>
      </div>
    </form>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Mail } from "lucide-react";

export function ResendTicketButton({ eventId, ticketId, label }: { eventId: string; ticketId: string; label: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ loading: boolean; message: string; error: boolean }>({ loading: false, message: "", error: false });

  async function handleResend() {
    setState({ loading: true, message: "", error: false });
    try {
      const res = await fetch(`/api/painel/eventos/${eventId}/ingressos/${ticketId}/reenviar`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Não foi possível reenviar.");
      setState({ loading: false, error: false, message: data.status === "SENT" ? `Enviado para ${data.to}.` : `Falhou agora; nova tentativa automática para ${data.to}.` });
      router.refresh();
    } catch (error) {
      setState({ loading: false, error: true, message: error instanceof Error ? error.message : "Não foi possível reenviar." });
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={handleResend} disabled={state.loading}
        className="nav-control border border-border text-sm disabled:opacity-50" data-tooltip="Reenviar o ingresso para quem recebeu o QR atual" aria-label={"Reenviar ingresso de " + label}>
        {state.loading ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}
        <span className="ml-1">Reenviar</span>
      </button>
      {state.message && <p role={state.error ? "alert" : "status"} className={`text-xs ${state.error ? "text-error" : "text-muted-fg"}`}>{state.message}</p>}
    </div>
  );
}

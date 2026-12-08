import { redirect } from "next/navigation";
import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { ArrowLeft, Search, Ticket } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { managedBy } from "@/services/organization.service";
import { maskEmail } from "@/services/email-delivery.service";
import { ResendTicketButton } from "./_components/resend-ticket-button";

const PAGE_SIZE = 50;
const when = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const TICKET_STATUS: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: "Ativo", color: "bg-success/15 text-success" },
  USED: { label: "Utilizado", color: "bg-muted text-muted-fg" },
  CANCELLED: { label: "Cancelado", color: "bg-error/15 text-error" },
};

function emailStatus(delivery: { status: string; sentAt: Date | null; nextAttemptAt: Date; attempts: number } | undefined) {
  if (!delivery) return { label: "Sem envio registrado", color: "text-muted-fg" };
  if (delivery.status === "SENT") return { label: "E-mail enviado em " + when.format(delivery.sentAt ?? delivery.nextAttemptAt), color: "text-success" };
  if (delivery.status === "PENDING") return { label: delivery.attempts ? "Falhou; nova tentativa às " + when.format(delivery.nextAttemptAt) : "Na fila de envio", color: "text-warning" };
  if (delivery.status === "FAILED") return { label: "E-mail não entregue. Reenvie ou confira o endereço.", color: "text-error" };
  return { label: "Envio descartado (QR trocado ou ingresso inativo)", color: "text-muted-fg" };
}

export default async function EventTicketsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const dbUser = await prisma.user.findUnique({ where: { authId: user.id } });
  if (!dbUser) redirect("/painel");

  const { id } = await params;
  const event = await prisma.event.findFirst({ where: { id, ...managedBy(dbUser.id) }, select: { id: true, title: true } });
  if (!event) redirect("/painel");

  const { q: rawQuery, page: rawPage } = await searchParams;
  const query = rawQuery?.trim().slice(0, 100) ?? "";
  const page = Math.max(1, Number.parseInt(rawPage ?? "1", 10) || 1);
  const where: Prisma.TicketWhereInput = {
    batch: { eventId: event.id }, status: { not: "PENDING" },
    ...(query ? { OR: [
      { participantName: { contains: query, mode: "insensitive" } },
      { user: { email: { contains: query, mode: "insensitive" } } },
      { id: { startsWith: query.toLowerCase() } },
    ] } : {}),
  };
  const [total, tickets] = await Promise.all([
    prisma.ticket.count({ where }),
    prisma.ticket.findMany({
      where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
      select: { id: true, participantName: true, status: true, batch: { select: { name: true } }, user: { select: { email: true } },
        emailDeliveries: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, sentAt: true, nextAttemptAt: true, attempts: true } } },
    }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (target: number) => `/painel/eventos/${event.id}/ingressos?${new URLSearchParams({ ...(query ? { q: query } : {}), page: String(target) })}`;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card/80 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-brand/20 flex items-center justify-center shrink-0"><Ticket size={16} className="text-brand" /></div>
            <div className="min-w-0">
              <h1 className="text-base font-semibold">Ingressos e e-mails</h1>
              <p className="text-xs text-muted-fg truncate">{event.title}</p>
            </div>
          </div>
          <Link href="/painel" className="px-3 py-1.5 text-sm text-muted-fg hover:text-foreground transition-colors flex items-center gap-1" data-tooltip="Voltar"><ArrowLeft size={16} />Voltar</Link>
        </div>
      </header>

      <div className="max-w-6xl mx-auto px-4 py-8">
        <p className="text-sm text-muted-fg mb-4">Veja se o e-mail de cada ingresso saiu e reenvie quando alguém não recebeu. O reenvio vai para quem recebeu o QR atual: comprador, convidado da cortesia ou novo titular.</p>
        <form className="flex gap-2 mb-6" role="search">
          <label htmlFor="ticket-search" className="sr-only">Buscar por participante, e-mail do comprador ou código</label>
          <input id="ticket-search" name="q" defaultValue={query} placeholder="Participante, e-mail do comprador ou código"
            className="flex-1 bg-muted border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-fg focus:outline-none focus:border-brand focus:ring-1 focus:ring-brand" />
          <button className="ui-button" data-tooltip="Buscar ingressos" aria-label="Buscar ingressos"><Search size={16} />Buscar</button>
        </form>

        <p className="text-sm text-muted-fg mb-3">{total} ingresso{total === 1 ? "" : "s"}{query && <> para “{query}”</>}</p>
        {tickets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-12 text-center text-muted-fg">Nenhum ingresso encontrado.</div>
        ) : (
          <ul className="space-y-2" aria-label="Ingressos do evento">
            {tickets.map(ticket => {
              const status = TICKET_STATUS[ticket.status] ?? TICKET_STATUS.ACTIVE;
              const mail = emailStatus(ticket.emailDeliveries[0]);
              return (
                <li key={ticket.id} className="bg-card border border-card-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{ticket.participantName}</p>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${status.color}`}>{status.label}</span>
                    </div>
                    <p className="text-xs text-muted-fg mt-1">
                      <span className="font-mono">{ticket.id.slice(0, 8).toUpperCase()}</span> · {ticket.batch.name} · comprador {maskEmail(ticket.user.email)}
                    </p>
                    <p className={`text-xs mt-1 ${mail.color}`}>{mail.label}</p>
                  </div>
                  {ticket.status === "ACTIVE" && <ResendTicketButton eventId={event.id} ticketId={ticket.id} label={ticket.participantName} />}
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && (
          <nav className="mt-6 flex items-center justify-between text-sm" aria-label="Páginas de ingressos">
            {page > 1 ? <Link href={link(page - 1)}>← Anterior</Link> : <span />}
            <span className="text-muted-fg">Página {page} de {pages}</span>
            {page < pages ? <Link href={link(page + 1)}>Próxima →</Link> : <span />}
          </nav>
        )}
      </div>
    </main>
  );
}

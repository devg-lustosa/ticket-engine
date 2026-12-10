import { notFound } from "next/navigation";
import type { OrganizationStatus } from "@prisma/client";
import { Building2, Filter, ShieldCheck } from "lucide-react";
import { ORGANIZATION_TYPE_LABELS } from "@/services/organization.service";
import { currentPlatformAdmin, organizationsOverview, ORGANIZATION_STATUS_LABELS, parsePeriod } from "@/services/platform.service";
import { formatDocument, formatPhone } from "@/lib/document";
import { formatFeeBps } from "@/lib/platform-fee";
import { OrganizationStatusActions } from "./_components/organization-status-actions";
import { OrganizationFeeForm } from "./_components/organization-fee-form";

export const metadata = { title: "Administração da plataforma" };

const STATUS_STYLE: Record<OrganizationStatus, string> = {
  PENDING: "bg-warning/15 text-warning",
  ACTIVE: "bg-success/15 text-success",
  SUSPENDED: "bg-error/15 text-error",
  REJECTED: "bg-muted text-muted-fg",
};
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" });
const STATUSES = Object.keys(ORGANIZATION_STATUS_LABELS) as OrganizationStatus[];

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ status?: string; de?: string; ate?: string }> }) {
  // Quem não é administrador não descobre que a área existe.
  const admin = await currentPlatformAdmin();
  if (!admin) notFound();

  const query = await searchParams;
  const status = STATUSES.includes(query.status as OrganizationStatus) ? query.status as OrganizationStatus : undefined;
  const period = parsePeriod(query.de, query.ate);
  const { rows, total } = await organizationsOverview(period, status);
  const pending = rows.filter(row => row.status === "PENDING").length;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="mx-auto max-w-6xl px-4 pt-8">
        <p className="text-sm text-muted-fg flex items-center gap-1"><ShieldCheck size={15} aria-hidden="true" />Administração da plataforma</p>
        <h1 className="mt-1 text-3xl font-bold">Organizações</h1>
        <p className="mt-2 text-muted-fg">Aprove novos clientes, suspenda contas e acompanhe vendas e comissão de cada organização.</p>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
        <form className="flex flex-wrap items-end gap-3" aria-label="Filtrar organizações">
          <div>
            <label htmlFor="admin-status" className="block text-xs text-muted-fg mb-1">Situação</label>
            <select id="admin-status" name="status" defaultValue={status ?? ""} className="ui-input">
              <option value="">Todas</option>
              {STATUSES.map(item => <option key={item} value={item}>{ORGANIZATION_STATUS_LABELS[item]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="admin-from" className="block text-xs text-muted-fg mb-1">Vendas de</label>
            <input id="admin-from" type="date" name="de" defaultValue={period.fromDay} className="ui-input" />
          </div>
          <div>
            <label htmlFor="admin-to" className="block text-xs text-muted-fg mb-1">até</label>
            <input id="admin-to" type="date" name="ate" defaultValue={period.toDay} className="ui-input" />
          </div>
          <button className="ui-button" data-tooltip="Aplicar filtros" aria-label="Aplicar filtros"><Filter size={16} />Filtrar</button>
        </form>

        <section aria-label="Totais do período" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-card-border bg-card p-4"><p className="text-xs text-muted-fg">Vendido no período</p><p className="text-2xl font-bold">{money.format(total.grossRevenue)}</p></div>
          <div className="rounded-xl border border-card-border bg-card p-4"><p className="text-xs text-muted-fg">Ingressos emitidos</p><p className="text-2xl font-bold">{total.tickets}</p></div>
          <div className="rounded-xl border border-card-border bg-card p-4"><p className="text-xs text-muted-fg">Comissão da plataforma</p><p className="text-2xl font-bold">{money.format(total.platformFee)}</p></div>
        </section>
        <p className="text-xs text-muted-fg">
          Período de {day.format(period.from)} a {day.format(new Date(period.to.getTime() - 1))}, pela data do pagamento. A comissão usa a taxa gravada em cada pedido na compra, descontados os estornos; mudar a taxa de uma organização só afeta pedidos novos.
        </p>

        {pending > 0 && !status && <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">{pending} {pending === 1 ? "pedido" : "pedidos"} de organização aguardando aprovação. <a className="underline" href="/admin?status=PENDING">Ver só os pedidos</a></p>}

        {rows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-12 text-center text-muted-fg">Nenhuma organização encontrada.</div>
        ) : (
          <ul className="space-y-3" aria-label="Organizações">
            {rows.map(row => {
              const last = row.statusChanges[0];
              return (
                <li key={row.id} className="bg-card border border-card-border rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Building2 size={16} className="text-muted-fg" aria-hidden="true" />
                        <h2 className="font-semibold">{row.name}</h2>
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${STATUS_STYLE[row.status]}`}>{ORGANIZATION_STATUS_LABELS[row.status]}</span>
                      </div>
                      <p className="text-xs text-muted-fg mt-1">
                        {ORGANIZATION_TYPE_LABELS[row.type]} · {row._count.members} na equipe · {row._count.events} evento{row._count.events === 1 ? "" : "s"} · {row.status === "PENDING" || row.status === "REJECTED" ? "pedido em" : "cliente desde"} {day.format(row.createdAt)}
                      </p>
                      {last && <p className="text-xs text-muted-fg mt-1">Última mudança em {day.format(last.createdAt)}: {ORGANIZATION_STATUS_LABELS[last.toStatus].toLowerCase()}{last.reason ? <> — “{last.reason}”</> : null}</p>}
                      <div className="mt-2">
                        <OrganizationFeeForm organizationId={row.id} name={row.name} bps={row.platformFeeBps}
                          minPerTicket={row.platformFeeMinPerTicket === null ? null : Number(row.platformFeeMinPerTicket)} editable={row.status !== "REJECTED"} />
                        {row.feeChanges[0] && <p className="text-xs text-muted-fg mt-1">Taxa alterada em {day.format(row.feeChanges[0].createdAt)} por {row.feeChanges[0].changedBy.name} (antes {formatFeeBps(row.feeChanges[0].fromBps)}).</p>}
                      </div>
                      {row.requestedBy && (
                        <dl aria-label={"Pedido de " + row.name} className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                          <div><dt className="inline text-muted-fg">Pedido por </dt><dd className="inline break-all">{row.requestedBy.name} ({row.requestedBy.email})</dd></div>
                          {row.document && <div><dt className="inline text-muted-fg">{row.document.length === 14 ? "CNPJ " : "CPF "}</dt><dd className="inline">{formatDocument(row.document)}</dd></div>}
                          {row.city && <div><dt className="inline text-muted-fg">Cidade </dt><dd className="inline">{row.city}{row.state ? " – " + row.state : ""}</dd></div>}
                          {row.contactName && <div><dt className="inline text-muted-fg">Responsável </dt><dd className="inline">{row.contactName}</dd></div>}
                          {row.contactPhone && <div><dt className="inline text-muted-fg">Telefone/WhatsApp </dt><dd className="inline"><a className="underline" href={"https://wa.me/55" + row.contactPhone} target="_blank" rel="noopener noreferrer">{formatPhone(row.contactPhone)}</a></dd></div>}
                        </dl>
                      )}
                    </div>
                    <OrganizationStatusActions organizationId={row.id} name={row.name} status={row.status} />
                  </div>
                  <dl className="grid grid-cols-3 gap-3 border-t border-border/60 pt-3 text-sm">
                    <div><dt className="text-xs text-muted-fg">Vendido</dt><dd className="font-semibold">{money.format(row.sales.grossRevenue)}</dd></div>
                    <div><dt className="text-xs text-muted-fg">Ingressos</dt><dd className="font-semibold">{row.sales.totalTicketsValid}{row.sales.cortesias > 0 && <span className="text-xs font-normal text-muted-fg"> ({row.sales.cortesias} cortesia{row.sales.cortesias === 1 ? "" : "s"})</span>}</dd></div>
                    <div><dt className="text-xs text-muted-fg">Comissão</dt><dd className="font-semibold">{money.format(row.sales.platformFee)}</dd></div>
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}

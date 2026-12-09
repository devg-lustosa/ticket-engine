import Link from "next/link";
import type { OrganizationStatus } from "@prisma/client";
import { Building2, CheckCircle2, Clock3, LayoutDashboard, LogIn, UserPlus, XCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { formatPhone, normalizePhone } from "@/lib/document";
import { ORGANIZATION_TYPE_LABELS } from "@/services/organization.service";
import { requestsOf } from "@/services/organizer-request.service";
import { OrganizerRequestForm } from "./_components/organizer-request-form";

export const metadata = { title: "Quero vender ingressos" };

const day = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short" });

const STATUS: Record<OrganizationStatus, { label: string; style: string; icon: typeof Clock3 }> = {
  PENDING: { label: "Em análise", style: "bg-warning/15 text-warning", icon: Clock3 },
  ACTIVE: { label: "Aprovado", style: "bg-success/15 text-success", icon: CheckCircle2 },
  SUSPENDED: { label: "Aprovado · suspensa", style: "bg-error/15 text-error", icon: XCircle },
  REJECTED: { label: "Recusado", style: "bg-muted text-muted-fg", icon: XCircle },
};

const steps = [
  "Preencha os dados da sua casa, atlética ou produtora.",
  "A equipe da plataforma confere o pedido. Você acompanha a situação nesta página.",
  "Você recebe a resposta por e-mail. Aprovado, a organização é criada e você vira o organizador dela.",
];

export default async function SellTicketsPage() {
  const client = await createClient();
  const { data: { user: authUser } } = await client.auth.getUser();
  const user = authUser ? await prisma.user.findUnique({ where: { authId: authUser.id }, select: { id: true, name: true, phone: true } }) : null;
  const requests = user ? await requestsOf(user.id) : [];
  const pending = requests.some(request => request.status === "PENDING");

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm text-muted-fg flex items-center gap-1"><Building2 size={15} aria-hidden="true" />Para casas, atléticas e produtores</p>
      <h1 className="mt-2 text-3xl font-bold">Quero vender ingressos</h1>
      <p className="mt-3 text-muted-fg">Peça sua conta de organizador pelo site. Depois da aprovação, você cria eventos, lotes, cupons e a equipe da portaria.</p>
      <ol className="mt-5 list-decimal space-y-2 pl-5 text-sm text-muted-fg">{steps.map(step => <li key={step}>{step}</li>)}</ol>

      {requests.length > 0 && (
        <section aria-labelledby="meus-pedidos" className="mt-8">
          <h2 id="meus-pedidos" className="text-xl font-semibold">Seus pedidos</h2>
          <ul className="mt-3 space-y-3" aria-label="Seus pedidos">
            {requests.map(request => {
              const status = STATUS[request.status];
              const Icon = status.icon;
              const decision = request.statusChanges[0];
              return (
                <li key={request.id} className="rounded-xl border border-card-border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{request.name}</h3>
                    <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${status.style}`}><Icon size={12} aria-hidden="true" />{status.label}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-fg">{ORGANIZATION_TYPE_LABELS[request.type]} · pedido em {day.format(request.createdAt)}</p>
                  {request.status === "PENDING" && <p className="mt-2 text-sm text-muted-fg">Estamos analisando. A resposta chega por e-mail.</p>}
                  {request.status === "REJECTED" && decision?.reason && <p className="mt-2 text-sm text-muted-fg">Motivo: “{decision.reason}”. Corrija o que foi apontado e envie um novo pedido.</p>}
                  {request.status === "ACTIVE" && (
                    <Link href="/painel" className="ui-button mt-3 text-sm" data-tooltip="Abrir a Gestão da organização"><LayoutDashboard size={15} aria-hidden="true" />Abrir a Gestão</Link>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section aria-labelledby="novo-pedido" className="mt-8 rounded-2xl border border-border bg-card p-5 sm:p-7">
        <h2 id="novo-pedido" className="text-xl font-semibold">{requests.length ? "Novo pedido" : "Dados do pedido"}</h2>
        {!user ? (
          <div className="mt-3 space-y-4">
            <p className="text-sm text-muted-fg">Entre na sua conta para enviar o pedido. O resultado chega no e-mail da conta.</p>
            <div className="flex flex-wrap gap-2">
              <Link href="/login" className="ui-button text-sm" data-tooltip="Entrar na sua conta"><LogIn size={15} aria-hidden="true" />Entrar</Link>
              <Link href="/cadastro" className="nav-control border border-border text-sm" data-tooltip="Criar uma conta grátis"><UserPlus size={15} aria-hidden="true" />Criar conta</Link>
            </div>
          </div>
        ) : pending ? (
          <p role="status" className="mt-3 text-sm text-muted-fg">Você já tem um pedido em análise. Assim que ele for respondido, você poderá enviar outro.</p>
        ) : (
          <OrganizerRequestForm defaultContactName={user.name} defaultPhone={user.phone ? formatPhone(normalizePhone(user.phone) ?? user.phone) : ""} />
        )}
      </section>
    </main>
  );
}

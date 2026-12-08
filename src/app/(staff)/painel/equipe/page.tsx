import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import Link from "next/link";
import { LayoutDashboard, Users, Shield, Plus, MoreVertical } from "lucide-react";
import { AddTeamMemberForm } from "./_components/add-team-member-form";
import { RemoveTeamMemberButton } from "./_components/remove-team-member-button";
import { ChangeRoleSelect } from "./_components/change-role-select";
import { ORGANIZATION_TYPE_LABELS, organizationsOf } from "@/services/organization.service";

export default async function TeamManagementPage({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const dbUser = await prisma.user.findUnique({ where: { authId: user.id } });
  if (!dbUser) redirect("/painel");

  // Só aparecem organizações em que a pessoa é organizadora, e só a equipe delas.
  const organizations = await organizationsOf(dbUser.id, "ORGANIZER");
  if (!organizations.length) redirect("/painel");
  const { org } = await searchParams;
  const organization = org ? organizations.find(item => item.id === org) : organizations[0];
  if (!organization) redirect("/painel/equipe");

  const teamMembers = (await prisma.organizationMember.findMany({
    where: { organizationId: organization.id },
    select: { role: true, user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "desc" },
  })).map(member => ({ ...member.user, role: member.role }));

  return (
    <main className="min-h-screen bg-background text-foreground">
      {/* Header */}
      <header className="border-b border-border bg-card/80 backdrop-blur-sm relative">
        <div className="max-w-6xl mx-auto px-4 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-brand/20 flex items-center justify-center shrink-0">
              <LayoutDashboard size={16} className="text-brand" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-foreground leading-tight sm:leading-normal">
                Dashboard de Eventos
              </h1>
              <p className="text-xs text-muted-fg">Organizador</p>
            </div>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <Link href="/" className="px-2 py-1.5 text-sm text-muted-fg hover:text-foreground transition-colors whitespace-nowrap">
              ← Voltar
            </Link>
          </div>
        </div>
      </header>

      {/* Conteúdo */}
      <div className="max-w-6xl mx-auto px-4 py-8">
        
        {/* Navegação Secundária */}
        <div className="flex items-center gap-6 border-b border-border mb-8 pb-4">
          <Link href="/painel" className="text-muted-fg hover:text-foreground font-medium pb-4 -mb-[17px] transition-colors">
            Seus Eventos
          </Link>
          <Link href="/painel/equipe" className="text-brand font-medium border-b-2 border-brand pb-4 -mb-[17px]">
            Gestão de Equipe
          </Link>
          <Link href="/painel/configuracoes" className="text-muted-fg hover:text-foreground font-medium pb-4 -mb-[17px] transition-colors">
            Configurações
          </Link>
        </div>

        <div className="mb-6">
          <p className="text-sm text-muted-fg">Organização</p>
          <h2 className="text-xl font-semibold text-foreground">{organization.name} <span className="text-sm font-normal text-muted-fg">· {ORGANIZATION_TYPE_LABELS[organization.type]}</span></h2>
          {organizations.length > 1 && (
            <nav aria-label="Organizações" className="mt-3 flex flex-wrap gap-2">
              {organizations.map(item => (
                <Link key={item.id} href={"/painel/equipe?org=" + item.id} aria-current={item.id === organization.id ? "page" : undefined}
                  className={`nav-control border ${item.id === organization.id ? "border-brand text-brand" : "border-border text-muted-fg"}`}>
                  {item.name}
                </Link>
              ))}
            </nav>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* Formulário (Esquerda) */}
          <div className="lg:col-span-1">
            <div className="bg-card border border-card-border rounded-xl p-6 shadow-xl sticky top-28">
              <h2 className="text-lg font-semibold mb-1 text-foreground">Convidar Membro</h2>
              <p className="text-sm text-muted-fg mb-6">
                O usuário já deve ter criado uma conta na plataforma.
              </p>
              <AddTeamMemberForm organizationId={organization.id} />
            </div>
          </div>

          {/* Lista (Direita) */}
          <div className="lg:col-span-2">
            <h2 className="text-lg font-semibold mb-4 text-foreground">Membros da Equipe</h2>
            
            <div className="space-y-4">
              {teamMembers.map((member) => (
                <div 
                  key={member.id} 
                  className="bg-card border border-card-border rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors hover:shadow-sm"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center shrink-0">
                      {member.role === "ORGANIZER" ? (
                        <Shield size={18} className="text-brand" />
                      ) : (
                        <Users size={18} className="text-muted-fg" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-semibold text-foreground">{member.name}</h3>
                        {member.id === dbUser.id && (
                          <span className="text-[10px] bg-brand/20 text-brand px-2 py-0.5 rounded-full border border-brand/30 uppercase tracking-wider font-bold">Você</span>
                        )}
                      </div>
                      <p className="text-sm text-muted-fg">{member.email}</p>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-3">
                    {member.id === dbUser.id ? (
                      <span className={`text-xs px-2.5 py-1 rounded-md font-medium border ${member.role === 'ORGANIZER' ? 'bg-brand/10 text-brand border-brand/20' : 'bg-muted text-foreground border-border'}`}>
                        {member.role === "ORGANIZER" ? "Organizador" : "Segurança (Portaria)"}
                      </span>
                    ) : (
                      <ChangeRoleSelect email={member.email} currentRole={member.role} organizationId={organization.id} />
                    )}

                    {member.id !== dbUser.id && (
                      <RemoveTeamMemberButton userId={member.id} organizationId={organization.id} />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          
        </div>
      </div>
    </main>
  );
}

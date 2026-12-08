import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { organizationsOf } from "@/services/organization.service";
import { NovoEventoForm } from "./_components/novo-evento-form";

export default async function NovoEventoPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const dbUser = await prisma.user.findUnique({ where: { authId: user.id } });
  if (!dbUser) redirect("/painel");

  const organizations = await organizationsOf(dbUser.id, "ORGANIZER");
  if (!organizations.length) redirect("/painel");

  return <NovoEventoForm organizations={organizations.map(({ id, name }) => ({ id, name }))} />;
}

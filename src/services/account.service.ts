import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { formatDocument } from "@/lib/document";
import { displayableImage } from "@/lib/images";
import { cpfOf, personName } from "@/lib/user-input";

type AuthUser = { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null };

/** Contas antigas guardaram o CPF com pontuação: procura nos dois formatos. */
export async function cpfInUse(cpf: string, exceptAuthId: string) {
  return Boolean(await prisma.user.findFirst({ where: { cpf: { in: [cpf, formatDocument(cpf)] }, authId: { not: exceptAuthId } }, select: { id: true } }));
}

/**
 * Garante o cadastro local de quem entrou pelo Supabase Auth. Os metadados vêm do próprio usuário
 * (a chave pública do Supabase permite criar contas sem passar pelo site), então são validados aqui.
 * Um CPF inválido ou já usado fica vazio: a pessoa informa no perfil, sem revelar de quem ele é.
 */
export async function ensureAccount(user: AuthUser) {
  const existing = await prisma.user.findUnique({ where: { authId: user.id }, select: { nickname: true } });
  if (existing) return { created: false, nickname: existing.nickname };
  const meta = user.user_metadata ?? {};
  const cpf = cpfOf(meta.cpf);
  const avatar = typeof meta.avatar_url === "string" && meta.avatar_url.startsWith("https://") ? displayableImage(meta.avatar_url) : null;
  const data = { authId: user.id, email: user.email!, name: personName(meta.full_name) ?? personName(meta.name) ?? "Usuário", avatarUrl: avatar, role: "BUYER" as const };
  try {
    await prisma.user.create({ data: { ...data, cpf: cpf && !await cpfInUse(cpf, user.id) ? cpf : null } });
  } catch (error) {
    // Outra conta gravou o mesmo CPF neste instante.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002" || !String(error.meta?.target).includes("cpf")) throw error;
    await prisma.user.create({ data: { ...data, cpf: null } });
  }
  return { created: true, nickname: null };
}
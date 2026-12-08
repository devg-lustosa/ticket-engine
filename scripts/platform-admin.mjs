// Concede, remove ou lista administradores da plataforma (TE-03).
// Não existe tela para isso de propósito: só quem tem acesso ao banco promove alguém.
//
//   node --env-file=.env scripts/platform-admin.mjs list
//   node --env-file=.env scripts/platform-admin.mjs grant pessoa@exemplo.com
//   node --env-file=.env scripts/platform-admin.mjs revoke pessoa@exemplo.com
//
// A conta precisa existir (a pessoa já fez login ao menos uma vez).
import { PrismaClient } from "@prisma/client";

const [command, rawEmail] = process.argv.slice(2);
const prisma = new PrismaClient();

async function main() {
  if (command === "list") {
    const admins = await prisma.user.findMany({ where: { platformAdmin: true }, select: { email: true, name: true }, orderBy: { email: "asc" } });
    console.log(admins.length ? admins.map(admin => `${admin.email} (${admin.name})`).join("\n") : "Nenhum administrador.");
    return;
  }
  if ((command !== "grant" && command !== "revoke") || !rawEmail) {
    console.error("Uso: platform-admin.mjs list | grant <email> | revoke <email>");
    process.exitCode = 1;
    return;
  }
  const email = rawEmail.trim().toLowerCase();
  const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true, email: true, platformAdmin: true } });
  if (!user) {
    console.error("Conta não encontrada. A pessoa precisa entrar na plataforma ao menos uma vez.");
    process.exitCode = 1;
    return;
  }
  const platformAdmin = command === "grant";
  if (command === "revoke" && user.platformAdmin) {
    const others = await prisma.user.count({ where: { platformAdmin: true, id: { not: user.id } } });
    if (!others) console.warn("Aviso: este era o último administrador da plataforma.");
  }
  await prisma.user.update({ where: { id: user.id }, data: { platformAdmin } });
  console.log(`${user.email}: ${platformAdmin ? "agora é administrador da plataforma" : "deixou de ser administrador da plataforma"}.`);
}

main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }).finally(() => prisma.$disconnect());

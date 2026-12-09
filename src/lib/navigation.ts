export type NavigationRole = "BUYER" | "ORGANIZER" | "STAFF" | string | null;
export type NavigationIcon = "home" | "manage" | "gate" | "tickets" | "admin" | "sell" | "help";
/** Acesso que não vem do papel nas organizações. */
export type NavigationAccess = { platformAdmin?: boolean };
export type NavigationLink = { label: string; href: string; description: string; icon: NavigationIcon };
type SearchLink = { label: string; href: string; description: string };
const SELL_LINK: NavigationLink = { label: "Quero vender ingressos", href: "/quero-vender", description: "Peça sua conta de organizador", icon: "sell" };

/** Where "/" sends each profile right after login. */
export function homeForRole(role: NavigationRole) {
  if (role === "STAFF") return "/portaria";
  return "/eventos";
}

/**
 * Main bar: one direct button per task, no dropdowns.
 * Início is always the public catalog; management lives behind Gestão.
 */
export function navigationForRole(role: NavigationRole, access: NavigationAccess = {}): NavigationLink[] {
  const links: NavigationLink[] = [
    { label: "Início", href: "/eventos", description: "Todos os eventos à venda", icon: "home" },
  ];
  if (role === "ORGANIZER") links.push({ label: "Gestão", href: "/painel", description: "Eventos, vendas e operação da organização", icon: "manage" });
  if (role === "ORGANIZER" || role === "STAFF") links.push({ label: "Portaria", href: "/portaria", description: "Validar a entrada dos ingressos", icon: "gate" });
  if (role) links.push({ label: "Meus ingressos", href: "/meus-ingressos", description: "QR Code, participante e reembolso", icon: "tickets" });
  if (access.platformAdmin) links.push({ label: "Administração", href: "/admin", description: "Organizações, aprovações e comissão da plataforma", icon: "admin" });
  // Quem ainda não organiza eventos pede a conta pelo site (TE-02).
  if (role !== "ORGANIZER") links.push(SELL_LINK);
  links.push({ label: "Ajuda", href: "/ajuda", description: "Como comprar, gerenciar e operar", icon: "help" });
  return links;
}

/** A bar link stays highlighted on its sub-pages (e.g. Gestão on /painel/equipe). */
export function isActiveLink(pathname: string, href: string) {
  if (href === "/eventos") return pathname === "/eventos" || pathname.startsWith("/evento/");
  return pathname === href || pathname.startsWith(href + "/");
}

/** Search also reaches pages that sit inside a section of the bar. */
export function searchLinksForRole(role: NavigationRole, access: NavigationAccess = {}): SearchLink[] {
  const extras: SearchLink[] = [];
  if (role === "ORGANIZER") extras.push(
    { label: "Criar evento", href: "/painel/eventos/novo", description: "Prepare a programação e os lotes" },
    { label: "Equipe", href: "/painel/equipe", description: "Contas de operação da casa" },
    { label: "Configurações", href: "/painel/configuracoes", description: "Dados da sua conta de organização" },
    { label: "Nova organização", href: "/quero-vender", description: "Pedir outra conta de organizador" },
  );
  extras.push({ label: "Acessibilidade", href: "/ajuda#acessibilidade", description: "Teclado, leitura e avisos" });
  return [...navigationForRole(role, access), ...extras];
}

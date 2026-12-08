import { describe, expect, it } from "vitest";
import { homeForRole, isActiveLink, navigationForRole, searchLinksForRole } from "@/lib/navigation";

const labels = (role: string | null) => navigationForRole(role).map(link => link.label);

describe("entrada e navegação por perfil", () => {
  it("deveLevarCompradorAoCatalogo", () => { expect(homeForRole("BUYER")).toBe("/eventos"); });
  it("deveLevarOrganizadorAoCatalogo", () => { expect(homeForRole("ORGANIZER")).toBe("/eventos"); });
  it("deveLevarPorteiroDiretamenteAPortaria", () => { expect(homeForRole("STAFF")).toBe("/portaria"); });
  it("deveApontarInicioParaOCatalogoEmTodosOsPerfis", () => {
    for (const role of [null, "BUYER", "ORGANIZER", "STAFF"]) expect(navigationForRole(role)[0]).toMatchObject({ label: "Início", href: "/eventos" });
  });
  it("deveMostrarBotoesDiretosPorPerfil", () => {
    expect(labels(null)).toEqual(["Início", "Ajuda"]);
    expect(labels("BUYER")).toEqual(["Início", "Meus ingressos", "Ajuda"]);
    expect(labels("ORGANIZER")).toEqual(["Início", "Gestão", "Portaria", "Meus ingressos", "Ajuda"]);
    expect(labels("STAFF")).toEqual(["Início", "Portaria", "Meus ingressos", "Ajuda"]);
  });
  it("deveOcultarGestaoFinanceiraDoPorteiro", () => {
    expect(searchLinksForRole("STAFF").some(link => link.href.startsWith("/painel"))).toBe(false);
  });
  it("deveManterGestaoDestacadaNasSubpaginasDoPainel", () => {
    expect(isActiveLink("/painel/equipe", "/painel")).toBe(true);
    expect(isActiveLink("/evento/festa", "/eventos")).toBe(true);
    expect(isActiveLink("/portaria", "/painel")).toBe(false);
  });
  it("deveEncontrarEquipeECriarEventoNaBuscaDoOrganizador", () => {
    expect(searchLinksForRole("ORGANIZER").map(link => link.href)).toEqual(expect.arrayContaining(["/painel/equipe", "/painel/eventos/novo"]));
  });
  it("deveManterAjudaEmTodosOsPerfis", () => { expect(navigationForRole(null)).toContainEqual(expect.objectContaining({ href: "/ajuda" })); });
  it("deveMostrarAdministracaoSomenteAoAdministradorDaPlataforma", () => {
    for (const role of [null, "BUYER", "ORGANIZER", "STAFF"]) expect(navigationForRole(role).some(link => link.href === "/admin")).toBe(false);
    expect(navigationForRole("BUYER", { platformAdmin: true }).map(link => link.label)).toEqual(["Início", "Meus ingressos", "Administração", "Ajuda"]);
    expect(searchLinksForRole("ORGANIZER", { platformAdmin: true }).map(link => link.href)).toContain("/admin");
  });
});

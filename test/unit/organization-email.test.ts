import { describe, expect, it } from "vitest";
import { render } from "@react-email/render";
import OrganizationDecisionEmail from "@/emails/OrganizationDecisionEmail";

describe("e-mail do resultado do pedido de organizador", () => {
  it("deveLevarOAprovadoParaAGestao", async () => {
    const html = await render(OrganizationDecisionEmail({ recipientName: "Maria", organizationName: "Atlética Exemplo", approved: true, actionUrl: "https://ingressos.test/painel" }));
    expect(html).toContain("foi aprovado");
    expect(html).toContain("Atlética Exemplo");
    expect(html).toContain('href="https://ingressos.test/painel"');
    expect(html).not.toContain("Motivo:");
  });
  it("deveMostrarOMotivoDaRecusaEOCaminhoParaNovoPedido", async () => {
    const html = await render(OrganizationDecisionEmail({ recipientName: "Maria", organizationName: "Atlética Exemplo", approved: false, reason: "CNPJ não confere", actionUrl: "https://ingressos.test/quero-vender" }));
    expect(html).toContain("não foi aprovado");
    expect(html).toContain("Motivo: CNPJ não confere");
    expect(html).toContain('href="https://ingressos.test/quero-vender"');
  });
});

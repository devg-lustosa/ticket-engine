import { describe, expect, it } from "vitest";
import { formatFeeBps, organizerSharePercent, platformFeeCents } from "@/lib/platform-fee";

describe("taxa da plataforma por contrato", () => {
  it("aplica o percentual do contrato sobre o valor pago, arredondando ao centavo", () => {
    expect(platformFeeCents(5000, 1, 1000, null)).toBe(500);
    expect(platformFeeCents(5000, 1, 750, null)).toBe(375);
    expect(platformFeeCents(3333, 1, 750, null)).toBe(250); // 249,975 centavos
    expect(platformFeeCents(5000, 1, 0, null)).toBe(0);
  });

  it("usa o mínimo por ingresso quando ele supera o percentual, sem passar do pedido", () => {
    expect(platformFeeCents(5000, 1, 500, 400)).toBe(400);
    expect(platformFeeCents(10000, 2, 500, 400)).toBe(800);
    expect(platformFeeCents(20000, 2, 1000, 400)).toBe(2000);
    expect(platformFeeCents(300, 1, 1000, 500)).toBe(300);
  });

  it("não cobra taxa de pedido gratuito", () => {
    expect(platformFeeCents(0, 2, 1000, 500)).toBe(0);
  });

  it("calcula a parte do organizador com até 4 casas, sem sobrar para o split", () => {
    expect(organizerSharePercent(5000, 500)).toBe(90);
    expect(organizerSharePercent(5000, 375)).toBe(92.5);
    expect(organizerSharePercent(3333, 250)).toBe(92.4992); // 92,49924...
    expect(organizerSharePercent(300, 300)).toBe(0);
    expect(organizerSharePercent(0, 0)).toBe(0);
  });

  it("mostra a taxa em percentual brasileiro", () => {
    expect(formatFeeBps(1000)).toBe("10%");
    expect(formatFeeBps(750)).toBe("7,5%");
    expect(formatFeeBps(1234)).toBe("12,34%");
  });
});

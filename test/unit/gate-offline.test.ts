import { expect, it } from "vitest";
import { appendOfflineEntry, attemptId, canReplay, entryText, gateStorageKey, newDevice, offlineBlock } from "@/lib/gate-offline";
import { deviceNameOf } from "@/lib/user-input";

it("deveSepararCachePorOperadorEEvento", () => {
  expect(gateStorageKey("operador-a", "sexta")).not.toBe(gateStorageKey("operador-b", "sexta"));
  expect(gateStorageKey("operador-a", "sexta")).not.toBe(gateStorageKey("operador-a", "sabado"));
});
it("deveRecusarPendenciaDeOutroEvento", () => {
  expect(canReplay({ eventId: "sabado", state: "PENDING" }, "sexta")).toBe(false);
});
it("devePreservarConflitoParaRevisaoSemReenviarAutomaticamente", () => {
  expect(canReplay({ eventId: "sexta", state: "CONFLICT" }, "sexta")).toBe(false);
});

it("deveRecusarRepeticaoDoIngressoNoDiarioPersistido", () => {
  expect(() => appendOfflineEntry({ used: ["ticket-1"], queue: [] }, "ticket-1", { id: "entry-2", eventId: "sexta", qrHash: "qr", at: "2026-11-11T12:00:00Z", state: "PENDING" })).toThrow("Ingresso já registrado neste aparelho.");
});

it("deveGuardarEntradaEPendenciaNoMesmoRegistroSemPerderPendenciasAnteriores", () => {
  expect(appendOfflineEntry({ used: [], queue: [{ id: "entry-1", eventId: "sexta", qrHash: "qr-1", at: "2026-11-11T12:00:00Z", state: "CONFLICT" }] }, "ticket-2", { id: "entry-2", eventId: "sexta", qrHash: "qr-2", at: "2026-11-11T12:01:00Z", state: "PENDING" })).toMatchObject({ used: ["ticket-2"], queue: [{ id: "entry-1" }, { id: "entry-2" }] });
});

it("deveValidarSemInternetSomenteNaContingenciaComListaBaixada", () => {
  const holder = { leaseId: "l", deviceName: "Portão 1", operatorName: "Ana", acquiredAt: "2026-11-11T12:00:00Z", mine: false };
  expect(offlineBlock(true, "2026-11-11T12:00:00Z", null)).toBeNull();
  expect(offlineBlock(true, null, null)).toContain("Baixe os ingressos");
  // Ter a lista baixada não basta: foi assim que dois aparelhos aceitavam o mesmo ingresso.
  expect(offlineBlock(false, "2026-11-11T12:00:00Z", null)).toContain("não é a contingência");
  expect(offlineBlock(false, "2026-11-11T12:00:00Z", holder)).toContain("encaminhe a fila para Portão 1");
});

it("deveRepetirAMesmaLeituraSomentePorUmMinuto", () => {
  const pending = new Map<string, { id: string; at: number }>();
  let next = 0;
  const create = () => "leitura-" + ++next;
  expect(attemptId(pending, "qr", 0, create)).toBe("leitura-1");
  expect(attemptId(pending, "qr", 59_999, create)).toBe("leitura-1");
  expect(attemptId(pending, "outro", 1, create)).toBe("leitura-2");
  // Um minuto depois da primeira tentativa já pode ser outra pessoa com o mesmo QR.
  expect(attemptId(pending, "qr", 60_000, create)).toBe("leitura-3");
});

it("deveMostrarNomeHorarioEAparelhoDaOutraEntrada", () => {
  const text = entryText({ participantName: "Maria", usedAt: "2026-11-11T12:05:00Z", device: "Portão 1" });
  expect(text).toMatch(/^Maria entrou em \d{2}\/11,? \d{2}:05 \(Portão 1\)$/);
  expect(entryText({ participantName: "Maria", usedAt: null, device: null })).toBe("Maria entrou (aparelho não identificado)");
});

it("deveValidarONomeDoAparelho", () => {
  expect(newDevice("3fa85f64-5717-4562-b3fc-2c963f66afa6").name).toBe("Aparelho 3FA8");
  expect(deviceNameOf("  Portão   1 ")).toBe("Portão 1");
  for (const value of ["", "   ", "x".repeat(41), "Port\u202Eão", null, 3]) expect(deviceNameOf(value)).toBeNull();
});
import { afterEach, expect, it, vi } from "vitest";
import { EmailSendError, emailSender, sendTicketEmail } from "@/services/email.service";

const delivery = vi.hoisted(() => ({ send: vi.fn().mockResolvedValue({ data: { id: "synthetic-email" }, error: null }) }));
vi.mock("resend", () => ({ Resend: class { emails = delivery; } }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); delivery.send.mockClear(); });

it("deveIncorporarQrComoAnexoPngSemEnviarCodigoAUmGeradorExterno", async () => {
  vi.stubEnv("RESEND_API_KEY", "synthetic-local-key");
  vi.spyOn(console, "log").mockImplementation(() => {});
  await sendTicketEmail("synthetic@example.test", { participantName: "Participante Sintético", eventName: "Evento de Teste", eventDate: "12/12/2026", venue: "Casa de Teste", qrHash: "synthetic-qr-bearer-code" });
  const message = delivery.send.mock.calls[0][0];
  expect(message.html).not.toContain("qrserver.com");
  expect(message.html).toContain("cid:ticket-qr");
  expect(message.attachments[0].contentId).toBe("ticket-qr");
  expect(Buffer.from(message.attachments[0].content).subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
});

const data = { participantName: "Participante", eventName: "Evento", eventDate: "12/12/2026", venue: "Casa", qrHash: "synthetic-qr" };

it("deveUsarRemetenteConfiguradoEChaveDeIdempotencia", async () => {
  vi.stubEnv("RESEND_API_KEY", "synthetic-local-key");
  vi.stubEnv("EMAIL_FROM", "Ingressos <ingressos@example.test>");
  expect(await sendTicketEmail("synthetic@example.test", data, { idempotencyKey: "ticket-email-1" })).toEqual({ id: "synthetic-email" });
  expect(delivery.send.mock.calls[0][0].from).toBe("Ingressos <ingressos@example.test>");
  expect(delivery.send.mock.calls[0][1]).toEqual({ idempotencyKey: "ticket-email-1" });
});

it("deveUsarRemetenteDeTesteSemEmailFrom", () => {
  vi.stubEnv("EMAIL_FROM", "");
  expect(emailSender()).toBe("Ticket Engine <onboarding@resend.dev>");
});

it.each([
  [{ name: "rate_limit_exceeded", statusCode: 429 }, true],
  [{ name: "internal_server_error", statusCode: 500 }, true],
  [{ name: "application_error", statusCode: null }, true],
  [{ name: "validation_error", statusCode: 422 }, false],
  [{ name: "invalid_from_address", statusCode: 403 }, false],
])("deveClassificarRecusaDoProvedor %o", async (error, retryable) => {
  vi.stubEnv("RESEND_API_KEY", "synthetic-local-key");
  delivery.send.mockResolvedValueOnce({ data: null, error });
  await expect(sendTicketEmail("synthetic@example.test", data)).rejects.toMatchObject({ name: "EmailSendError", retryable });
});

it("deveTratarFalhaDeRedeESemChaveComoTemporarias", async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  await expect(sendTicketEmail("synthetic@example.test", data)).rejects.toMatchObject({ retryable: true });
  vi.stubEnv("RESEND_API_KEY", "synthetic-local-key");
  delivery.send.mockRejectedValueOnce(new TypeError("fetch failed"));
  await expect(sendTicketEmail("synthetic@example.test", data)).rejects.toBeInstanceOf(EmailSendError);
});

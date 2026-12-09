import { Resend } from "resend";
import TicketEmail from "@/emails/TicketEmail";
import OrganizationDecisionEmail, { type OrganizationDecisionEmailProps } from "@/emails/OrganizationDecisionEmail";
import { render } from "@react-email/render";
import QRCode from "qrcode";

// Usa um valor genérico durante o build caso a variável não exista
const resend = new Resend(process.env.RESEND_API_KEY || "re_dummy_key_for_build");

/** Remetente de testes do Resend; só entrega para o dono da conta. Produção precisa de EMAIL_FROM com domínio verificado. */
const TEST_SENDER = "Ticket Engine <onboarding@resend.dev>";

export function emailSender() {
  return process.env.EMAIL_FROM?.trim() || TEST_SENDER;
}

/** Falha de envio. `retryable` diz se vale tentar de novo mais tarde. */
export class EmailSendError extends Error {
  constructor(message: string, public retryable: boolean) { super(message); this.name = "EmailSendError"; }
}

export type TicketEmailData = {
  participantName: string;
  eventName: string;
  eventDate: string;
  venue: string;
  qrHash: string;
  /** Frase de abertura; o padrão fala de pagamento aprovado. */
  intro?: string;
  /** Código curto aceito pela portaria. */
  shortCode?: string;
};

/** Erros do Resend: 4xx (menos 408 e 429) não melhora com nova tentativa. */
function providerError(error: { name: string; statusCode?: number | null }) {
  const status = error.statusCode ?? null;
  const permanent = status !== null && status >= 400 && status < 500 && status !== 408 && status !== 429;
  return new EmailSendError(`${error.name}${status ? ` (${status})` : ""}`, !permanent);
}

/** Resultado do pedido de cadastro de organizador (TE-02). */
export async function sendOrganizationEmail(to: string, data: OrganizationDecisionEmailProps, options: { idempotencyKey?: string } = {}): Promise<{ id: string | null }> {
  if (!process.env.RESEND_API_KEY) throw new EmailSendError("RESEND_API_KEY não configurada.", true);
  const html = await render(OrganizationDecisionEmail(data) as React.ReactElement);
  let result;
  try {
    result = await resend.emails.send({
      from: emailSender(),
      to: [to],
      subject: data.approved ? `${data.organizationName} foi aprovada na Ticket Engine` : `Resposta ao pedido de ${data.organizationName}`,
      html,
    }, options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined);
  } catch (error) {
    throw new EmailSendError(error instanceof Error ? error.name : "UnknownError", true);
  }
  if (result.error) throw providerError(result.error as { name: string; statusCode?: number | null });
  return { id: result.data?.id ?? null };
}

export async function sendTicketEmail(to: string, ticketData: TicketEmailData, options: { idempotencyKey?: string } = {}): Promise<{ id: string | null }> {
  if (!process.env.RESEND_API_KEY) throw new EmailSendError("RESEND_API_KEY não configurada.", true);

  const qrImage = await QRCode.toBuffer(ticketData.qrHash, { type: "png", width: 300, margin: 4, errorCorrectionLevel: "M" });
  const htmlContent = await render(TicketEmail({ ...ticketData, qrImageUrl: "cid:ticket-qr" }) as React.ReactElement);

  let result;
  try {
    result = await resend.emails.send({
      from: emailSender(),
      to: [to],
      subject: `Seu ingresso para ${ticketData.eventName}`,
      html: htmlContent,
      attachments: [{ filename: "ingresso.png", content: qrImage, contentId: "ticket-qr", contentType: "image/png" }],
    }, options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined);
  } catch (error) {
    // Rede ou provedor fora do ar: tentar de novo depois.
    throw new EmailSendError(error instanceof Error ? error.name : "UnknownError", true);
  }

  // Endereço ou remetente recusado não melhora com nova tentativa.
  if (result.error) throw providerError(result.error as { name: string; statusCode?: number | null });
  return { id: result.data?.id ?? null };
}

import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, requireActor } from "@/lib/api";
import { EmailSendError, emailSender, sendTicketEmail } from "@/services/email.service";

export async function GET(_request?: Request) {
  return new NextResponse(null, { status: 404 });
}

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") return new NextResponse(null, { status: 404 });
  try {
    assertSameOrigin(request);
    const actor = await requireActor(["ORGANIZER"]);
    const result = await sendTicketEmail(actor.email, { participantName: actor.name, eventName: "Teste local de envio", eventDate: "Sem validade para entrada", venue: "Desenvolvimento", qrHash: "TESTE-SEM-VALIDADE" });
    return NextResponse.json({ message: "E-mail aceito pelo provedor para o endereço da sua conta.", providerId: result?.id ?? null, from: emailSender() });
  } catch (error) {
    if (error instanceof EmailSendError) return NextResponse.json({ error: "O provedor recusou o envio: " + error.message, from: emailSender() }, { status: 502 });
    return apiError(error);
  }
}

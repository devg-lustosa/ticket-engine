import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import EventsPage from "@/app/eventos/page";
import { prisma } from "@/lib/prisma";
import { GET as bordero } from "@/app/api/painel/eventos/[id]/bordero/route";
import { POST as checkin } from "@/app/api/checkin/route";
import { POST as refund } from "@/app/api/tickets/[ticketId]/refund/route";
import { POST as webhook } from "@/app/api/webhooks/asaas/route";
import { PATCH as editEvent, PUT as updateEvent, DELETE as removeEvent } from "@/app/api/painel/eventos/[id]/route";
import { DELETE as deleteCoupon } from "@/app/api/painel/eventos/[id]/cupons/[couponId]/route";
import { POST as courtesy } from "@/app/api/painel/eventos/[id]/cortesias/route";
import { PATCH as transfer } from "@/app/api/tickets/[ticketId]/participant/route";
import { GET as sync } from "@/app/api/portaria/sync/route";
import { GET as paymentStatus } from "@/app/api/payments/[paymentId]/route";
import { GET as diagnosticEnv } from "@/app/api/test-env/route";
import { GET as diagnosticEmail } from "@/app/api/test-email/route";
import { checkout, checkoutInput, type CheckoutInput } from "@/services/checkout.service";
import { confirmPayment } from "@/services/payment.service";
import { reconcileRefunds } from "@/services/refund.service";
import { generateTicketHash } from "@/lib/ticket/hash";
import { salesForEvents } from "@/services/sales.service";
import { getPublishedEvents } from "@/services/event.service";
import { POST as addTeamMember, DELETE as removeTeamMember } from "@/app/api/painel/equipe/route";
import { POST as createCoupon } from "@/app/api/painel/eventos/[id]/cupons/route";
import { POST as resendOwnTicket } from "@/app/api/tickets/[ticketId]/resend/route";
import { POST as resendEventTicket } from "@/app/api/painel/eventos/[id]/ingressos/[ticketId]/reenviar/route";
import { GET as emailCron } from "@/app/api/cron/emails/route";
import { MAX_ATTEMPTS, processDueEmails } from "@/services/email-delivery.service";
import AdminPage from "@/app/admin/page";
import { PATCH as changeOrganization } from "@/app/api/admin/organizacoes/[id]/route";
import { changeOrganizationStatus, organizationsOverview, parsePeriod } from "@/services/platform.service";
import { POST as requestOrganizer } from "@/app/api/organizacoes/pedidos/route";
import SellTicketsPage from "@/app/quero-vender/page";
import { GET as health, HEAD as healthHead } from "@/app/api/health/route";
import { PATCH as changeFee } from "@/app/api/admin/organizacoes/[id]/taxa/route";
import { GET as gateEvents } from "@/app/api/portaria/events/route";

const gateway = vi.hoisted(() => ({ refundCharge: vi.fn(), cancelCharge: vi.fn(), getCharge: vi.fn(), createOrFindCustomer: vi.fn(), createPixCharge: vi.fn(), createCreditCardCharge: vi.fn(), getPixQrCode: vi.fn() }));
const email = vi.hoisted(() => ({ sendTicketEmail: vi.fn(), sendOrganizationEmail: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "auth-current" } } }) },
}) }));
vi.mock("@/lib/asaas/client", () => gateway);
// Páginas com componentes de cliente renderizadas fora do App Router.
vi.mock("next/navigation", async original => ({ ...await original<typeof import("next/navigation")>(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/services/email.service", () => email);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: (...args: unknown[]) => unknown) => async (...args: unknown[]) => JSON.parse(JSON.stringify(await fn(...args))) }));

const now = new Date("2026-11-11T12:00:00.000Z");

async function fixture(quantity = 3, total = 150, role: "BUYER" | "ORGANIZER" | "STAFF" = "ORGANIZER") {
  const user = await prisma.user.create({ data: { authId: "auth-current", email: "current@example.test", name: "Operador", cpf: "52998224725", role } });
  const organization = await prisma.organization.create({ data: { name: "Casa de Teste", type: "HOUSE",
    ...(role === "BUYER" ? {} : { members: { create: { userId: user.id, role } } }) } });
  const event = await prisma.event.create({ data: { slug: "evento-teste", title: "Evento de Teste", venue: "Local", date: new Date("2026-12-11T12:00:00Z"), status: "PUBLISHED", organizerId: user.id, organizationId: organization.id } });
  const batch = await prisma.batch.create({ data: { eventId: event.id, name: "Pista", price: 50, totalQty: 100, soldQty: quantity } });
  const payment = await prisma.payment.create({ data: {
    amount: total, method: "PIX", status: "PAID", gatewayId: "pay_test", paidAt: now,
    tickets: { create: Array.from({ length: quantity }, (_, index) => ({
      batchId: batch.id, userId: user.id, participantName: "Participante", participantCpf: "52998224725",
      qrHash: "qr-fixture-" + index, status: "ACTIVE" as const, unitPrice: 50, paidAmount: total / quantity, createdAt: now,
    })) },
  }, include: { tickets: true } });
  return { user, organization, event, batch, payment, ticket: payment.tickets[0] };
}

/** Outra organização, com o próprio organizador, para provar o isolamento entre clientes. */
async function otherOrganization(index = 90) {
  const owner = await buyer(index);
  await prisma.user.update({ where: { id: owner.id }, data: { role: "ORGANIZER" } });
  const organization = await prisma.organization.create({ data: { name: "Atlética Vizinha", type: "ATHLETIC", members: { create: { userId: owner.id, role: "ORGANIZER" } } } });
  return { owner, organization };
}

beforeEach(async () => {
  if (new URL(process.env.DATABASE_URL!).pathname !== "/ticket_engine_test") throw new Error("Banco descartável obrigatório.");
  await prisma.$executeRaw`TRUNCATE TABLE rate_limits, refunds, tickets, payments, coupons, batches, events, organization_members, organizations, users CASCADE`;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("ENABLE_CREDIT_CARD", "true");
  gateway.refundCharge.mockReset().mockImplementation(async (id, value, description) => ({ id, status: "RECEIVED", refunds: [{ status: "DONE", value, description }] }));
  gateway.getCharge.mockReset().mockImplementation(async (id) => {
    const payment = await prisma.payment.findUniqueOrThrow({ where: { gatewayId: id } });
    return { id, status: "RECEIVED", value: Number(payment.amount), refunds: [] };
  });
  gateway.cancelCharge.mockReset().mockImplementation(async id => ({ id, deleted: true }));
  gateway.createOrFindCustomer.mockReset().mockResolvedValue({ id: "cus_test" });
  gateway.createPixCharge.mockReset().mockImplementation(async input => ({ id: "pay_" + input.externalReference.replace(/[^\w]/g, "_"), status: "PENDING", value: input.value, netValue: input.value }));
  gateway.createCreditCardCharge.mockReset().mockImplementation(async input => ({ id: "card_" + input.externalReference.replace(/[^\w]/g, "_"), status: "CONFIRMED", value: input.value, netValue: input.value }));
  gateway.getPixQrCode.mockReset().mockResolvedValue({ payload: "PIX_TEST", encodedImage: "TEST_IMAGE", expirationDate: "2026-11-12T12:00:00Z" });
  email.sendTicketEmail.mockReset().mockResolvedValue(undefined);
  email.sendOrganizationEmail.mockReset().mockResolvedValue({ id: "email_org" });
});

function key(index = 1) { return "00000000-0000-4000-8000-" + String(index).padStart(12, "0"); }
function cpf(index: number) {
  const digits = String(100000000 + index).split("").map(Number);
  const digit = (values: number[]) => { const result = values.reduce((sum, value, i) => sum + value * (values.length + 1 - i), 0) * 10 % 11; return result === 10 ? 0 : result; };
  digits.push(digit(digits)); digits.push(digit(digits)); return digits.join("");
}
async function buyer(index: number) {
  return prisma.user.create({ data: { authId: "buyer-" + index, email: `buyer-${index}@example.test`, name: "Comprador " + index, role: "BUYER", cpf: cpf(index) } });
}
function order(batchId: string, couponCode?: string): CheckoutInput {
  return { tickets: [{ batchId, participantName: "Participante", participantCpf: "52998224725" }], paymentMethod: "PIX", couponCode };
}
function refundRequest(ticketId: string) {
  return refund(new NextRequest("http://localhost/api/tickets/" + ticketId + "/refund", { method: "POST" }), { params: Promise.resolve({ ticketId }) });
}

describe("concorrência e reconciliação financeira", () => {
  it("deveEnviarUmUnicoEstornoEmVinteSolicitacoesDoMesmoIngresso", async () => {
    const data = await fixture(2, 80, "BUYER");
    const responses = await Promise.all(Array.from({ length: 20 }, () => refundRequest(data.ticket.id)));
    expect(responses.every(response => response.status === 200 || response.status === 202)).toBe(true);
    expect(gateway.refundCharge).toHaveBeenCalledTimes(1);
    expect(await prisma.refund.count()).toBe(1);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });

  it("deveLimitarEstornosDosDoisIngressosAoTotalPago", async () => {
    const data = await fixture(2, 80, "BUYER");
    await Promise.all(data.payment.tickets.map(ticket => refundRequest(ticket.id)));
    expect(gateway.refundCharge.mock.calls.map(call => call[1])).toEqual([40, 40]);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: data.payment.id } })).status).toBe("REFUNDED");
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(0);
  });

  it("deveManterEstornoIncertoSemRepetirChamadaAoGateway", async () => {
    const data = await fixture(1, 40, "STAFF");
    gateway.refundCharge.mockRejectedValueOnce(new Error("socket timeout"));
    const first = await refundRequest(data.ticket.id);
    const replay = await refundRequest(data.ticket.id);
    expect(first.status).toBe(202); expect(replay.status).toBe(202);
    expect(gateway.refundCharge).toHaveBeenCalledTimes(1);
    expect((await prisma.refund.findUniqueOrThrow({ where: { ticketId: data.ticket.id } })).status).toBe("UNKNOWN");
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).status).toBe("CANCELLED");
  });

  it("deveRestaurarIngressoQuandoGatewayRecusarEstorno", async () => {
    const data = await fixture(1, 40, "BUYER");
    gateway.refundCharge.mockRejectedValueOnce({ response: { status: 400 } });
    const response = await refundRequest(data.ticket.id);
    expect(response.status).toBe(400);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).status).toBe("ACTIVE");
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });

  it("deveConcluirEstornoPendenteSomenteQuandoGatewayInformarDone", async () => {
    const data = await fixture(1, 40, "BUYER");
    gateway.refundCharge.mockImplementationOnce(async (id, value, description) => ({ id, refunds: [{ status: "PENDING", value, description }] }));
    expect((await refundRequest(data.ticket.id)).status).toBe(202);
    const record = await prisma.refund.findUniqueOrThrow({ where: { ticketId: data.ticket.id } });
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
    await Promise.all(Array.from({ length: 10 }, () => reconcileRefunds(data.payment.id, [{ status: "DONE", value: 40, description: `ticket-refund:${record.id}` }])));
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(0);
  });

  it("deveBloquearEstornoSemSnapshotHistoricoEmVezDeUsarPrecoAtual", async () => {
    const data = await fixture(1, 40, "BUYER");
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { paidAmount: null } });
    expect((await refundRequest(data.ticket.id)).status).toBe(409);
    expect(gateway.refundCharge).not.toHaveBeenCalled();
  });

  it("deveRejeitarEstornoQueSomadoAOutroExternoUltrapassePagamento", async () => {
    const data = await fixture(2, 80, "BUYER");
    gateway.getCharge.mockResolvedValueOnce({ id: "pay_test", value: 80, refunds: [{ status: "DONE", value: 60, description: "externo" }] });
    expect((await refundRequest(data.ticket.id)).status).toBe(409);
    expect(gateway.refundCharge).not.toHaveBeenCalled();
  });
});

describe("estoque e pedidos sob disputa", () => {
  it("deveReservarUltimoIngressoParaApenasUmDeVinteCompradores", async () => {
    const data = await fixture(0, 0);
    await prisma.batch.update({ where: { id: data.batch.id }, data: { totalQty: 1 } });
    const buyers = await Promise.all(Array.from({ length: 20 }, (_, index) => buyer(index)));
    const results = await Promise.allSettled(buyers.map((actor, index) => checkout(actor, order(data.batch.id), key(index), null, now)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(gateway.createPixCharge).toHaveBeenCalledTimes(1);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });

  it("deveCriarUmaCobrancaParaVinteReenviosDaMesmaChave", async () => {
    const data = await fixture(0, 0);
    const responses = await Promise.all(Array.from({ length: 20 }, () => checkout(data.user, order(data.batch.id), key(), null, now)));
    expect(new Set(responses.map(response => response.paymentId)).size).toBe(1);
    expect(gateway.createPixCharge).toHaveBeenCalledTimes(1);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });

  it("deveRecusarReusoDaChaveComParticipanteDiferente", async () => {
    const data = await fixture(0, 0);
    await checkout(data.user, order(data.batch.id), key(), null, now);
    const changed = order(data.batch.id); changed.tickets[0].participantName = "Outro Participante";
    await expect(checkout(data.user, changed, key(), null, now)).rejects.toMatchObject({ status: 409, code: "IDEMPOTENCY_CONFLICT" });
    expect(gateway.createPixCharge).toHaveBeenCalledTimes(1);
  });

  it("deveReservarUltimoUsoDoCupomParaUmUnicoPedido", async () => {
    const data = await fixture(0, 0);
    const coupon = await prisma.coupon.create({ data: { eventId: data.event.id, code: "UNICO", discountType: "PERCENTAGE", discountValue: 20, maxUses: 1 } });
    const buyers = await Promise.all(Array.from({ length: 10 }, (_, index) => buyer(index)));
    const results = await Promise.allSettled(buyers.map((actor, index) => checkout(actor, order(data.batch.id, "UNICO"), key(index), null, now)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).reservedCount).toBe(1);
  });

  it("deveLiberarReservaQuandoGatewayRecusarCobranca", async () => {
    const data = await fixture(0, 0);
    gateway.createPixCharge.mockRejectedValueOnce({ response: { status: 400 } });
    await expect(checkout(data.user, order(data.batch.id), key(), null, now)).rejects.toMatchObject({ status: 400 });
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(0);
    expect(await prisma.ticket.count({ where: { status: "ACTIVE" } })).toBe(0);
  });

  it("devePreservarReservaSemRepetirCobrancaAposTimeout", async () => {
    const data = await fixture(0, 0);
    gateway.createPixCharge.mockRejectedValueOnce(new Error("timeout"));
    const result = await checkout(data.user, order(data.batch.id), key(), null, now);
    expect(result.pending).toBe(true);
    expect((await checkout(data.user, order(data.batch.id), key(), null, now)).paymentId).toBe(result.paymentId);
    expect(gateway.createPixCharge).toHaveBeenCalledTimes(1);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });

  it("deveConcluirCompraGratuitaSemCriarCobrancaDeValorZero", async () => {
    const data = await fixture(0, 0);
    await prisma.coupon.create({ data: { eventId: data.event.id, code: "GRATIS", discountType: "PERCENTAGE", discountValue: 100 } });
    const result = await checkout(data.user, order(data.batch.id, "GRATIS"), key(), null, now);
    expect(result).toMatchObject({ status: "PAID", paymentMethod: "FREE" });
    expect(gateway.createPixCharge).not.toHaveBeenCalled();
  });

  it("deveAtivarQrECupomUmaVezEmVinteWebhooksSimultaneos", async () => {
    const data = await fixture(1, 50);
    const coupon = await prisma.coupon.create({ data: { eventId: data.event.id, code: "PAGO", discountValue: 1, reservedCount: 1 } });
    await prisma.payment.update({ where: { id: data.payment.id }, data: { status: "PENDING", couponId: coupon.id, couponReserved: true } });
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { status: "PENDING" } });
    const responses = await Promise.all(Array.from({ length: 20 }, () => webhook(new NextRequest("http://localhost/api/webhooks/asaas", { method: "POST", headers: { "Content-Type": "application/json", "asaas-access-token": process.env.ASAAS_WEBHOOK_SECRET! }, body: JSON.stringify({ event: "PAYMENT_CONFIRMED", payment: { id: "pay_test", value: 50, netValue: 48 } }) }))));
    expect(responses.every(response => response.status === 200)).toBe(true);
    expect((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount).toBe(1);
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(1);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).qrHash).toBe(generateTicketHash(data.ticket.id, data.event.id, data.user.id));
  });
});

describe("autorização e limites de confiança", () => {
  it("deveOcultarDiagnosticoDeVariaveisEmProducao", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await diagnosticEnv()).status).toBe(404);
  });

  it("deveImpedirEnvioDeEmailPorGetPublico", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await diagnosticEmail(new NextRequest("http://localhost/api/test-email?to=outro@example.test"));
    expect(response.status).toBe(404);
    expect(email.sendTicketEmail).not.toHaveBeenCalled();
  });

  it("deveBaixarSomenteIngressosDoEventoSelecionado", async () => {
    const data = await fixture(1, 50, "STAFF");
    const other = await prisma.event.create({ data: { slug: "outro", title: "Outro", venue: "Local", date: data.event.date, organizerId: data.user.id, organizationId: data.organization.id, status: "PUBLISHED" } });
    const response = await sync(new NextRequest("http://localhost/api/portaria/sync?eventId=" + other.id));
    expect((await response.json()).tickets).toEqual([]);
  });

  it("deveRecusarOrganizadorNaPortariaDeOutroOrganizador", async () => {
    const data = await fixture(1, 50);
    const { organization } = await otherOrganization();
    await prisma.event.update({ where: { id: data.event.id }, data: { organizationId: organization.id } });
    expect((await sync(new NextRequest("http://localhost/api/portaria/sync?eventId=" + data.event.id))).status).toBe(404);
  });

  it.each([["PATCH", editEvent], ["PUT", updateEvent], ["DELETE", removeEvent]] as const)("deveImpedir%sDeEventoDeOutroOrganizador", async (method, handler) => {
    const data = await fixture(1, 50);
    const { organization } = await otherOrganization();
    // O criador continua sendo o usuário atual; o que vale é a organização dona do evento.
    await prisma.event.update({ where: { id: data.event.id }, data: { organizationId: organization.id } });
    const response = await handler(new NextRequest("http://localhost/api/painel/eventos/" + data.event.id, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "CANCELLED" }) }), { params: Promise.resolve({ id: data.event.id }) });
    expect(response.status).toBe(404);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: data.event.id } })).status).toBe("PUBLISHED");
  });

  it("deveImpedirExclusaoDeCupomQueNaoPertenceAoEventoDaUrl", async () => {
    const data = await fixture(1, 50);
    const other = await prisma.event.create({ data: { slug: "outro", title: "Outro", venue: "Local", date: data.event.date, organizerId: data.user.id, organizationId: data.organization.id } });
    const coupon = await prisma.coupon.create({ data: { eventId: other.id, code: "OUTRO", discountValue: 10 } });
    const response = await deleteCoupon(new NextRequest("http://localhost/api/painel/eventos/" + data.event.id + "/cupons/" + coupon.id), { params: Promise.resolve({ id: data.event.id, couponId: coupon.id }) });
    expect(response.status).toBe(404);
    expect(await prisma.coupon.count({ where: { id: coupon.id } })).toBe(1);
  });

  it("deveImpedirTransferenciaDeIngressoJaUsado", async () => {
    const data = await fixture(1, 50);
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { status: "USED" } });
    const response = await transfer(new NextRequest("http://localhost/api/tickets/" + data.ticket.id + "/participant", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ participantName: "Outro Nome", participantCpf: "52998224725", participantEmail: "outro@example.test" }) }), { params: Promise.resolve({ ticketId: data.ticket.id }) });
    expect(response.status).toBe(409);
  });

  it("deveImpedirCortesiaAcimaDaCapacidadeDoLote", async () => {
    const data = await fixture(0, 0);
    await prisma.batch.update({ where: { id: data.batch.id }, data: { totalQty: 1 } });
    const response = await courtesy(new NextRequest("http://localhost/api/painel/eventos/" + data.event.id + "/cortesias", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quantity: 5, name: "Convidado", email: "convidado@example.test", batchId: data.batch.id }) }), { params: Promise.resolve({ id: data.event.id }) });
    expect(response.status).toBe(409);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(0);
  });

  it("deveRecusarReembolsoEnviadoPorOutraOrigemSemMudarSaldo", async () => {
    const data = await fixture(1, 40, "BUYER");
    const response = await refund(new NextRequest("http://localhost/api/tickets/" + data.ticket.id + "/refund", { method: "POST", headers: { Origin: "https://outro.example" } }), { params: Promise.resolve({ ticketId: data.ticket.id }) });
    expect(response.status).toBe(403);
    expect(gateway.refundCharge).not.toHaveBeenCalled();
  });

  it("deveRecusarConsultaDePagamentoDeOutroComprador", async () => {
    const data = await fixture(1, 50);
    const other = await buyer(1);
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { userId: other.id } });
    expect((await paymentStatus(new NextRequest("http://localhost/api/payments/" + data.payment.id), { params: Promise.resolve({ paymentId: data.payment.id }) })).status).toBe(404);
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
afterAll(() => prisma.$disconnect());

describe("regressões dos tickets", () => {
  it("deveSomarPagamentoUmaVezMesmoComTresIngressos", async () => {
    const data = await fixture();
    const response = await bordero(new NextRequest("http://localhost/api/painel/eventos/" + data.event.id + "/bordero"), { params: Promise.resolve({ id: data.event.id }) });
    const body = await response.json();
    expect(body.summary.grossRevenue).toBe(150);
    expect(body.batches[0].revenue).toBe(150);
    expect(body.summary.totalPaidTickets).toBe(3);
  });

  it("deveEstornarSomenteAParcelaPagaComDesconto", async () => {
    const data = await fixture(2, 80, "BUYER");
    const response = await refund(new NextRequest("http://localhost/api/tickets/" + data.ticket.id + "/refund", { method: "POST" }), { params: Promise.resolve({ ticketId: data.ticket.id }) });
    expect(response.status).toBe(200);
    expect(gateway.refundCharge.mock.calls[0][1]).toBe(40);
  });

  it("deveRecusarIngressoDeOutroEventoSemConsumirEntrada", async () => {
    const data = await fixture(1, 50, "STAFF");
    const other = await prisma.event.create({ data: { slug: "outro", title: "Outro Evento", venue: "Local", date: data.event.date, status: "PUBLISHED", organizerId: data.user.id, organizationId: data.organization.id } });
    const response = await checkin(new NextRequest("http://localhost/api/checkin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ qrHash: data.ticket.qrHash, eventId: other.id }) }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("Ingresso inválido para este evento (Válido para: Evento de Teste)");
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).status).toBe("ACTIVE");
  });

  it("deveExigirEventoNoCheckin", async () => {
    const data = await fixture(1, 50, "STAFF");
    const response = await checkin(new NextRequest("http://localhost/api/checkin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ qrHash: data.ticket.qrHash }) }));
    expect(response.status).toBe(400);
  });

  it("devePermitirApenasUmaEntradaEmVinteLeiturasConcorrentes", async () => {
    const data = await fixture(1, 50, "STAFF");
    const responses = await Promise.all(Array.from({ length: 20 }, () => checkin(new NextRequest("http://localhost/api/checkin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ qrHash: data.ticket.qrHash, eventId: data.event.id }) }))));
    expect(responses.filter(response => response.status === 200)).toHaveLength(1);
    expect(responses.filter(response => response.status === 409)).toHaveLength(19);
  });
});

function pixWebhook(event: string, gatewayId: string) {
  return webhook(new NextRequest('http://localhost/api/webhooks/asaas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': process.env.ASAAS_WEBHOOK_SECRET! }, body: JSON.stringify({ event, payment: { id: gatewayId, value: 50 } }) }));
}

describe('cancelamento seguro de Pix', () => {
  it('deveCancelarCobrancaVencidaAntesDeDevolverEstoque', async () => {
    const data = await fixture(0, 0);
    const result = await checkout(data.user, order(data.batch.id), key(), null, now);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId } });
    gateway.getCharge.mockResolvedValue({ id: payment.gatewayId, value: 50, status: 'OVERDUE', deleted: false });
    expect((await pixWebhook('PAYMENT_OVERDUE', payment.gatewayId!)).status).toBe(200);
    expect(gateway.cancelCharge).toHaveBeenCalledWith(payment.gatewayId);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(0);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('FAILED');
  });
  it('deveLiberarReservaUmaVezEmCancelamentosRepetidos', async () => {
    const data = await fixture(0, 0);
    const result = await checkout(data.user, order(data.batch.id), key(), null, now);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId } });
    gateway.getCharge.mockResolvedValue({ id: payment.gatewayId, value: 50, status: 'PENDING', deleted: true });
    await Promise.all(Array.from({ length: 10 }, () => pixWebhook('PAYMENT_DELETED', payment.gatewayId!)));
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(0);
    expect(await prisma.ticket.count({ where: { paymentId: payment.id, status: 'CANCELLED' } })).toBe(1);
  });
  it('devePreservarEstoqueQuandoCancelamentoNoGatewayForIncerto', async () => {
    const data = await fixture(0, 0);
    const result = await checkout(data.user, order(data.batch.id), key(), null, now);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId } });
    gateway.getCharge.mockResolvedValue({ id: payment.gatewayId, value: 50, status: 'OVERDUE', deleted: false });
    gateway.cancelCharge.mockRejectedValueOnce(new Error('timeout'));
    expect((await pixWebhook('PAYMENT_OVERDUE', payment.gatewayId!)).status).toBe(503);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });
  it('deveConfirmarPixPagoAntesDeProcessarAvisoAntigoDeVencimento', async () => {
    const data = await fixture(0, 0);
    const result = await checkout(data.user, order(data.batch.id), key(), null, now);
    const payment = await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId } });
    gateway.getCharge.mockResolvedValue({ id: payment.gatewayId, value: 50, status: 'RECEIVED' });
    expect((await pixWebhook('PAYMENT_OVERDUE', payment.gatewayId!)).status).toBe(200);
    expect(gateway.cancelCharge).not.toHaveBeenCalled();
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe('PAID');
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });
});

describe('titular do cartão e confirmação imediata', () => {
  function cardOrder(batchId: string) {
    return { ...order(batchId), acceptedTerms: true, paymentMethod: 'CREDIT_CARD', creditCardInfo: { holderName: 'Titular Teste', holderCpf: '52998224725', number: '4111111111111111', expiryMonth: '12', expiryYear: '2028', ccv: '123', installmentCount: 1, postalCode: '01310100', address: 'Avenida Paulista', addressNumber: '100', phone: '11987654321' } };
  }
  it('deveEnviarEnderecoRealDoTitularEAtivarQrNoCartaoConfirmado', async () => {
    const data = await fixture(0, 0);
    const result = await checkout(data.user, checkoutInput(cardOrder(data.batch.id)), key(), null, now);
    expect(result.status).toBe('PAID');
    expect(gateway.createCreditCardCharge.mock.calls[0][0].creditCardHolderInfo).toMatchObject({ postalCode: '01310100', address: 'Avenida Paulista', addressNumber: '100', phone: '11987654321' });
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(1);
    expect(await prisma.ticket.count({ where: { paymentId: result.paymentId, status: 'ACTIVE' } })).toBe(1);
  });
  it('deveRecusarCartaoSemLogradouroEmVezDeEnviarEnderecoFicticio', async () => {
    const data = await fixture(0, 0);
    const input = cardOrder(data.batch.id); input.creditCardInfo.address = '';
    expect(() => checkoutInput(input)).toThrow();
    expect(gateway.createCreditCardCharge).not.toHaveBeenCalled();
  });
  it('deveRecusarParcelamentoAntesDeReservarEstoque', async () => {
    const data = await fixture(0, 0);
    const input = cardOrder(data.batch.id); input.creditCardInfo.installmentCount = 2;
    expect(() => checkoutInput(input)).toThrow();
    expect(gateway.createCreditCardCharge).not.toHaveBeenCalled();
  });
  it('deveManterCartaoEmAnaliseNoMesmoPedidoAteConfirmacao', async () => {
    const data = await fixture(0, 0);
    gateway.createCreditCardCharge.mockImplementationOnce(async input => ({ id: 'card_risk_analysis', status: 'AWAITING_RISK_ANALYSIS', value: input.value, netValue: input.value }));
    const input = checkoutInput(cardOrder(data.batch.id));
    const result = await checkout(data.user, input, key(), null, now);
    expect(result.pending).toBe(true);
    expect((await checkout(data.user, input, key(), null, now)).paymentId).toBe(result.paymentId);
    expect(gateway.createCreditCardCharge).toHaveBeenCalledTimes(1);
    const response = await paymentStatus(new NextRequest('http://localhost/api/payments/' + result.paymentId), { params: Promise.resolve({ paymentId: result.paymentId }) });
    expect((await response.json()).pending).toBe(true);
    expect(await prisma.ticket.count({ where: { paymentId: result.paymentId, status: 'ACTIVE' } })).toBe(0);
  });

  it('deveRecusarCartaoQuandoACasaOferecerSomentePix', async () => {
    const data = await fixture(0, 0);
    vi.stubEnv('ENABLE_CREDIT_CARD', 'false');
    expect(() => checkoutInput(cardOrder(data.batch.id))).toThrow();
    expect(gateway.createCreditCardCharge).not.toHaveBeenCalled();
  });
});

it('deveReativarIngressoQuandoEstornoPendenteForCanceladoNoGateway', async () => {
  const data = await fixture(1, 40, 'BUYER');
  gateway.refundCharge.mockImplementationOnce(async (id, value, description) => ({ id, refunds: [{ status: 'PENDING', value, description }] }));
  await refundRequest(data.ticket.id);
  const record = await prisma.refund.findUniqueOrThrow({ where: { ticketId: data.ticket.id } });
  await reconcileRefunds(data.payment.id, [{ status: 'CANCELLED', value: 40, description: 'ticket-refund:' + record.id }]);
  expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).status).toBe('ACTIVE');
  expect((await prisma.refund.findUniqueOrThrow({ where: { id: record.id } })).status).toBe('FAILED');
  expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
});

it('deveRenderizarCatalogoComPrecoDisponivelAposSerializacaoDoCache', async () => {
  const data = await fixture(0, 0);
  await prisma.batch.update({ where: { id: data.batch.id }, data: { startAt: new Date('2026-11-11T11:00:00Z'), endAt: new Date('2026-11-12T12:00:00Z') } });
  const html = renderToStaticMarkup(await EventsPage());
  expect(html).toContain('Evento de Teste');
  expect(html).toContain('A partir de');
  expect(html).toContain('50,00');
});

it('deveListarSomenteEventosPublicadosFuturosNoCatalogo', async () => {
  const data = await fixture(0, 0);
  await prisma.event.createMany({ data: [
    { slug: 'passado', title: 'Evento passado', venue: 'Local', date: new Date('2026-11-10T12:00:00Z'), status: 'PUBLISHED', organizerId: data.user.id, organizationId: data.organization.id },
    { slug: 'rascunho', title: 'Rascunho futuro', venue: 'Local', date: new Date('2026-12-12T12:00:00Z'), status: 'DRAFT', organizerId: data.user.id, organizationId: data.organization.id },
    { slug: 'cancelado', title: 'Evento cancelado', venue: 'Local', date: new Date('2026-12-12T12:00:00Z'), status: 'CANCELLED', organizerId: data.user.id, organizationId: data.organization.id },
  ] });

  expect((await getPublishedEvents()).map(event => event.id)).toEqual([data.event.id]);
});

describe('fronteira da gestão de equipe', () => {
  it.each([
    { method: 'POST', handler: addTeamMember, initial: 'BUYER', expected: 'STAFF' },
    { method: 'DELETE', handler: removeTeamMember, initial: 'STAFF', expected: 'BUYER' },
  ] as const)('devePermitirGestaoDeEquipeComOrigemValida_$method', async ({ method, handler, initial, expected }) => {
    const { organization } = await fixture(0, 0);
    const target = await buyer(1);
    await prisma.user.update({ where: { id: target.id }, data: { role: initial } });
    if (initial === 'STAFF') await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: target.id, role: 'STAFF' } });
    const request = new NextRequest('http://localhost/api/painel/equipe?userId=' + target.id, {
      method, headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: target.email, role: 'STAFF' }),
    });

    expect((await handler(request)).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe(expected);
    expect(await prisma.organizationMember.count({ where: { organizationId: organization.id, userId: target.id } })).toBe(method === 'POST' ? 1 : 0);
  });

  it.each([
    { method: 'POST', handler: addTeamMember },
    { method: 'DELETE', handler: removeTeamMember },
  ] as const)('deveRecusarOrigemExternaSemAlterarEquipe_$method', async ({ method, handler }) => {
    const { organization } = await fixture(0, 0);
    const target = await buyer(1);
    await prisma.user.update({ where: { id: target.id }, data: { role: 'STAFF' } });
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: target.id, role: 'STAFF' } });
    const request = new NextRequest('http://app.example.test/api/painel/equipe?userId=' + target.id, {
      method, headers: { Origin: 'http://outro.example.test', 'Sec-Fetch-Site': 'same-site', 'Content-Type': 'text/plain' },
      body: JSON.stringify({ email: target.email, role: 'ORGANIZER' }),
    });

    expect((await handler(request)).status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('STAFF');
  });

  it('deveRecusarRebaixamentoDoProprioCargo', async () => {
    const { user } = await fixture(0, 0);
    const request = new NextRequest('http://localhost/api/painel/equipe', {
      method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: user.email, role: 'STAFF' }),
    });

    expect((await addTeamMember(request)).status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('ORGANIZER');
  });

  it('deveRevalidarCargoRevogadoAntesDeAlterarOutroUsuario', async () => {
    const { user, organization } = await fixture(0, 0);
    const target = await buyer(1);
    await prisma.organizationMember.delete({ where: { organizationId_userId: { organizationId: organization.id, userId: user.id } } });
    const { setTeamRole } = await import('@/services/team.service');

    await expect(setTeamRole(user.id, organization.id, target.id, 'STAFF')).rejects.toMatchObject({ status: 403 });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('BUYER');
    expect(await prisma.organizationMember.count({ where: { userId: target.id } })).toBe(0);
  });

  it('deveManterOrganizadorQuandoDuasRemocoesDisputamOsMesmosUsuarios', async () => {
    const { user, organization } = await fixture(0, 0);
    const other = await buyer(1);
    await prisma.user.update({ where: { id: other.id }, data: { role: 'ORGANIZER' } });
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: other.id, role: 'ORGANIZER' } });
    const { removeTeamMember: remove } = await import('@/services/team.service');

    await Promise.allSettled([
      remove(user.id, organization.id, other.id),
      remove(other.id, organization.id, user.id),
    ]);

    expect(await prisma.organizationMember.count({ where: { organizationId: organization.id, role: 'ORGANIZER' } })).toBe(1);
    expect(await prisma.user.count({ where: { role: 'ORGANIZER' } })).toBe(1);
  });
});

describe('isolamento entre organizações', () => {
  function teamRequest(method: 'POST' | 'DELETE', query: string, body?: object) {
    return new NextRequest('http://localhost/api/painel/equipe' + query, {
      method, headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
  }

  it('deveRecusarAlteracaoDeEquipeDeOutraOrganizacao', async () => {
    await fixture(0, 0);
    const { owner, organization } = await otherOrganization();
    const staff = await buyer(2);
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: staff.id, role: 'STAFF' } });

    expect((await addTeamMember(teamRequest('POST', '', { email: staff.email, role: 'ORGANIZER', organizationId: organization.id }))).status).toBe(403);
    expect((await removeTeamMember(teamRequest('DELETE', `?userId=${staff.id}&organizationId=${organization.id}`))).status).toBe(403);
    expect((await removeTeamMember(teamRequest('DELETE', `?userId=${owner.id}`))).status).toBe(404);
    expect(await prisma.organizationMember.findMany({ where: { organizationId: organization.id }, orderBy: { role: 'asc' }, select: { userId: true, role: true } }))
      .toEqual([{ userId: owner.id, role: 'ORGANIZER' }, { userId: staff.id, role: 'STAFF' }]);
  });

  it('deveAdicionarNaPropriaOrganizacaoSemMudarCargoNaOutra', async () => {
    const { organization } = await fixture(0, 0);
    const { owner, organization: other } = await otherOrganization();

    expect((await addTeamMember(teamRequest('POST', '', { email: owner.email, role: 'STAFF' }))).status).toBe(200);
    expect(await prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } } })).toMatchObject({ role: 'STAFF' });
    expect(await prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: other.id, userId: owner.id } } })).toMatchObject({ role: 'ORGANIZER' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).role).toBe('ORGANIZER');
  });

  it('deveEsconderEventosDeOutraOrganizacaoNoPainel', async () => {
    const data = await fixture(1, 50);
    const { organization } = await otherOrganization();
    await prisma.event.update({ where: { id: data.event.id }, data: { organizationId: organization.id } });
    const params = { params: Promise.resolve({ id: data.event.id }) };
    const post = (path: string, body: object) => new NextRequest('http://localhost/api/painel/eventos/' + data.event.id + path, {
      method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });

    expect((await bordero(new NextRequest('http://localhost/api/painel/eventos/' + data.event.id + '/bordero'), params)).status).toBe(404);
    expect((await courtesy(post('/cortesias', { batchId: data.batch.id, quantity: 1, name: 'Convidado', email: 'convidado@example.test' }), params)).status).toBe(404);
    expect((await createCoupon(post('/cupons', { code: 'INVASOR', discountType: 'PERCENTAGE', discountValue: 50 }), params)).status).toBe(404);
    expect(await prisma.coupon.count()).toBe(0);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);
  });

  it('devePermitirPorteiroSomenteNosEventosDaPropriaOrganizacao', async () => {
    const data = await fixture(1, 50, 'STAFF');
    const { owner, organization } = await otherOrganization();
    const foreign = await prisma.event.create({ data: { slug: 'vizinha', title: 'Festa da Vizinha', venue: 'Local', date: data.event.date, status: 'PUBLISHED', organizerId: owner.id, organizationId: organization.id } });
    const foreignBatch = await prisma.batch.create({ data: { eventId: foreign.id, name: 'Pista', price: 50, totalQty: 10, soldQty: 1 } });
    const foreignTicket = await prisma.ticket.create({ data: { batchId: foreignBatch.id, userId: owner.id, participantName: 'Visitante', participantCpf: '52998224725', qrHash: 'qr-vizinha', status: 'ACTIVE' } });
    const scan = (qrHash: string, eventId: string) => checkin(new NextRequest('http://localhost/api/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qrHash, eventId }) }));

    const listed = await (await gateEvents()).json();
    expect(listed.events.map((event: { id: string }) => event.id)).toEqual([data.event.id]);
    expect((await scan(foreignTicket.qrHash, foreign.id)).status).toBe(404);
    expect((await scan(foreignTicket.qrHash, data.event.id)).status).toBe(404);
    expect((await sync(new NextRequest('http://localhost/api/portaria/sync?eventId=' + foreign.id))).status).toBe(404);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: foreignTicket.id } })).status).toBe('ACTIVE');
    expect((await scan(data.ticket.qrHash, data.event.id)).status).toBe(200);
  });
});

describe('fila de e-mails do ingresso', () => {
  const temporary = Object.assign(new Error('rate_limit_exceeded (429)'), { retryable: true });
  const permanent = Object.assign(new Error('validation_error (422)'), { retryable: false });

  async function pendingPurchase() {
    const data = await fixture(1, 50);
    await prisma.payment.update({ where: { id: data.payment.id }, data: { status: 'PENDING', paidAt: null } });
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { status: 'PENDING' } });
    return data;
  }
  function confirmWebhook() {
    return webhook(new NextRequest('http://localhost/api/webhooks/asaas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': process.env.ASAAS_WEBHOOK_SECRET! }, body: JSON.stringify({ event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_test', value: 50 } }) }));
  }
  function post(url: string) {
    return new NextRequest(url, { method: 'POST', headers: { Origin: 'http://localhost' } });
  }

  it('deveRegistrarEnvioJuntoComAtivacaoEMarcarComoEnviado', async () => {
    const data = await pendingPurchase();
    expect((await confirmWebhook()).status).toBe(200);
    const deliveries = await prisma.emailDelivery.findMany();
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({ ticketId: data.ticket.id, to: 'current@example.test', reason: 'PURCHASE', status: 'SENT', attempts: 1 });
    expect(email.sendTicketEmail.mock.calls[0][2]).toEqual({ idempotencyKey: 'ticket-email-' + deliveries[0].id });
  });

  it('deveAgendarNovaTentativaQuandoEnvioFalhaSemDesfazerOIngresso', async () => {
    const data = await pendingPurchase();
    email.sendTicketEmail.mockRejectedValueOnce(temporary);
    expect((await confirmWebhook()).status).toBe(200);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).status).toBe('ACTIVE');
    const failed = await prisma.emailDelivery.findFirstOrThrow();
    expect(failed).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'rate_limit_exceeded (429)', lockedUntil: null });
    expect(failed.nextAttemptAt.getTime()).toBe(now.getTime() + 60_000);

    expect(await processDueEmails()).toMatchObject({ SENT: 0 });
    vi.setSystemTime(new Date(now.getTime() + 61_000));
    expect(await processDueEmails()).toMatchObject({ SENT: 1 });
    expect(await prisma.emailDelivery.findFirstOrThrow()).toMatchObject({ status: 'SENT', attempts: 2 });
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(2);
  });

  it('deveDesistirDepoisDaUltimaTentativa', async () => {
    await pendingPurchase();
    email.sendTicketEmail.mockRejectedValue(temporary);
    await confirmWebhook();
    for (let hour = 1; hour <= 12; hour++) {
      vi.setSystemTime(new Date(now.getTime() + hour * 60 * 60_000));
      await processDueEmails();
    }
    expect(await prisma.emailDelivery.findFirstOrThrow()).toMatchObject({ status: 'FAILED', attempts: MAX_ATTEMPTS });
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it('deveFalharSemRepetirQuandoOProvedorRecusaOEndereco', async () => {
    await pendingPurchase();
    email.sendTicketEmail.mockRejectedValue(permanent);
    await confirmWebhook();
    vi.setSystemTime(new Date(now.getTime() + 24 * 60 * 60_000));
    await processDueEmails();
    expect(await prisma.emailDelivery.findFirstOrThrow()).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(1);
  });

  it('deveDescartarEnvioAntigoQuandoOQrForTrocadoNaTransferencia', async () => {
    const data = await pendingPurchase();
    email.sendTicketEmail.mockRejectedValueOnce(temporary);
    await confirmWebhook();
    const response = await transfer(new NextRequest('http://localhost/api/tickets/' + data.ticket.id + '/participant', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ participantName: 'Novo Titular', participantCpf: '52998224725', participantEmail: 'novo@example.test' }) }), { params: Promise.resolve({ ticketId: data.ticket.id }) });
    expect(response.status).toBe(200);
    vi.setSystemTime(new Date(now.getTime() + 61_000));
    await processDueEmails();
    const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } });
    expect(await prisma.emailDelivery.findMany({ orderBy: { reason: 'asc' }, select: { reason: true, status: true, to: true } })).toEqual([
      { reason: 'PURCHASE', status: 'SKIPPED', to: 'current@example.test' },
      { reason: 'TRANSFER', status: 'SENT', to: 'novo@example.test' },
    ]);
    // O QR novo só foi para o novo titular.
    const newQrRecipients = email.sendTicketEmail.mock.calls.filter(call => call[1].qrHash === ticket.qrHash).map(call => call[0]);
    expect(newQrRecipients).toEqual(['novo@example.test']);
  });

  it('deveEnviarCadaPedidoUmaVezComAgendadoresSimultaneos', async () => {
    const data = await fixture(3, 150);
    await prisma.emailDelivery.createMany({ data: data.payment.tickets.map(ticket => ({ ticketId: ticket.id, to: 'current@example.test', qrHash: ticket.qrHash, reason: 'PURCHASE' as const, nextAttemptAt: now })) });
    await Promise.all(Array.from({ length: 5 }, () => processDueEmails()));
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(3);
    expect(await prisma.emailDelivery.count({ where: { status: 'SENT', attempts: 1 } })).toBe(3);
  });

  it('devePermitirReenvioPeloCompradorComLimitePorHora', async () => {
    const data = await fixture(1, 50, 'BUYER');
    const call = () => resendOwnTicket(post('http://localhost/api/tickets/' + data.ticket.id + '/resend'), { params: Promise.resolve({ ticketId: data.ticket.id }) });
    for (let i = 0; i < 3; i++) {
      const response = await call();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: 'SENT', to: 'cu***@example.test' });
    }
    expect((await call()).status).toBe(429);
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(3);
    expect(email.sendTicketEmail.mock.calls[0][0]).toBe('current@example.test');
  });

  it('deveRecusarReenvioDeIngressoAlheioOuCancelado', async () => {
    const data = await fixture(1, 50, 'BUYER');
    const other = await buyer(1);
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { userId: other.id } });
    expect((await resendOwnTicket(post('http://localhost/api/tickets/' + data.ticket.id + '/resend'), { params: Promise.resolve({ ticketId: data.ticket.id }) })).status).toBe(404);
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { userId: data.user.id, status: 'CANCELLED' } });
    expect((await resendOwnTicket(post('http://localhost/api/tickets/' + data.ticket.id + '/resend'), { params: Promise.resolve({ ticketId: data.ticket.id }) })).status).toBe(409);
    expect(email.sendTicketEmail).not.toHaveBeenCalled();
  });

  it('deveReenviarCortesiaParaOConvidadoESomenteNaPropriaOrganizacao', async () => {
    const data = await fixture(0, 0);
    const response = await courtesy(new NextRequest('http://localhost/api/painel/eventos/' + data.event.id + '/cortesias', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity: 1, name: 'Convidado', email: 'convidado@example.test', batchId: data.batch.id }) }), { params: Promise.resolve({ id: data.event.id }) });
    expect(response.status).toBe(200);
    const ticket = await prisma.ticket.findFirstOrThrow({ where: { batchId: data.batch.id } });
    const resend = () => resendEventTicket(post('http://localhost/api/painel/eventos/' + data.event.id + '/ingressos/' + ticket.id + '/reenviar'), { params: Promise.resolve({ id: data.event.id, ticketId: ticket.id }) });
    expect((await resend()).status).toBe(200);
    expect(email.sendTicketEmail.mock.calls.map(call => call[0])).toEqual(['convidado@example.test', 'convidado@example.test']);

    const { organization } = await otherOrganization();
    await prisma.event.update({ where: { id: data.event.id }, data: { organizationId: organization.id } });
    expect((await resend()).status).toBe(404);
    expect(email.sendTicketEmail).toHaveBeenCalledTimes(2);
  });

  it('deveExigirSegredoNoAgendadorDeEmails', async () => {
    const data = await fixture(1, 50);
    await prisma.emailDelivery.create({ data: { ticketId: data.ticket.id, to: 'current@example.test', qrHash: data.ticket.qrHash, reason: 'PURCHASE', nextAttemptAt: now } });
    const cron = (authorization?: string) => emailCron(new NextRequest('http://localhost/api/cron/emails', { headers: authorization ? { authorization } : {} }));
    expect((await cron('Bearer qualquer-coisa-longa')).status).toBe(404);
    vi.stubEnv('CRON_SECRET', 'segredo-do-agendador-local');
    expect((await cron()).status).toBe(404);
    expect((await cron('Bearer outro-segredo-qualquer')).status).toBe(404);
    expect(email.sendTicketEmail).not.toHaveBeenCalled();
    const response = await cron('Bearer segredo-do-agendador-local');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ SENT: 1 });
  });
});

describe('administração da plataforma', () => {
  function setStatus(organizationId: string, body: Record<string, unknown>) {
    return changeOrganization(new NextRequest('http://localhost/api/admin/organizacoes/' + organizationId, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: organizationId }) });
  }
  async function asAdmin(userId: string) { await prisma.user.update({ where: { id: userId }, data: { platformAdmin: true } }); }
  const adminPage = () => AdminPage({ searchParams: Promise.resolve({}) });

  it('deveEsconderAAreaDeQuemNaoEAdministrador', async () => {
    const data = await fixture(1, 50, 'ORGANIZER');
    await expect(adminPage()).rejects.toMatchObject({ digest: expect.stringContaining('404') });
    const response = await setStatus(data.organization.id, { status: 'SUSPENDED', reason: 'Tentativa sem permissão' });
    expect(response.status).toBe(404);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: data.organization.id } })).status).toBe('ACTIVE');
    expect(await prisma.organizationStatusChange.count()).toBe(0);

    await asAdmin(data.user.id);
    await expect(adminPage()).resolves.toBeTruthy();
  });

  it('deveSuspenderBloqueandoNovasVendasSemInvalidarIngressosVendidos', async () => {
    const data = await fixture(1, 50, 'ORGANIZER');
    await asAdmin(data.user.id);
    const suspended = await setStatus(data.organization.id, { status: 'SUSPENDED', reason: 'Contrato em revisão' });
    expect(suspended.status).toBe(200);
    expect(await prisma.organizationStatusChange.findFirstOrThrow()).toMatchObject({ organizationId: data.organization.id, fromStatus: 'ACTIVE', toStatus: 'SUSPENDED', reason: 'Contrato em revisão', changedById: data.user.id });

    // Nada novo é vendido, emitido ou publicado.
    await expect(checkout(data.user, order(data.batch.id), key(), null, now)).rejects.toMatchObject({ status: 409, code: 'ORGANIZATION_INACTIVE' });
    const courtesyResponse = await courtesy(new NextRequest('http://localhost/api/painel/eventos/' + data.event.id + '/cortesias', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity: 1, name: 'Convidado', email: 'convidado@example.test', batchId: data.batch.id }) }), { params: Promise.resolve({ id: data.event.id }) });
    expect(courtesyResponse.status).toBe(409);
    await prisma.event.update({ where: { id: data.event.id }, data: { status: 'DRAFT' } });
    const publish = await editEvent(new NextRequest('http://localhost/api/painel/eventos/' + data.event.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'PUBLISHED' }) }), { params: Promise.resolve({ id: data.event.id }) });
    expect(publish.status).toBe(409);
    await prisma.event.update({ where: { id: data.event.id }, data: { status: 'PUBLISHED' } });
    expect((await getPublishedEvents()).map(event => event.id)).not.toContain(data.event.id);
    expect(await prisma.ticket.count()).toBe(1);
    expect((await prisma.batch.findUniqueOrThrow({ where: { id: data.batch.id } })).soldQty).toBe(1);

    // O ingresso já vendido continua entrando.
    const entry = await checkin(new NextRequest('http://localhost/api/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qrHash: data.ticket.qrHash, eventId: data.event.id }) }));
    expect(entry.status).toBe(200);

    expect((await setStatus(data.organization.id, { status: 'ACTIVE' })).status).toBe(200);
    expect((await checkout(data.user, order(data.batch.id), key(2), null, now)).paymentId).toBeTruthy();
    expect((await getPublishedEvents()).map(event => event.id)).toContain(data.event.id);
  });

  it('deveConfirmarPagamentoFeitoAntesDaSuspensao', async () => {
    const data = await fixture(1, 50, 'ORGANIZER');
    await prisma.payment.update({ where: { id: data.payment.id }, data: { status: 'PENDING', paidAt: null } });
    await prisma.ticket.update({ where: { id: data.ticket.id }, data: { status: 'PENDING' } });
    await asAdmin(data.user.id);
    expect((await setStatus(data.organization.id, { status: 'SUSPENDED', reason: 'Contrato em revisão' })).status).toBe(200);
    const response = await webhook(new NextRequest('http://localhost/api/webhooks/asaas', { method: 'POST', headers: { 'Content-Type': 'application/json', 'asaas-access-token': process.env.ASAAS_WEBHOOK_SECRET! }, body: JSON.stringify({ event: 'PAYMENT_CONFIRMED', payment: { id: 'pay_test', value: 50 } }) }));
    expect(response.status).toBe(200);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: data.ticket.id } })).status).toBe('ACTIVE');
  });

  it('deveExigirMotivoEAceitarSoMudancasValidas', async () => {
    const data = await fixture(0, 0, 'ORGANIZER');
    await asAdmin(data.user.id);
    expect((await setStatus(data.organization.id, { status: 'SUSPENDED' })).status).toBe(400);
    expect((await setStatus(data.organization.id, { status: 'SUSPENDED', reason: '  ' })).status).toBe(400);
    expect((await setStatus(data.organization.id, { status: 'PENDING' })).status).toBe(400);
    expect((await setStatus(data.organization.id, { status: 'ACTIVE' })).status).toBe(409);
    // Recusar só se aplica a pedido em análise.
    expect((await setStatus(data.organization.id, { status: 'REJECTED', reason: 'Documento ilegível' })).status).toBe(409);
    expect((await setStatus('00000000-0000-4000-8000-000000000999', { status: 'ACTIVE' })).status).toBe(404);

    // Pedido em análise: aprovar libera as vendas.
    await prisma.organization.update({ where: { id: data.organization.id }, data: { status: 'PENDING' } });
    await expect(checkout(data.user, order(data.batch.id), key(), null, now)).rejects.toMatchObject({ code: 'ORGANIZATION_INACTIVE' });
    const approved = await setStatus(data.organization.id, { status: 'ACTIVE' });
    expect(await approved.json()).toMatchObject({ from: 'PENDING', to: 'ACTIVE' });
    expect(await prisma.organizationStatusChange.count()).toBe(1);
  });

  it('deveSomarVendasIngressosEComissaoPorOrganizacaoNoPeriodo', async () => {
    const data = await fixture(3, 150, 'ORGANIZER');
    const { organization } = await otherOrganization();
    const foreignEvent = await prisma.event.create({ data: { slug: 'evento-vizinho', title: 'Evento Vizinho', venue: 'Local', date: new Date('2026-12-20T12:00:00Z'), status: 'PUBLISHED', organizerId: data.user.id, organizationId: organization.id } });
    const foreignBatch = await prisma.batch.create({ data: { eventId: foreignEvent.id, name: 'Pista', price: 80, totalQty: 10, soldQty: 1 } });
    // Venda da outra organização fora do período (outubro).
    await prisma.payment.create({ data: { amount: 80, method: 'PIX', status: 'PAID', gatewayId: 'pay_old', paidAt: new Date('2026-10-15T12:00:00Z'),
      tickets: { create: [{ batchId: foreignBatch.id, userId: data.user.id, participantName: 'Antigo', participantCpf: '52998224725', qrHash: 'qr-old', status: 'ACTIVE', unitPrice: 80, paidAmount: 80 }] } } });

    const november = await organizationsOverview(parsePeriod('2026-11-01', '2026-11-30', now));
    const own = november.rows.find(row => row.id === data.organization.id)!;
    expect(own.sales).toMatchObject({ grossRevenue: 150, totalTicketsValid: 3, platformFee: 15 });
    expect(november.rows.find(row => row.id === organization.id)!.sales).toMatchObject({ grossRevenue: 0, totalTicketsValid: 0 });
    expect(november.total).toEqual({ grossRevenue: 150, netSales: 150, tickets: 3, platformFee: 15 });

    const october = await organizationsOverview(parsePeriod('2026-10-01', '2026-10-31', now));
    expect(october.rows.find(row => row.id === organization.id)!.sales).toMatchObject({ grossRevenue: 80, totalTicketsValid: 1, platformFee: 8 });
    expect((await organizationsOverview(parsePeriod(undefined, undefined, now), 'SUSPENDED')).rows).toHaveLength(0);
  });

  it('deveUsarODiaDeBrasiliaNoPeriodo', () => {
    const period = parsePeriod('2026-11-01', '2026-11-30', now);
    expect(period.from.toISOString()).toBe('2026-11-01T03:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    // Sem datas: do dia 1º do mês corrente até hoje.
    expect(parsePeriod(undefined, undefined, now)).toMatchObject({ fromDay: '2026-11-01', toDay: '2026-11-11' });
    // Intervalo invertido volta ao padrão em vez de falhar.
    expect(parsePeriod('2026-11-30', '2026-11-01', now)).toMatchObject({ fromDay: '2026-11-01', toDay: '2026-11-11' });
  });
});

describe('cadastro de organizador pelo site', () => {
  const form = { name: 'Atlética Nova', type: 'ATHLETIC', document: '11.222.333/0001-81', city: 'Campinas', state: 'SP', contactName: 'Maria Souza', contactPhone: '(19) 99876-5432' };
  function sendRequest(body: Record<string, unknown>) {
    return requestOrganizer(new NextRequest('http://localhost/api/organizacoes/pedidos', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify(body) }));
  }
  function setStatus(organizationId: string, body: Record<string, unknown>) {
    return changeOrganization(new NextRequest('http://localhost/api/admin/organizacoes/' + organizationId, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: organizationId }) });
  }
  const currentUser = (platformAdmin = false) => prisma.user.create({ data: { authId: 'auth-current', email: 'solicitante@example.test', name: 'Solicitante', cpf: '52998224725', role: 'BUYER', platformAdmin } });
  async function requestFor(userId: string) {
    const { requestOrganization } = await import('@/services/organizer-request.service');
    return requestOrganization(await prisma.user.findUniqueOrThrow({ where: { id: userId } }), form);
  }

  it('deveRegistrarPedidoEmAnaliseSemDarAcessoAntesDaAprovacao', async () => {
    const user = await currentUser();
    expect((await sendRequest({ ...form, document: '111.111.111-11' })).status).toBe(400);
    const created = await sendRequest(form);
    expect(created.status).toBe(201);
    const { organization } = await created.json();
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: organization.id } })).toMatchObject({
      name: 'Atlética Nova', type: 'ATHLETIC', status: 'PENDING', document: '11222333000181', city: 'Campinas', state: 'SP',
      contactName: 'Maria Souza', contactPhone: '19998765432', requestedById: user.id,
    });
    // Ainda não é organizador: nenhum vínculo, mesmo papel.
    expect(await prisma.organizationMember.count({ where: { organizationId: organization.id } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('BUYER');

    // Um pedido em análise por vez, mesmo com envios simultâneos.
    const again = await sendRequest(form);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'REQUEST_PENDING' });
    expect(await prisma.organization.count({ where: { requestedById: user.id } })).toBe(1);

    const html = renderToStaticMarkup(await SellTicketsPage());
    expect(html).toContain('Atlética Nova');
    expect(html).toContain('Em análise');
    expect(html).toContain('já tem um pedido em análise');
  });

  it('deveAceitarSoUmPedidoQuandoChegamDoisAoMesmoTempo', async () => {
    const user = await currentUser();
    const results = await Promise.allSettled([requestFor(user.id), requestFor(user.id)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { status: 409, code: 'REQUEST_PENDING' } });
  });

  it('deveTornarOSolicitanteDonoAoAprovarEAvisarPorEmail', async () => {
    const user = await currentUser();
    const admin = await buyer(5);
    await prisma.user.update({ where: { id: admin.id }, data: { platformAdmin: true } });
    const organization = await requestFor(user.id);

    expect(await changeOrganizationStatus(admin.id, organization.id, 'ACTIVE', '', now)).toEqual({ from: 'PENDING', to: 'ACTIVE' });
    expect(await prisma.organizationMember.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: organization.id, userId: user.id } } })).toMatchObject({ role: 'ORGANIZER' });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).role).toBe('ORGANIZER');
    expect(await prisma.organizationStatusChange.findFirstOrThrow({ where: { organizationId: organization.id } })).toMatchObject({ fromStatus: 'PENDING', toStatus: 'ACTIVE', changedById: admin.id });

    const delivery = await prisma.emailDelivery.findFirstOrThrow({ where: { organizationId: organization.id } });
    expect(delivery).toMatchObject({ to: 'solicitante@example.test', reason: 'ORGANIZATION_APPROVED', status: 'SENT', ticketId: null, attempts: 1 });
    expect(email.sendOrganizationEmail).toHaveBeenCalledWith('solicitante@example.test',
      expect.objectContaining({ recipientName: 'Solicitante', organizationName: 'Atlética Nova', approved: true, actionUrl: expect.stringMatching(/\/painel$/) }),
      { idempotencyKey: 'organization-email-' + delivery.id });

    const html = renderToStaticMarkup(await SellTicketsPage());
    expect(html).toContain('Aprovado');
    expect(html).toContain('Abrir a Gestão');
  });

  it('deveRecusarComMotivoPorEmailEPermitirNovoPedido', async () => {
    await currentUser(true);
    const requester = await buyer(7);
    const organization = await requestFor(requester.id);

    expect((await setStatus(organization.id, { status: 'REJECTED' })).status).toBe(400);
    email.sendOrganizationEmail.mockRejectedValueOnce(Object.assign(new Error('rate_limit_exceeded (429)'), { retryable: true }));
    const rejected = await setStatus(organization.id, { status: 'REJECTED', reason: 'CNPJ não confere com o nome informado' });
    expect(rejected.status).toBe(200);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: organization.id } })).status).toBe('REJECTED');
    expect(await prisma.organizationMember.count({ where: { organizationId: organization.id } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: requester.id } })).role).toBe('BUYER');

    // O provedor falhou: o aviso continua na fila e sai na próxima tentativa.
    expect(await prisma.emailDelivery.findFirstOrThrow({ where: { organizationId: organization.id } })).toMatchObject({ status: 'PENDING', attempts: 1, reason: 'ORGANIZATION_REJECTED', to: requester.email });
    expect(await processDueEmails(10, new Date(now.getTime() + 2 * 60_000))).toMatchObject({ SENT: 1 });
    expect(email.sendOrganizationEmail).toHaveBeenLastCalledWith(requester.email,
      expect.objectContaining({ approved: false, reason: 'CNPJ não confere com o nome informado', actionUrl: expect.stringMatching(/\/quero-vender$/) }), expect.anything());

    // Recusado não volta; o solicitante manda outro pedido.
    expect((await setStatus(organization.id, { status: 'ACTIVE' })).status).toBe(409);
    expect((await requestFor(requester.id)).status).toBe('PENDING');
  });

  it('deveManterPedidoEmAnaliseForaDasVendas', async () => {
    const user = await currentUser();
    const organization = await requestFor(user.id);
    // Mesmo que alguém crie um evento nela por fora, a organização em análise não vende.
    const event = await prisma.event.create({ data: { slug: 'evento-pedido', title: 'Evento do Pedido', venue: 'Local', date: new Date('2026-12-20T12:00:00Z'), status: 'PUBLISHED', organizerId: user.id, organizationId: organization.id } });
    const batch = await prisma.batch.create({ data: { eventId: event.id, name: 'Pista', price: 30, totalQty: 10 } });
    await expect(checkout(user, order(batch.id), key(), null, now)).rejects.toMatchObject({ code: 'ORGANIZATION_INACTIVE' });
    expect((await getPublishedEvents()).map(item => item.id)).not.toContain(event.id);
  });
});

describe('produção', () => {
  it('deveResponderSaudeComBancoSemExporDetalhes', async () => {
    const response = await health();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok', database: 'ok' });
    const head = await healthHead();
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });
});

describe('taxa da plataforma por contrato', () => {
  function setFee(organizationId: string, body: Record<string, unknown>) {
    return changeFee(new NextRequest('http://localhost/api/admin/organizacoes/' + organizationId + '/taxa', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: organizationId }) });
  }
  async function contract(organizationId: string, platformFeeBps: number, platformFeeMinPerTicket: number | null = null) {
    await prisma.organization.update({ where: { id: organizationId }, data: { platformFeeBps, platformFeeMinPerTicket } });
  }

  it('deveGravarATaxaDoContratoNoPedidoERepassarOResto', async () => {
    const data = await fixture(0, 0, 'ORGANIZER');
    await prisma.user.update({ where: { id: data.user.id }, data: { asaasWalletId: 'wallet_casa' } });
    await contract(data.organization.id, 750);
    const first = await checkout(await buyer(1), order(data.batch.id), key(1), null, now);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: first.paymentId } })).toMatchObject({ platformFeeBps: 750, platformFeeMinPerTicket: null });
    expect(Number((await prisma.payment.findUniqueOrThrow({ where: { id: first.paymentId } })).platformFee)).toBe(3.75);
    expect(gateway.createPixCharge.mock.calls[0][0].split).toEqual([{ walletId: 'wallet_casa', percentualValue: 92.5 }]);

    // O mínimo por ingresso vale quando supera o percentual.
    await contract(data.organization.id, 500, 4);
    const second = await checkout(await buyer(2), order(data.batch.id), key(2), null, now);
    const secondPayment = await prisma.payment.findUniqueOrThrow({ where: { id: second.paymentId } });
    expect({ bps: secondPayment.platformFeeBps, min: Number(secondPayment.platformFeeMinPerTicket), fee: Number(secondPayment.platformFee) }).toEqual({ bps: 500, min: 4, fee: 4 });
    expect(gateway.createPixCharge.mock.calls[1][0].split).toEqual([{ walletId: 'wallet_casa', percentualValue: 92 }]);

    // Mudar o contrato não altera o pedido já feito.
    expect(Number((await prisma.payment.findUniqueOrThrow({ where: { id: first.paymentId } })).platformFee)).toBe(3.75);
  });

  it('deveCobrarNoMaximoOValorDoPedidoESemSplitQuandoNadaSobra', async () => {
    const data = await fixture(0, 0, 'ORGANIZER');
    await prisma.user.update({ where: { id: data.user.id }, data: { asaasWalletId: 'wallet_casa' } });
    await prisma.coupon.create({ data: { eventId: data.event.id, code: 'QUASE', discountType: 'FIXED', discountValue: 47 } });
    await contract(data.organization.id, 1000, 5);
    const result = await checkout(await buyer(3), order(data.batch.id, 'QUASE'), key(3), null, now);
    // Pedido de R$ 3,00 com mínimo de R$ 5,00: a taxa fica limitada ao valor pago.
    expect(Number((await prisma.payment.findUniqueOrThrow({ where: { id: result.paymentId } })).platformFee)).toBe(3);
    expect(gateway.createPixCharge.mock.calls[0][0].split).toBeUndefined();
  });

  it('deveCalcularComissaoPelaTaxaDeCadaPedidoDescontandoEstornos', async () => {
    const data = await fixture(2, 80, 'BUYER');
    await prisma.payment.update({ where: { id: data.payment.id }, data: { platformFeeBps: 750, platformFee: 6 } });
    // Pedido antigo, sem taxa gravada: continua lido como 10%.
    const legacy = await prisma.payment.create({ data: { amount: 50, method: 'PIX', status: 'PAID', gatewayId: 'pay_legacy', paidAt: now,
      tickets: { create: [{ batchId: data.batch.id, userId: data.user.id, participantName: 'Antigo', participantCpf: '52998224725', qrHash: 'qr-legacy', status: 'ACTIVE', unitPrice: 50, paidAmount: 50 }] } } });
    let summary = (await salesForEvents([data.event.id])).events.get(data.event.id)!;
    expect({ fee: summary.platformFee, pct: summary.platformFeePercentage }).toEqual({ fee: 11, pct: 8.46 });

    expect((await refundRequest(data.ticket.id)).status).toBe(200);
    summary = (await salesForEvents([data.event.id])).events.get(data.event.id)!;
    expect({ net: summary.netSales, fee: summary.platformFee, revenue: summary.netRevenue }).toEqual({ net: 90, fee: 8, revenue: 82 });

    await prisma.user.update({ where: { id: data.user.id }, data: { role: 'ORGANIZER' } });
    await prisma.organizationMember.create({ data: { organizationId: data.organization.id, userId: data.user.id, role: 'ORGANIZER' } });
    const body = await (await bordero(new NextRequest('http://localhost/api/painel/eventos/' + data.event.id + '/bordero'), { params: Promise.resolve({ id: data.event.id }) })).json();
    expect(body.summary.platformFee).toBe(8);
    expect(body.feeRates).toEqual([
      { bps: 1000, legacy: true, minPerTicket: null, orders: 1, amount: 50, fee: 5 },
      { bps: 750, legacy: false, minPerTicket: null, orders: 1, amount: 80, fee: 6 },
    ]);
    expect(legacy.id).toBeTruthy();
  });

  it('deveDeixarSoOAdministradorMudarATaxaComHistorico', async () => {
    const data = await fixture(0, 0, 'ORGANIZER');
    expect((await setFee(data.organization.id, { feePercent: 5 })).status).toBe(404);
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: data.organization.id } })).platformFeeBps).toBe(1000);

    await prisma.user.update({ where: { id: data.user.id }, data: { platformAdmin: true } });
    for (const invalid of [{ feePercent: -1 }, { feePercent: 51 }, { feePercent: '7,555' }, { feePercent: 'abc' }, { feePercent: 5, minPerTicket: '-2' }, { feePercent: 5, minPerTicket: 5000 }]) {
      expect((await setFee(data.organization.id, invalid)).status).toBe(400);
    }
    const saved = await setFee(data.organization.id, { feePercent: '7,5', minPerTicket: '2,50' });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ changed: true, bps: 750, minPerTicket: '2.50' });
    expect(await prisma.organizationFeeChange.findFirstOrThrow()).toMatchObject({ fromBps: 1000, toBps: 750, fromMinPerTicket: null, changedById: data.user.id });
    expect(await (await setFee(data.organization.id, { feePercent: 7.5, minPerTicket: 2.5 })).json()).toMatchObject({ changed: false });
    expect(await prisma.organizationFeeChange.count()).toBe(1);
    // Zero remove o mínimo.
    await setFee(data.organization.id, { feePercent: 7.5, minPerTicket: '0' });
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: data.organization.id } })).platformFeeMinPerTicket).toBeNull();
    expect((await setFee('00000000-0000-4000-8000-000000000999', { feePercent: 5 })).status).toBe(404);
  });
});

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as checkin } from "@/app/api/checkin/route";
import { GET as readContingency, POST as changeContingency } from "@/app/api/portaria/contingencia/route";
import { prisma } from "@/lib/prisma";

const session = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: session.id ? { id: session.id } : null } }) } }) }));

beforeEach(async () => {
  if (new URL(process.env.DATABASE_URL!).pathname !== "/ticket_engine_test") throw new Error("Banco descartável obrigatório.");
  await prisma.$executeRaw`TRUNCATE TABLE rate_limits, refunds, tickets, payments, coupons, batches, events, organization_members, organizations, users CASCADE`;
});

const person = (name: string, role: "ORGANIZER" | "STAFF" | "BUYER") => prisma.user.create({ data: { authId: "auth-" + name, email: name + "@example.test", name, role } });
async function house() {
  const owner = await person("dona", "ORGANIZER"), staff = await person("porteiro", "STAFF"), other = await person("vizinha", "ORGANIZER");
  const organization = await prisma.organization.create({ data: { name: "Casa", members: { create: [{ userId: owner.id, role: "ORGANIZER" }, { userId: staff.id, role: "STAFF" }] } } });
  await prisma.organization.create({ data: { name: "Vizinha", members: { create: { userId: other.id, role: "ORGANIZER" } } } });
  const event = await prisma.event.create({ data: { slug: "festa", title: "Festa", venue: "Local", date: new Date(Date.now() + 864e5), status: "PUBLISHED", organizerId: owner.id, organizationId: organization.id } });
  const batch = await prisma.batch.create({ data: { eventId: event.id, name: "Pista", price: 50, totalQty: 10 } });
  const ticket = await prisma.ticket.create({ data: { batchId: batch.id, userId: owner.id, participantName: "Maria", participantCpf: "52998224725", qrHash: "qr-da-maria", status: "ACTIVE" } });
  return { owner, staff, other, event, ticket };
}
const as = (name: string) => { session.id = "auth-" + name; };
const send = (url: string, body: object) => new Request("http://localhost" + url, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost" }, body: JSON.stringify(body) });
async function contingency(body: object) {
  const response = await changeContingency(send("/api/portaria/contingencia", body));
  return { status: response.status, data: await response.json() };
}
const acquire = (eventId: string, deviceId: string, extra: object = {}) => contingency({ action: "ACQUIRE", eventId, deviceId, deviceName: "Portão 1", ...extra });
async function state(eventId: string, deviceId: string) {
  const response = await readContingency(new Request(`http://localhost/api/portaria/contingencia?eventId=${eventId}&deviceId=${deviceId}`));
  return { status: response.status, data: await response.json() };
}
async function scan(eventId: string, extra: object = {}) {
  const response = await checkin(send("/api/checkin", { eventId, qrHash: "qr-da-maria", ...extra }));
  return { status: response.status, data: await response.json() };
}

describe("aparelho de contingência", () => {
  it("deveReservarParaUmUnicoAparelhoEmVintePedidosSimultaneos", async () => {
    const { event } = await house(); as("porteiro");
    const results = await Promise.all(Array.from({ length: 20 }, (_, index) => acquire(event.id, randomUUID(), { deviceName: "Portão " + index })));
    const winners = results.filter(item => item.status === 200), losers = results.filter(item => item.status === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(19);
    expect(losers[0].data).toMatchObject({ code: "CONTINGENCY_TAKEN", contingency: { holder: { deviceName: winners[0].data.holder.deviceName, mine: false } } });
    expect(await prisma.gateContingency.count()).toBe(1);
  });

  it("deveSepararOperadoresNoMesmoAparelhoELiberarSomentePeloDono", async () => {
    const { event } = await house(), device = randomUUID(), second = randomUUID();
    as("porteiro");
    expect((await acquire(event.id, device)).status).toBe(200);
    // Repetir a ativação só atualiza o nome: a reserva é a mesma.
    const lease = (await state(event.id, device)).data.holder.leaseId;
    expect((await acquire(event.id, device, { deviceName: "Portão 2" })).data.holder).toMatchObject({ leaseId: lease, deviceName: "Portão 2", operatorName: "porteiro", mine: true });
    // A fila offline é separada por operador: outra pessoa no mesmo aparelho não herda a vaga.
    as("dona");
    expect((await state(event.id, device)).data).toMatchObject({ holder: { mine: false }, canReplace: true });
    expect((await contingency({ action: "RELEASE", eventId: event.id, deviceId: device })).data.holder).not.toBeNull();
    as("porteiro");
    expect((await contingency({ action: "RELEASE", eventId: event.id, deviceId: second })).data.holder).not.toBeNull();
    expect((await contingency({ action: "RELEASE", eventId: event.id, deviceId: device })).data.holder).toBeNull();
    expect((await acquire(event.id, second)).status).toBe(200);
  });

  it("devePermitirSubstituicaoSomenteAoOrganizadorEParaAReservaVista", async () => {
    const { event } = await house(), [lost, first, second] = [randomUUID(), randomUUID(), randomUUID()];
    as("porteiro");
    const { leaseId } = (await acquire(event.id, lost)).data.holder;
    expect((await acquire(event.id, first, { replaceLeaseId: leaseId })).status).toBe(403);
    expect((await state(event.id, lost)).data.holder.mine).toBe(true);
    as("dona");
    expect((await acquire(event.id, first)).status).toBe(409);
    // Duas trocas ao mesmo tempo a partir da mesma tela: só uma vale.
    const results = await Promise.all([first, second].map(device => acquire(event.id, device, { replaceLeaseId: leaseId })));
    expect(results.map(item => item.status).sort()).toEqual([200, 409]);
    as("porteiro");
    expect((await state(event.id, lost)).data.holder.mine).toBe(false);
  });

  it("deveIsolarPorOrganizacaoPerfilSessaoEOrigem", async () => {
    const { event, staff } = await house(), device = randomUUID();
    as("vizinha");
    expect((await acquire(event.id, device)).status).toBe(404);
    expect((await state(event.id, device)).status).toBe(404);
    await person("compradora", "BUYER"); as("compradora");
    expect((await acquire(event.id, device)).status).toBe(403);
    session.id = "";
    expect((await acquire(event.id, device)).status).toBe(401);
    as("dona");
    expect((await acquire(event.id, device, { actorId: staff.id })).data.code).toBe("SESSION_CHANGED");
    for (const extra of [{ deviceName: " " }, { deviceName: "x".repeat(41) }, { deviceId: "1" }, { action: "OUTRA" }]) expect((await acquire(event.id, device, extra)).status).toBe(400);
    const foreign = new Request("http://localhost/api/portaria/contingencia", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://outro.test" }, body: JSON.stringify({ action: "ACQUIRE", eventId: event.id, deviceId: device, deviceName: "Portão 1" }) });
    expect((await changeContingency(foreign)).status).toBe(403);
    expect(await prisma.gateContingency.count()).toBe(0);
  });
});

describe("entrada e conflito", () => {
  it("deveInformarNomeHorarioEAparelhoNaSegundaLeitura", async () => {
    const { event, ticket } = await house(); as("porteiro");
    expect((await scan(event.id, { checkinId: randomUUID(), deviceName: "Portão 1" })).status).toBe(200);
    const { usedAt } = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    const second = await scan(event.id, { checkinId: randomUUID(), deviceName: "Portão 2" });
    expect(second).toMatchObject({ status: 409, data: { success: false, error: "Ingresso já utilizado.", code: "ALREADY_USED", checkin: { participantName: "Maria", usedAt: usedAt!.toISOString(), device: "Portão 1" } } });
  });

  it("deveDarOMesmoMotivoAosPerdedoresDeLeiturasSimultaneas", async () => {
    const { event } = await house(); as("porteiro");
    const results = await Promise.all(Array.from({ length: 20 }, (_, index) => scan(event.id, { checkinId: randomUUID(), deviceName: "Portão " + index })));
    const winner = results.findIndex(item => item.status === 200);
    const losers = results.filter(item => item.status === 409);
    expect(losers).toHaveLength(19);
    for (const loser of losers) expect(loser.data).toMatchObject({ error: "Ingresso já utilizado.", checkin: { device: "Portão " + winner } });
  });

  it("deveReconhecerAMesmaLeituraReenviadaSemCriarConflito", async () => {
    const { event, ticket } = await house(), checkinId = randomUUID(); as("porteiro");
    const first = await scan(event.id, { checkinId });
    // A resposta se perdeu e o aparelho registrou a entrada sem internet com a mesma leitura.
    const replay = await scan(event.id, { checkinId, offlineAt: new Date(Date.now() - 5000).toISOString() });
    expect(replay).toEqual(first);
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).usedAt!.toISOString()).toBe(first.data.ticket.usedAt);
    // Outro operador não se apropria da leitura.
    as("dona");
    expect((await scan(event.id, { checkinId })).status).toBe(409);
  });

  it("deveGuardarOHorarioRealDaEntradaSemInternetDentroDeLimites", async () => {
    const { event, ticket } = await house(); as("porteiro");
    const reset = () => prisma.ticket.update({ where: { id: ticket.id }, data: { status: "ACTIVE", usedAt: null } });
    const entered = new Date(Date.now() - 40 * 60_000).toISOString();
    expect((await scan(event.id, { offlineAt: entered })).data.ticket.usedAt).toBe(entered);
    for (const offlineAt of [new Date(Date.now() + 864e5).toISOString(), "2020-01-01T00:00:00Z", "ontem", 5]) {
      await reset();
      const result = await scan(event.id, { offlineAt, deviceName: "x".repeat(60) });
      expect(result.status).toBe(200);
      expect(Math.abs(Date.now() - new Date(result.data.ticket.usedAt).getTime())).toBeLessThan(10_000);
    }
    expect((await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).checkedDevice).toBeNull();
  });

  it("naoDeveRevelarEntradaAOutraOrganizacao", async () => {
    const { event } = await house(); as("porteiro");
    await scan(event.id, { deviceName: "Portão 1" });
    as("vizinha");
    const result = await scan(event.id);
    expect(result.status).toBe(404);
    expect(JSON.stringify(result.data)).not.toMatch(/Maria|Portão/);
  });
});

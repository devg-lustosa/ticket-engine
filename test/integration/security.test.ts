import { beforeEach, describe, expect, it, vi } from "vitest";
import { login, resetPassword, signup } from "@/app/(auth)/actions";
import { GET as authCallback } from "@/app/api/auth/callback/route";
import { POST as changePassword } from "@/app/api/auth/update-password/route";
import { POST as checkin } from "@/app/api/checkin/route";
import { POST as checkoutRoute } from "@/app/api/checkout/route";
import { POST as validateCoupon } from "@/app/api/checkout/validate-coupon/route";
import { PUT as saveWallet } from "@/app/api/painel/configuracoes/route";
import { POST as createEvent } from "@/app/api/painel/eventos/route";
import { PUT as updateEvent } from "@/app/api/painel/eventos/[id]/route";
import { POST as createCoupon } from "@/app/api/painel/eventos/[id]/cupons/route";
import { POST as uploadAvatar } from "@/app/api/user/avatar/route";
import { PATCH as changeNickname } from "@/app/api/user/nickname/route";
import { PATCH as changeProfile } from "@/app/api/user/profile/route";
import { prisma } from "@/lib/prisma";
import { ensureAccount } from "@/services/account.service";
import { getEventAttendees, getEventBySlug, getPublishedEvents } from "@/services/event.service";
import { clearExpiredRateLimits, enforceRateLimits, RATE_LIMITS, releaseRateLimits } from "@/services/rate-limit.service";

const auth = vi.hoisted(() => ({ getUser: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn(), resetPasswordForEmail: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(), exchangeCodeForSession: vi.fn() }));
const storage = vi.hoisted(() => ({ upload: vi.fn() }));
const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth }) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ storage: { from: () => ({ upload: storage.upload, getPublicUrl: (name: string) => ({ data: { publicUrl: "https://seivtbhepctfxeiubnnv.supabase.co/storage/v1/object/public/avatars/" + name } }) }) } }) }));
vi.mock("next/headers", () => ({ headers: async () => request.headers }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: (...args: unknown[]) => unknown) => async (...args: unknown[]) => JSON.parse(JSON.stringify(await fn(...args))) }));

const PNG = "data:image/png;base64," + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
const HTML = "data:image/png;base64," + Buffer.from("<script>alert(1)</script>").toString("base64");

beforeEach(async () => {
  if (new URL(process.env.DATABASE_URL!).pathname !== "/ticket_engine_test") throw new Error("Banco descartável obrigatório.");
  await prisma.$executeRaw`TRUNCATE TABLE rate_limits, refunds, tickets, payments, coupons, batches, events, organization_members, organizations, users CASCADE`;
  vi.clearAllMocks();
  auth.getUser.mockResolvedValue({ data: { user: { id: "auth-current" } } });
  auth.updateUser.mockResolvedValue({ error: null });
  auth.signOut.mockResolvedValue({ error: null });
  storage.upload.mockResolvedValue({ error: null });
  request.headers = new Headers({ "x-forwarded-for": "203.0.113.7" });
});

function send(method: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/teste", { method, headers: { "Content-Type": "application/json", Origin: "http://localhost", "x-forwarded-for": "203.0.113.7", ...headers }, body: JSON.stringify(body) });
}
function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}
async function person(role: "BUYER" | "ORGANIZER" = "BUYER", extra: { authId?: string; email?: string; cpf?: string; nickname?: string; phone?: string; name?: string; avatarUrl?: string } = {}) {
  return prisma.user.create({ data: { authId: "auth-current", email: "current@example.test", name: "Pessoa de Teste", role, ...extra } });
}
async function house() {
  const user = await person("ORGANIZER");
  const organization = await prisma.organization.create({ data: { name: "Casa", type: "HOUSE", members: { create: { userId: user.id, role: "ORGANIZER" } } } });
  const event = await prisma.event.create({ data: { slug: "festa", title: "Festa", venue: "Local", date: new Date(Date.now() + 30 * 864e5), status: "PUBLISHED", organizerId: user.id, organizationId: organization.id } });
  const params = { params: Promise.resolve({ id: event.id }) };
  return { user, organization, event, params };
}

describe("limites de tentativas", () => {
  it("deveContarTentativasSimultaneasSemPassarDoLimite", async () => {
    const { max } = RATE_LIMITS.avatarUser;
    const results = await Promise.allSettled(Array.from({ length: max + 5 }, () => enforceRateLimits([{ name: "avatarUser", subject: "pessoa" }])));
    expect(results.filter(item => item.status === "fulfilled")).toHaveLength(max);
    const refused = results.find(item => item.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(refused.reason.retryAfter).toBeGreaterThan(0);
    // Outra pessoa não é afetada e o banco não guarda quem tentou.
    await enforceRateLimits([{ name: "avatarUser", subject: "outra" }]);
    expect(JSON.stringify(await prisma.rateLimit.findMany())).not.toContain("pessoa");
  });

  it("deveLiberarDepoisDaJanelaDevolverTentativaELimparVencidos", async () => {
    const start = new Date("2026-11-11T12:00:00Z"), later = new Date(start.getTime() + RATE_LIMITS.signupEmail.windowMs);
    const rules = [{ name: "signupEmail" as const, subject: "a@b.test" }];
    for (let index = 0; index < RATE_LIMITS.signupEmail.max; index++) await enforceRateLimits(rules, start);
    await releaseRateLimits(rules);
    await enforceRateLimits(rules, start);
    await expect(enforceRateLimits(rules, start)).rejects.toMatchObject({ status: 429 });
    await enforceRateLimits(rules, later);
    expect((await prisma.rateLimit.findFirstOrThrow()).count).toBe(1);
    expect(await clearExpiredRateLimits(later)).toBe(0);
    expect(await clearExpiredRateLimits(new Date(later.getTime() + RATE_LIMITS.signupEmail.windowMs))).toBe(1);
  });

  it("deveDeixarPassarQuandoOContadorEstiverIndisponivel", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await prisma.$executeRaw`ALTER TABLE rate_limits RENAME TO rate_limits_off`;
    try { await enforceRateLimits([{ name: "signupEmail", subject: "a@b.test" }]); await releaseRateLimits([{ name: "signupEmail", subject: "a@b.test" }]); }
    finally { await prisma.$executeRaw`ALTER TABLE rate_limits_off RENAME TO rate_limits`; }
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("deveBloquearLoginDepoisDeDezErrosSemContarAcertos", async () => {
    await person();
    const credentials = form({ email: "Alvo@Example.test", password: "errada" });
    auth.signInWithPassword.mockResolvedValue({ data: { user: { id: "auth-current" } }, error: null });
    for (let index = 0; index < 12; index++) await expect(login(null, credentials)).rejects.toThrow("NEXT_REDIRECT");
    auth.signInWithPassword.mockResolvedValue({ data: {}, error: { code: "invalid_credentials", message: "x" } });
    for (let index = 0; index < 10; index++) expect((await login(null, credentials)).error).not.toContain("Muitas tentativas");
    auth.signInWithPassword.mockClear();
    const blocked = await login(null, credentials);
    expect(blocked).toMatchObject({ values: { email: "Alvo@Example.test" } });
    expect(blocked.error).toContain("Muitas tentativas. Aguarde");
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    // O dono da conta, em outra rede, ainda entra: o IP forjado no início da lista não conta.
    request.headers = new Headers({ "x-forwarded-for": "203.0.113.7, 198.51.100.20" });
    auth.signInWithPassword.mockResolvedValue({ data: { user: { id: "auth-current" } }, error: null });
    await expect(login(null, credentials)).rejects.toThrow("NEXT_REDIRECT");
  });

  it("deveLimitarCadastroERecuperacaoDeSenhaPorEmail", async () => {
    auth.signUp.mockResolvedValue({ data: {}, error: { code: "x", message: "x" } });
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    const data = form({ name: "Maria Silva", cpf: "529.982.247-25", email: "maria@example.test", password: "senha-boa-1", confirmPassword: "senha-boa-1" });
    for (let index = 0; index < 5; index++) { await signup(null, data); await resetPassword(null, data); }
    expect((await signup(null, data)).error).toContain("Muitas tentativas");
    expect((await resetPassword(null, data)).error).toContain("Muitas tentativas");
    expect(auth.signUp).toHaveBeenCalledTimes(5);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(5);
  });

  it.each([["checkout", checkoutRoute, "checkoutUser"], ["check-in", checkin, "checkinUser"], ["cupom", validateCoupon, "couponUser"]] as const)("deveResponder429ComRetryAfterNo%s", async (_name, handler, rule) => {
    await house();
    expect((await handler(send("POST", {}))).status).toBe(400);
    const { count } = await prisma.rateLimit.updateMany({ where: { key: { startsWith: rule + ":" } }, data: { count: RATE_LIMITS[rule].max } });
    expect(count).toBe(1);
    const response = await handler(send("POST", {}));
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await response.json()).error).toContain("Muitas tentativas");
  });
});

describe("contas", () => {
  it("deveValidarOsMetadadosQueAPessoaControla", async () => {
    await person("BUYER", { authId: "antiga", email: "antiga@example.test", cpf: "529.982.247-25" });
    // CPF de outra conta, mesmo com outra pontuação, e foto fora do padrão não entram.
    await ensureAccount({ id: "nova", email: "nova@example.test", user_metadata: { full_name: "Ana\u202E", name: "Ana Souza", cpf: "52998224725", avatar_url: "/x?y" } });
    expect(await prisma.user.findUniqueOrThrow({ where: { authId: "nova" } })).toMatchObject({ name: "Ana Souza", cpf: null, avatarUrl: null, role: "BUYER", platformAdmin: false });
    await ensureAccount({ id: "invalida", email: "invalida@example.test", user_metadata: { name: 7, cpf: "123" } });
    expect(await prisma.user.findUniqueOrThrow({ where: { authId: "invalida" } })).toMatchObject({ name: "Usuário", cpf: null });
    expect(await ensureAccount({ id: "nova", email: "nova@example.test" })).toEqual({ created: false, nickname: null });
  });

  it("naoDeveCriarContaLocalParaEmailJaCadastrado", async () => {
    auth.signUp.mockResolvedValue({ data: { user: { id: "ficticio", email: "maria@example.test", identities: [] } }, error: null });
    await expect(signup(null, form({ name: "Maria Silva", cpf: "52998224725", email: "maria@example.test", password: "senha-boa-1", confirmPassword: "senha-boa-1" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(await prisma.user.count()).toBe(0);
  });

  it("deveManterORetornoDoLoginDentroDoSite", async () => {
    await person("BUYER", { nickname: "pessoa" });
    auth.exchangeCodeForSession.mockResolvedValue({ data: { user: { id: "auth-current", email: "current@example.test" } }, error: null });
    for (const [next, path] of [["@outro.test", "/"], [".outro.test", "/"], ["//outro.test", "/"], ["/atualizar-senha", "/atualizar-senha"]]) {
      const response = await authCallback(new Request("http://localhost/api/auth/callback?code=x&next=" + encodeURIComponent(next)));
      expect(response.headers.get("location")).toBe("http://localhost" + path);
    }
  });

  it("deveValidarPerfilENaoApagarCamposAusentes", async () => {
    await person("BUYER", { phone: "(11) 98888-7777", nickname: "pessoa" });
    await person("BUYER", { authId: "outra", email: "outra@example.test", cpf: "529.982.247-25", nickname: "admin" });
    for (const body of [{ nickname: "com espaço" }, { nickname: ["x"] }, { cpf: "11111111111" }, { name: 3 }, { phone: { a: 1 } }, { phone: "x".repeat(30) }, { birthDate: "ontem" }, { birthDate: "2999-01-01" }]) {
      expect((await changeProfile(send("PATCH", body))).status).toBe(400);
    }
    // Nickname e CPF de outra pessoa não passam com outra grafia.
    expect((await changeProfile(send("PATCH", { nickname: "ADMIN" }))).status).toBe(409);
    expect((await changeNickname(send("PATCH", { nickname: "Admin" }))).status).toBe(409);
    expect((await changeProfile(send("PATCH", { cpf: "52998224725" }))).status).toBe(409);
    const saved = await changeProfile(send("PATCH", { nickname: "Pessoa.1", birthDate: "2000-05-10" }));
    expect(await saved.json()).toEqual({ success: true });
    expect(await prisma.user.findUniqueOrThrow({ where: { authId: "auth-current" } })).toMatchObject({ nickname: "pessoa.1", phone: "(11) 98888-7777" });
  });

  it("deveRecusarOutraOrigemNasRotasDeConta", async () => {
    await person("ORGANIZER");
    const foreign = { Origin: "https://outro.test" };
    for (const response of [await changeProfile(send("PATCH", {}, foreign)), await changeNickname(send("PATCH", {}, foreign)), await uploadAvatar(send("POST", {}, foreign)), await changePassword(send("POST", {}, foreign)),
      await saveWallet(send("PUT", {}, foreign)), await validateCoupon(send("POST", {}, foreign))]) expect(response.status).toBe(403);
  });

  it("deveTrocarSenhaComMinimoDeOitoEEncerrarOutrasSessoes", async () => {
    await person();
    expect((await changePassword(send("POST", { password: "1234567" }))).status).toBe(400);
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect((await changePassword(send("POST", { password: "12345678" }))).status).toBe(200);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("deveAceitarSomenteFotosDeVerdade", async () => {
    await person();
    for (const imageBase64 of [HTML, HTML.replace("image/png", "text/html"), "", null, { a: 1 }]) expect((await uploadAvatar(send("POST", { imageBase64 }))).status).toBe(400);
    expect((await uploadAvatar(send("POST", { imageBase64: "x".repeat(4 * 1024 * 1024) }))).status).toBe(413);
    expect(storage.upload).not.toHaveBeenCalled();
    const response = await uploadAvatar(send("POST", { imageBase64: PNG.replace("image/png", "image/jpeg") }));
    expect(response.status).toBe(200);
    expect(storage.upload).toHaveBeenCalledWith(expect.stringMatching(/^auth-current-\d+\.png$/), expect.anything(), { contentType: "image/png" });
    storage.upload.mockResolvedValueOnce({ error: { name: "StorageApiError", message: "detalhe interno" } });
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    const failed = await uploadAvatar(send("POST", { imageBase64: PNG }));
    expect(failed.status).toBe(502);
    expect(JSON.stringify(await failed.json())).not.toContain("detalhe interno");
  });
});

describe("eventos e cupons", () => {
  const draft = { title: "Nova Festa", slug: "nova-festa", date: "2030-12-20T23:00:00.000Z", venue: "Casa", batches: [{ name: "Pista", price: 50, totalQty: 100, endAt: null, sortOrder: 0 }, { name: "", price: 0, totalQty: 0, endAt: null }] };

  it("deveValidarACriacaoDoEventoComoAEdicao", async () => {
    await house();
    for (const extra of [{ coverImage: "/capa?x" }, { coverImage: "https://outro.test/a.png" }, { coverImage: HTML }, { coverImage: { a: 1 } }, { slug: "../admin" }, { slug: "Com Espaço" }, { title: ["x"] }, { title: "x".repeat(201) }, { date: "amanhã" },
      { batches: "x" }, { batches: [null] }, { batches: [{ name: "Pista", price: -5, totalQty: 10 }] }, { batches: [{ name: "Pista", price: "abc", totalQty: 10 }] }, { batches: [{ name: "Pista", price: 5, totalQty: 1.5 }] }]) {
      expect((await createEvent(send("POST", { ...draft, ...extra }))).status, JSON.stringify(extra).slice(0, 80)).toBe(400);
    }
    expect(await prisma.event.count()).toBe(1);
    const created = await createEvent(send("POST", { ...draft, coverImage: PNG }));
    expect(created.status).toBe(201);
    expect(await prisma.event.findUniqueOrThrow({ where: { slug: "nova-festa" }, include: { batches: true } })).toMatchObject({ status: "DRAFT", coverImage: PNG, batches: [{ name: "Pista", totalQty: 100 }] });
    const repeated = await createEvent(send("POST", draft));
    expect(repeated.status).toBe(409);
    expect((await repeated.json()).error).toContain("nova-festa");
  });

  it("deveManterOCatalogoNoArComUmaCapaInvalidaAntiga", async () => {
    const { event, params } = await house();
    await prisma.event.update({ where: { id: event.id }, data: { coverImage: "/capa?x", slug: "Endereço_Antigo" } });
    expect((await getPublishedEvents())[0].coverImage).toBeNull();
    expect((await getEventBySlug("Endereço_Antigo"))?.coverImage).toBeNull();
    // Endereço e capa antigos não impedem editar o resto; trocar por outro valor inválido, sim.
    const body = { ...draft, slug: "Endereço_Antigo", coverImage: "/capa?x", batches: draft.batches.slice(0, 1) };
    expect((await updateEvent(send("PUT", body), params)).status).toBe(200);
    expect((await updateEvent(send("PUT", { ...body, coverImage: "/outra?x" }), params)).status).toBe(400);
    expect((await updateEvent(send("PUT", { ...body, slug: "Outro_Endereço" }), params)).status).toBe(400);
  });

  it("deveExporSoPrimeiroNomeNicknameEFotoDeQuemVai", async () => {
    const { event } = await house();
    const guest = await person("BUYER", { authId: "convidado", email: "convidado@example.test", name: "Carlos Sobrenome Privado", nickname: "carlao", avatarUrl: "/foto?x" });
    const batch = await prisma.batch.create({ data: { eventId: event.id, name: "Pista", price: 10, totalQty: 10 } });
    await prisma.ticket.create({ data: { batchId: batch.id, userId: guest.id, participantName: "Carlos", participantCpf: "52998224725", qrHash: "qr", status: "ACTIVE" } });
    expect(await getEventAttendees(event.id)).toEqual([{ firstName: "Carlos", nickname: "carlao", avatarUrl: null }]);
  });

  it("deveValidarCuponsNaCriacaoENoCheckout", async () => {
    const { event, params } = await house();
    const coupon = { code: "vip 20", discountType: "PERCENTAGE", discountValue: "20", maxUses: "5", validUntil: null };
    for (const extra of [{ discountValue: "-5" }, { discountValue: "101" }, { discountValue: "abc" }, { discountValue: "0" }, { maxUses: "-1" }, { maxUses: "x" }, { validUntil: "ontem" }, { code: "a" }, { code: "x".repeat(65) }, { code: { a: 1 } }, { discountType: "FREE" }]) {
      expect((await createCoupon(send("POST", { ...coupon, ...extra }) as never, params)).status, JSON.stringify(extra)).toBe(400);
    }
    expect((await createCoupon(send("POST", coupon) as never, params)).status).toBe(200);
    expect(await (await validateCoupon(send("POST", { code: "vip20", eventId: event.id }))).json()).toMatchObject({ success: true, coupon: { code: "VIP20", discountValue: 20 } });
    for (const body of [{ code: { contains: "V" }, eventId: event.id }, { code: "VIP20", eventId: { not: "" } }, { code: "", eventId: event.id }]) expect((await validateCoupon(send("POST", body))).status).toBe(400);
    auth.getUser.mockResolvedValue({ data: { user: null } });
    expect((await validateCoupon(send("POST", { code: "VIP20", eventId: event.id }))).status).toBe(401);
  });

  it("deveValidarACarteiraDoOrganizador", async () => {
    const { user } = await house();
    for (const asaasWalletId of ["curta", "wallet com espaço", { a: 1 }, "x".repeat(65)]) expect((await saveWallet(send("PUT", { asaasWalletId }))).status).toBe(400);
    expect((await saveWallet(send("PUT", { asaasWalletId: " 1d5e8f7a-0000-4000-8000-000000000001 " }))).status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).asaasWalletId).toBe("1d5e8f7a-0000-4000-8000-000000000001");
    await prisma.user.update({ where: { id: user.id }, data: { role: "BUYER" } });
    expect((await saveWallet(send("PUT", { asaasWalletId: null }))).status).toBe(403);
  });
});

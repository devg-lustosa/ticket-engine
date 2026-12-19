import { test, expect, type Page } from "@playwright/test";
import { apiAs, control, expectNoHorizontalOverflow, login, state } from "./helpers";

/** Ingressos pagos, com nomes únicos por projeto e repetição: as execuções compartilham o banco. */
async function paidTickets(names: string[]): Promise<{ id: string; qrHash: string; participantName: string }[]> {
  const purchased = await apiAs(0, "/api/checkout", "POST", {
    acceptedTerms: true, paymentMethod: "PIX", tickets: names.map(participantName => ({ batchId: state.fixture.batch.id, participantName, participantCpf: state.actors[0].cpf })),
  }, { "Idempotency-Key": crypto.randomUUID() });
  const before = await control("/snapshot");
  const payment = before.payments.find((item: { id: string }) => item.id === purchased.paymentId);
  expect((await control("/webhook", { id: payment.gatewayId, event: "PAYMENT_RECEIVED", status: "RECEIVED" })).status).toBe(200);
  return names.map(name => before.tickets.find((item: { paymentId: string; participantName: string }) => item.paymentId === payment.id && item.participantName === name));
}
async function openGate(page: Page, actor: number, device: string) {
  await login(page, actor, actor === 2 ? "/portaria" : "/eventos");
  await page.goto("/portaria");
  await page.getByRole("combobox").selectOption(state.fixture.event.id);
  const name = page.getByLabel("Nome deste aparelho");
  await name.fill(device);
  await name.blur();
}
async function scan(page: Page, code: string) {
  await page.getByLabel("QR ou código do ingresso").fill(code);
  await page.getByRole("button", { name: "Validar", exact: true }).click();
}
const result = (page: Page) => page.getByRole("main").getByRole("status");
const refusal = (page: Page, text: string | RegExp) => page.getByRole("main").getByRole("alert").filter({ hasText: text }).first();
const activate = (page: Page) => page.getByRole("button", { name: "Usar este aparelho como contingência" }).click();
async function release(page: Page) {
  await page.getByRole("button", { name: "Liberar contingência" }).click();
  await expect(result(page)).toContainText("Contingência liberada");
}

test("deve validar sem internet em um único aparelho e mostrar o conflito ao reconectar", async ({ browser, viewport, baseURL }, testInfo) => {
  test.setTimeout(90000);
  const suffix = `${testInfo.project.name} ${testInfo.repeatEachIndex}`;
  const [first, second] = await paidTickets([`Maria Offline ${suffix}`, `Joana Conflito ${suffix}`]);
  // Dois contextos = dois aparelhos: cookies, armazenamento e rede separados.
  const gateOne = await browser.newContext({ viewport, baseURL }), gateTwo = await browser.newContext({ viewport, baseURL });
  try {
    const one = await gateOne.newPage(), two = await gateTwo.newPage();
    await openGate(one, 2, "Portão 1");
    await activate(one);
    await expect(one.getByText("Este aparelho é a contingência.")).toBeVisible();
    await openGate(two, 1, "Portão 2");
    await expect(two.getByText(/Contingência: Portão 1 \(Portaria QA\)/)).toBeVisible();
    await expect(two.getByRole("button", { name: "Usar este aparelho como contingência" })).toHaveCount(0);
    // O segundo aparelho tem a lista baixada, como antes da TE-13, e mesmo assim não pode validar.
    await two.getByRole("button", { name: "Baixar / sincronizar ingressos" }).click();
    await expect(result(two)).toContainText("ingressos do evento baixados");

    await Promise.all([gateOne.setOffline(true), gateTwo.setOffline(true)]);
    await scan(one, first.qrHash);
    await expect(result(one)).toContainText(`${first.participantName} — entrada registrada neste aparelho`);
    await scan(two, first.qrHash);
    await expect(refusal(two, "encaminhe a fila para Portão 1")).toBeVisible();
    await expect(two.getByText("0 pendências")).toBeVisible();
    await scan(one, first.qrHash);
    await expect(refusal(one, "Ingresso já utilizado")).toBeVisible();

    // O Portão 2 volta antes e dá entrada em um ingresso que o Portão 1, ainda sem rede, também aceita.
    await gateTwo.setOffline(false);
    await scan(two, second.qrHash);
    await expect(result(two)).toContainText("entrada confirmada");
    await scan(one, second.qrHash);
    await expect(result(one)).toContainText(second.participantName);
    await expect(one.getByRole("button", { name: "Liberar contingência" })).toBeDisabled();

    await gateOne.setOffline(false);
    const conflict = refusal(one, "Conflito: Ingresso já utilizado.");
    await expect(conflict).toContainText(new RegExp(`Outra entrada: ${second.participantName} entrou em \\d{2}/\\d{2},? \\d{2}:\\d{2} \\(Portão 2\\)`));
    await expect(conflict).toContainText(new RegExp(`Entrada sem internet: ${second.participantName} entrou em .* \\(Portão 1, este aparelho\\)`));
    await expect(refusal(one, "Uma entrada feita sem internet precisa de revisão")).toBeVisible();
    const screenshot = testInfo.outputPath("conflito.png");
    await one.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("conflito", { path: screenshot, contentType: "image/png" });
    await expectNoHorizontalOverflow(one);

    // A entrada sem internet chegou ao servidor com o nome do aparelho; a cópia é recusada no outro portão.
    await scan(two, first.qrHash);
    await expect(refusal(two, new RegExp(`Ingresso já utilizado\\. ${first.participantName} entrou em .* \\(Portão 1\\)`))).toBeVisible();
    await one.getByRole("button", { name: "Confirmei a revisão" }).click();
    await expect(one.getByText("0 pendências")).toBeVisible();
    await release(one);
  } finally { await Promise.all([gateOne.close(), gateTwo.close()]); }
});

test("deve reenviar sozinho, sem conflito falso, quando a resposta se perde e o Wi-Fi fica sem internet", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  const [ticket] = await paidTickets([`Resposta Perdida ${testInfo.project.name} ${testInfo.repeatEachIndex}`]);
  await openGate(page, 2, "Portão 1");
  await activate(page);
  await expect(page.getByText("Este aparelho é a contingência.")).toBeVisible();
  // O servidor grava a entrada, mas a resposta não chega; o navegador continua se dizendo conectado.
  let dropped = 0;
  await page.route("**/api/checkin", async route => {
    if (dropped++) return route.continue();
    expect((await route.fetch()).status()).toBe(200);
    await route.abort("connectionreset");
  });
  await scan(page, ticket.qrHash);
  await expect(result(page)).toContainText("aguardando sincronização");
  await expect(page.getByText("1 pendências")).toBeVisible();
  await expect(page.getByText("0 pendências")).toBeVisible({ timeout: 30000 });
  await expect(page.getByText("Conflito:")).toHaveCount(0);
  expect(dropped).toBe(2);
  await release(page);
});

test("deve deixar só o organizador substituir um aparelho perdido, que para de validar sem internet", async ({ browser, viewport, baseURL }, testInfo) => {
  test.setTimeout(90000);
  const [ticket] = await paidTickets([`Aparelho Perdido ${testInfo.project.name} ${testInfo.repeatEachIndex}`]);
  const lost = await browser.newContext({ viewport, baseURL }), colleague = await browser.newContext({ viewport, baseURL }), manager = await browser.newContext({ viewport, baseURL });
  try {
    const [old, staff, owner] = await Promise.all([lost.newPage(), colleague.newPage(), manager.newPage()]);
    await openGate(old, 2, "Celular antigo");
    await activate(old);
    await expect(old.getByText("Este aparelho é a contingência.")).toBeVisible();
    await openGate(staff, 2, "Celular do colega");
    await expect(staff.getByText(/Contingência: Celular antigo/)).toBeVisible();
    await expect(staff.getByRole("button", { name: "O aparelho quebrou ou foi perdido" })).toHaveCount(0);
    await openGate(owner, 1, "Celular da gerência");
    await owner.getByRole("button", { name: "O aparelho quebrou ou foi perdido" }).click();
    await expect(owner.getByRole("group", { name: "Substituir contingência" })).toContainText("o mesmo ingresso pode entrar duas vezes");
    await owner.getByRole("button", { name: "Substituir por este aparelho" }).click();
    await expect(owner.getByText("Este aparelho é a contingência.")).toBeVisible();
    // Ao voltar à rede, o aparelho antigo descobre que perdeu a vaga.
    await lost.setOffline(true); await lost.setOffline(false);
    await expect(refusal(old, "não é mais a contingência")).toBeVisible();
    await lost.setOffline(true);
    await scan(old, ticket.qrHash);
    await expect(refusal(old, "encaminhe a fila para Celular da gerência")).toBeVisible();
    await release(owner);
  } finally { await Promise.all([lost.close(), colleague.close(), manager.close()]); }
});
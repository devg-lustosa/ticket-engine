import { test, expect } from "@playwright/test";
import { apiAs, control, expectNoHorizontalOverflow, login, restoreCatalog, state } from "./helpers";

for (const profile of [
  { name: "comprador", actor: 0, home: "/eventos", links: ["Início", "Meus ingressos", "Quero vender ingressos", "Ajuda"] },
  { name: "organizador", actor: 1, home: "/eventos", links: ["Início", "Gestão", "Portaria", "Meus ingressos", "Ajuda"] },
  { name: "portaria", actor: 2, home: "/portaria", links: ["Início", "Portaria", "Meus ingressos", "Quero vender ingressos", "Ajuda"] },
]) {
  test("deve abrir o início e os botões do " + profile.name, async ({ page }) => {
    await login(page, profile.actor, profile.home);
    const navigation = page.getByRole("navigation", { name: "Navegação principal" });
    await expect(navigation.getByRole("link", { name: "Início", exact: true })).toHaveAttribute("href", "/eventos");
    await expect(navigation.getByRole("link")).toHaveText(profile.links);
    await expect(navigation.getByRole("button")).toHaveCount(0);
    await page.goto("/");
    await expect(page).toHaveURL(state.appUrl + profile.home);
    await expectNoHorizontalOverflow(page);
  });
}

test("deve buscar páginas pelo teclado e devolver o foco ao fechar", async ({ page }, testInfo) => {
  await login(page, 1, "/eventos");
  const trigger = page.getByRole("button", { name: "Buscar páginas e ações. Atalho Control K" });
  const tooltip = page.getByRole("tooltip", { name: "Buscar páginas e ações. Atalho Control K" });
  await trigger.hover();
  await expect(tooltip).toBeVisible();
  // Outro elemento perdendo o foco (como o botão de login ao trocar de página) não apaga a legenda.
  await page.evaluate(() => { const other = document.createElement("input"); document.body.append(other); other.focus({ preventScroll: true }); other.blur(); other.remove(); });
  await page.waitForTimeout(300);
  await expect(tooltip).toBeVisible();
  // Tirar o ponteiro do botão apaga.
  await page.mouse.move(5, 400);
  await expect(tooltip).toBeHidden();
  await trigger.hover();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Control+k");
  const search = page.getByLabel("Buscar páginas e ações disponíveis");
  await expect(search).toBeFocused();
  await search.fill("Equipe");
  await expect(page.getByRole("list", { name: "Resultados da busca" }).getByRole("link")).toHaveCount(1);
  await search.press("Escape");
  await expect(search).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole("tooltip", { name: "Buscar páginas e ações. Atalho Control K" })).toBeHidden();
  const screenshot = testInfo.outputPath("navegacao-tooltip-depois.png");
  await page.screenshot({ path: screenshot });
  await testInfo.attach("menu-apos-escape", { path: screenshot, contentType: "image/png" });
  // The bar has no dropdowns: Ajuda is a direct link that must still be clickable after Escape.
  await page.getByRole("navigation", { name: "Navegação principal" }).getByRole("link", { name: "Ajuda", exact: true }).click({ timeout: 5000 });
  await expect(page).toHaveURL(state.appUrl + "/ajuda");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

for (const theme of [
  { saved: "dark", system: "light", visible: "theme-dark-icon", hidden: "theme-light-icon", next: "light" },
  { saved: "light", system: "dark", visible: "theme-light-icon", hidden: "theme-dark-icon", next: "dark" },
] as const) {
  test("deve hidratar e persistir o tema " + theme.saved + " com sistema " + theme.system, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.emulateMedia({ colorScheme: theme.system });
    await page.goto("/login");
    await page.evaluate(value => localStorage.setItem("theme", value), theme.saved);
    await page.goto("/eventos");
    await expect(page.locator("html")).toHaveClass(new RegExp("\\b" + theme.saved + "\\b"));
    await expect(page.getByTestId(theme.visible)).toBeVisible();
    await expect(page.getByTestId(theme.hidden)).toBeHidden();
    await page.getByRole("button", { name: "Alternar entre tema claro e escuro" }).click();
    await expect(page.locator("html")).toHaveClass(new RegExp("\\b" + theme.next + "\\b"));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp("\\b" + theme.next + "\\b"));
    await expect(page.getByRole("heading", { name: "Próximos eventos", exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("deve mostrar catálogo vazio e manter o rodapé no final da página", async ({ page }) => {
  try {
    await control("/catalog", { mode: "empty" });
    await apiAs(1, "/api/painel/eventos/" + state.fixture.event.id, "PATCH", { status: "DRAFT" });
    await page.goto("/eventos");
    await expect(page.getByRole("heading", { name: "A programação está sendo preparada" })).toBeVisible();
    const footer = page.getByRole("contentinfo");
    await expect(footer).toBeVisible();
    const geometry = await footer.evaluate(element => ({ bottom: element.getBoundingClientRect().bottom + window.scrollY, end: document.documentElement.scrollHeight }));
    expect(Math.abs(geometry.end - geometry.bottom)).toBeLessThanOrEqual(1);
    await expectNoHorizontalOverflow(page);
  } finally { await restoreCatalog(); }
});

test("deve distinguir falha do catálogo vazio e recuperar pela ação de tentar novamente", async ({ page }) => {
  try {
    await restoreCatalog();
    await control("/catalog", { mode: "fault" });
    await page.goto("/eventos");
    await expect(page.getByRole("heading", { name: "Eventos indisponíveis no momento" })).toBeVisible();
    await expect(page.getByText("A programação está sendo preparada")).toBeHidden();
    await control("/catalog", { mode: "restore" });
    await page.getByRole("button", { name: "Tentar novamente" }).click();
    await expect(page.getByRole("heading", { name: "Próximos eventos", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: state.fixture.event.title, exact: true })).toBeVisible();
  } finally { await restoreCatalog(); }
});

test("deve limpar o formulário e atualizar a equipe após adicionar um membro", async ({ page }, testInfo) => {
  try {
    await login(page, 1, "/eventos");
    await page.goto("/painel/equipe");
    const email = page.getByPlaceholder("email@exemplo.com");
    await email.fill(state.actors[0].email);
    await page.locator("select[name=role]").selectOption("STAFF");
    await page.getByRole("button", { name: "Adicionar à Equipe" }).click();
    await expect(page.getByText("Membro adicionado com sucesso!")).toBeVisible();
    await expect(email).toHaveValue("");
    await expect(page.getByRole("heading", { name: state.actors[0].name, exact: true })).toBeVisible();
    // A equipe é só desta organização: o organizador da outra não aparece.
    await expect(page.getByRole("heading", { name: state.actors[2].name, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: state.actors[3].name, exact: true })).toHaveCount(0);
    await expect(page.locator("form").filter({ has: email }).getByRole("alert")).toHaveCount(0);
    const screenshot = testInfo.outputPath("equipe-depois.png");
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach("equipe-apos-adicionar", { path: screenshot, contentType: "image/png" });
  } finally { await apiAs(1, "/api/painel/equipe?userId=" + state.actors[0].id, "DELETE"); }
});

test("deve comprar por Pix no checkout e exibir o ingresso após confirmar o pagamento", async ({ page }) => {
  await login(page, 0, "/eventos");
  await page.getByRole("heading", { name: state.fixture.event.title, exact: true }).getByRole("link").click();
  await page.getByRole("button", { name: "Aumentar quantidade deste lote" }).click();
  await page.getByRole("button", { name: "Continuar para o checkout" }).click();
  await expect(page.getByLabel("Nome Completo", { exact: true })).toHaveValue(state.actors[0].name);
  await page.getByRole("button", { name: "Ir para o Pagamento" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Gerar o pagamento deste pedido" }).click();
  await expect(page.getByRole("heading", { name: "Escaneie o QR Code" })).toBeVisible();
  await expect(page.getByLabel("Ou copie o código (Pix Copia e Cola)")).not.toHaveValue("");
  const snapshot = await control("/snapshot");
  const pendingTicket = snapshot.tickets.find((item: { userId: string; status: string }) => item.userId === state.actors[0].id && item.status === "PENDING");
  expect(pendingTicket).toBeTruthy();
  const payment = snapshot.payments.find((item: { id: string }) => item.id === pendingTicket.paymentId);
  expect(payment).toBeTruthy();
  const settled = await control("/webhook", { id: payment.gatewayId, event: "PAYMENT_RECEIVED", status: "RECEIVED" });
  expect(settled.status).toBe(200);
  await page.goto("/meus-ingressos");
  await expect(page.getByText(state.fixture.event.title, { exact: true }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test("deve selecionar o evento antes de validar e recusar QR de outra festa", async ({ page }) => {
  const purchased = await apiAs(0, "/api/checkout", "POST", {
    acceptedTerms: true, paymentMethod: "PIX", tickets: [{ batchId: state.fixture.batch.id, participantName: "Participante da Portaria", participantCpf: state.actors[0].cpf }],
  }, { "Idempotency-Key": crypto.randomUUID() });
  const snapshot = await control("/snapshot");
  const payment = snapshot.payments.find((item: { id: string }) => item.id === purchased.paymentId);
  const settled = await control("/webhook", { id: payment.gatewayId, event: "PAYMENT_RECEIVED", status: "RECEIVED" });
  expect(settled.status).toBe(200);
  const ticket = snapshot.tickets.find((item: { paymentId: string }) => item.paymentId === payment.id);
  await login(page, 2, "/portaria");
  await expect(page.getByRole("button", { name: "Iniciar câmera" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Validar", exact: true })).toBeDisabled();
  // Evento de outra organização não aparece para esta portaria.
  await expect(page.getByRole("combobox").locator(`option[value="${state.fixture.foreignEvent.id}"]`)).toHaveCount(0);
  await page.getByRole("combobox").selectOption(state.fixture.otherEvent.id);
  await page.getByLabel("QR ou código do ingresso").fill(ticket.qrHash);
  await page.getByRole("button", { name: "Validar", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Ingresso inválido para este evento (Válido para: " + state.fixture.event.title + ")");
  await page.getByRole("combobox").selectOption(state.fixture.event.id);
  await page.getByLabel("QR ou código do ingresso").fill(ticket.qrHash);
  await page.getByRole("button", { name: "Validar", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Participante da Portaria");
  await expectNoHorizontalOverflow(page);
});

test("deve reenviar o ingresso pelo comprador e pelo organizador e mostrar a situação do e-mail", async ({ page }, testInfo) => {
  // Nome único por projeto, repetição e nova tentativa: o comprador acumula ingressos entre as execuções.
  const participant = `Participante do Reenvio ${testInfo.project.name} ${testInfo.repeatEachIndex}-${testInfo.retry}`;
  const purchased = await apiAs(0, "/api/checkout", "POST", {
    acceptedTerms: true, paymentMethod: "PIX", tickets: [{ batchId: state.fixture.batch.id, participantName: participant, participantCpf: state.actors[0].cpf }],
  }, { "Idempotency-Key": crypto.randomUUID() });
  const snapshot = await control("/snapshot");
  const payment = snapshot.payments.find((item: { id: string }) => item.id === purchased.paymentId);
  expect((await control("/webhook", { id: payment.gatewayId, event: "PAYMENT_RECEIVED", status: "RECEIVED" })).status).toBe(200);
  const masked = state.actors[0].email.slice(0, 2) + "***@" + state.actors[0].email.split("@")[1];

  // Sem chave do provedor neste ambiente, o envio fica na fila para nova tentativa.
  await login(page, 0, "/eventos");
  await page.goto("/meus-ingressos");
  await page.getByRole("button", { name: "Ver ingresso de " + participant + " para " + state.fixture.event.title }).click();
  await page.getByRole("button", { name: "Reenviar por e-mail" }).click();
  await expect(page.getByRole("status").filter({ hasText: masked })).toContainText("será tentado de novo automaticamente");
  await expectNoHorizontalOverflow(page);

  await page.context().clearCookies();
  await login(page, 1, "/eventos");
  await page.goto("/painel");
  await page.getByRole("link", { name: "Ingressos de " + state.fixture.event.title }).click();
  await expect(page.getByRole("heading", { name: "Ingressos e e-mails" })).toBeVisible();
  await page.getByLabel("Buscar por participante, e-mail do comprador ou código").fill(participant);
  await page.getByRole("button", { name: "Buscar ingressos" }).click();
  const row = page.getByRole("listitem").filter({ hasText: participant });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("comprador " + masked);
  await expect(row).toContainText("Falhou; nova tentativa às");
  await row.getByRole("button", { name: "Reenviar ingresso de " + participant }).click();
  await expect(row.getByRole("status")).toContainText("nova tentativa automática para " + masked);
  await expectNoHorizontalOverflow(page);
});

test("deve aprovar e suspender organizações somente pela administração da plataforma", async ({ page }) => {
  await login(page, 0, "/eventos");
  await expect(page.getByRole("navigation", { name: "Navegação principal" }).getByRole("link", { name: "Administração" })).toHaveCount(0);
  const hidden = await page.goto("/admin");
  expect(hidden?.status()).toBe(404);

  await page.context().clearCookies();
  await login(page, 4, "/eventos");
  await page.getByRole("navigation", { name: "Navegação principal" }).getByRole("link", { name: "Administração" }).click();
  await expect(page.getByRole("heading", { name: "Organizações", level: 1 })).toBeVisible();
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Atlética QA" }) });
  await expect(row).toContainText("Ativa");
  try {
    await row.getByRole("button", { name: "Suspender Atlética QA" }).click();
    await row.getByLabel(/Motivo \(suspensão\)/).fill("Contrato em revisão (QA)");
    await row.getByRole("button", { name: "Confirmar suspensão de Atlética QA" }).click();
    await expect(row.getByRole("status")).toContainText("novas vendas bloqueadas");
    await expect(row).toContainText("Suspensa");
    await expect(row).toContainText("“Contrato em revisão (QA)”");
    await expectNoHorizontalOverflow(page);  } finally {
    const reactivate = row.getByRole("button", { name: "Reativar Atlética QA" });
    if (await reactivate.count()) {
      await reactivate.click();
      await expect(row).toContainText("Ativa");
    }
  }
});

test("deve pedir a conta de organizador pelo site e receber a decisão da administração", async ({ page }) => {
  const name = "Produtora QA " + state.runId;
  async function sendRequest() {
    await page.getByLabel("Nome da organização").fill(name);
    await page.getByLabel("Tipo").selectOption({ label: "Produtor de eventos" });
    await page.getByLabel("CPF ou CNPJ").fill("11.222.333/0001-81");
    await page.getByLabel("Cidade").fill("São Paulo");
    await page.getByLabel("Estado (UF)").selectOption("SP");
    await page.getByLabel("Telefone/WhatsApp").fill("(11) 98765-4321");
    await page.getByRole("button", { name: "Enviar pedido" }).click();
    await expect(page.getByRole("list", { name: "Seus pedidos" }).getByRole("listitem").first()).toContainText("Em análise");
  }
  async function decide(action: "Recusar" | "Aprovar", reason?: string) {
    await page.goto("/admin?status=PENDING");
    const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
    await expect(row.getByLabel("Pedido de " + name)).toContainText("11.222.333/0001-81");
    await expect(row.getByLabel("Pedido de " + name)).toContainText("(11) 98765-4321");
    await row.getByRole("button", { name: action + " " + name }).click();
    if (reason) {
      await row.getByLabel(/Motivo \(recusa\)/).fill(reason);
      await row.getByRole("button", { name: "Confirmar recusa de " + name }).click();
    }
    // Decidido, o pedido sai da lista dos que estão em análise.
    await expect(row).toHaveCount(0);
  }

  await control("/requester-reset", {});
  await login(page, 5, "/eventos");
  await page.getByRole("navigation", { name: "Navegação principal" }).getByRole("link", { name: "Quero vender ingressos" }).click();
  await expect(page.getByRole("heading", { name: "Quero vender ingressos", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Responsável")).toHaveValue("Solicitante QA");
  await sendRequest();
  await expect(page.getByRole("button", { name: "Enviar pedido" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.context().clearCookies();
  await login(page, 4, "/eventos");
  await decide("Recusar", "Falta o contrato social (QA)");

  await page.context().clearCookies();
  await login(page, 5, "/eventos");
  await page.goto("/quero-vender");
  await expect(page.getByRole("list", { name: "Seus pedidos" })).toContainText("Recusado");
  await expect(page.getByRole("list", { name: "Seus pedidos" })).toContainText("Falta o contrato social (QA)");
  await sendRequest();

  await page.context().clearCookies();
  await login(page, 4, "/eventos");
  await decide("Aprovar");

  await page.context().clearCookies();
  await login(page, 5, "/eventos");
  const navigation = page.getByRole("navigation", { name: "Navegação principal" });
  await expect(navigation.getByRole("link", { name: "Gestão" })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Quero vender ingressos" })).toHaveCount(0);
  await page.goto("/quero-vender");
  await page.getByRole("link", { name: "Abrir a Gestão" }).click();
  await expect(page).toHaveURL(state.appUrl + "/painel");
});

test("deve manter as páginas funcionando sob a política de segurança e esconder a sessão dos scripts", async ({ page, context }) => {
  const violations: string[] = [];
  page.on("console", message => { if (/Content Security Policy|violates/i.test(message.text())) violations.push(page.url() + ": " + message.text()); });
  await login(page, 1, "/eventos");
  const session = (await context.cookies()).filter(cookie => cookie.name.startsWith("sb-"));
  expect(session.length).toBeGreaterThan(0);
  expect(session.every(cookie => cookie.httpOnly && cookie.sameSite === "Lax")).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain("sb-");
  for (const route of ["/eventos", "/evento/" + state.fixture.event.slug, "/painel", "/painel/eventos/novo", "/painel/eventos/" + state.fixture.event.id + "/editar", "/portaria", "/meus-ingressos", "/minha-conta", "/perfil", "/ajuda"]) {
    const response = await page.goto(route);
    expect(response?.status(), route).toBeLessThan(400);
    expect(response?.headers()["content-security-policy"], route).toContain("frame-ancestors 'none'");
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);
});

test("deve recusar o login depois de muitas senhas erradas", async ({ page }, testInfo) => {
  // Conta inexistente e única por execução: não bloqueia as identidades das outras jornadas.
  const email = `ninguem-${state.runId}-${testInfo.project.name}-${testInfo.repeatEachIndex}-${testInfo.retry}@ticket-engine.test`;
  await page.goto("/login");
  for (let attempt = 0; attempt < 11; attempt++) {
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await page.getByLabel("Senha", { exact: true }).fill("senha-errada-" + attempt);
    const answered = page.waitForResponse(response => response.request().method() === "POST");
    await page.getByRole("button", { name: "Entrar na plataforma" }).click();
    await answered;
    await expect(page.getByRole("button", { name: "Entrar na plataforma" })).toBeEnabled();
  }
  await expect(page.getByText("Muitas tentativas. Aguarde")).toBeVisible();
  await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(email);
  await expectNoHorizontalOverflow(page);
});

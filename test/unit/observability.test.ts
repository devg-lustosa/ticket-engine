import { afterEach, describe, expect, it } from "vitest";
import { scrubEvent, sentryDsn, sentryOptions } from "@/lib/observability";

describe("alerta de erros", () => {
  const original = process.env.NEXT_PUBLIC_SENTRY_DSN;
  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = original;
  });

  it("fica desligado sem DSN", () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    expect(sentryDsn()).toBeUndefined();
    process.env.NEXT_PUBLIC_SENTRY_DSN = "";
    expect(sentryDsn()).toBeUndefined();
  });

  it("não envia dados pessoais nem desempenho", () => {
    const options = sentryOptions();
    expect(options.sendDefaultPii).toBe(false);
    expect(options.tracesSampleRate).toBe(0);
  });

  it("remove cookies, corpo, consulta, cabeçalhos sensíveis e dados do usuário", () => {
    const event = scrubEvent({
      request: {
        cookies: { sb: "token" },
        data: { cpf: "12345678909" },
        query_string: "email=a@b.com",
        headers: { Authorization: "Bearer x", Cookie: "sb=1", "X-Forwarded-For": "1.2.3.4", "User-Agent": "teste" },
      },
      user: { id: "u1", email: "a@b.com", ip_address: "1.2.3.4" },
    });
    expect(event.request).toEqual({ headers: { "User-Agent": "teste" } });
    expect(event.user).toEqual({ id: "u1" });
  });
});

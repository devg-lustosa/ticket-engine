import { afterEach, describe, expect, it, vi } from "vitest";
import { securityHeaders } from "@/config/security-headers";
import { clientIp, ipNetwork } from "@/lib/client-ip";
import { decodeImage, displayableImage } from "@/lib/images";
import { generateTicketHash } from "@/lib/ticket/hash";
import { cpfOf, emailOf, internalPath, newPasswordError, nicknameOf, personName } from "@/lib/user-input";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
const forwarded = (value: string) => new Headers({ "x-forwarded-for": value });

afterEach(() => vi.unstubAllEnvs());

describe("IP da requisição", () => {
  it("deveIgnorarEnderecosEscritosPeloClienteNoInicioDaLista", () => {
    expect(clientIp(forwarded("1.1.1.1, 203.0.113.7"))).toBe("203.0.113.7");
    expect(clientIp(forwarded("::ffff:127.0.0.1"))).toBe("::ffff:127.0.0.1");
    expect(clientIp(forwarded("não é ip"))).toBeNull();
    expect(clientIp(new Headers())).toBeNull();
  });

  it("deveAgruparIpv6PorBloco64", () => {
    expect(ipNetwork("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipNetwork("2001:0db8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(ipNetwork("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipNetwork("::1")).toBe("0:0:0:0::/64");
    expect(ipNetwork("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipNetwork("203.0.113.7")).toBe("203.0.113.7");
  });
});

describe("imagens", () => {
  it("deveDefinirOTipoPelosBytesENaoPeloDeclarado", () => {
    expect(decodeImage("data:image/jpeg;base64," + PNG)).toMatchObject({ mime: "image/png", extension: "png" });
    const html = Buffer.from("<script>alert(1)</script>").toString("base64");
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>").toString("base64");
    for (const value of ["data:text/html;base64," + html, "data:image/png;base64," + html, "data:image/svg+xml;base64," + svg, "data:image/png;base64,***", "data:image/png;base64,", PNG, "", null, 3, {}]) {
      expect(decodeImage(value)).toBeNull();
    }
  });

  it("deveAceitarSomenteEnderecosQueAPaginaConsegueMostrar", () => {
    for (const value of ["/capas/festa.png", "https://images.unsplash.com/photo-1?w=800&q=80", "https://lh3.googleusercontent.com/a/foto=s96-c", "data:image/png;base64," + PNG]) {
      expect(displayableImage(value)).toBe(value);
    }
    for (const value of ["/capa.png?x=1", "//outro.test/x.png", "/../segredo", "/\\outro.test", "https://outro.test/x.png", "http://images.unsplash.com/x", "https://images.unsplash.com.outro.test/x",
      "https://usuario@images.unsplash.com/x", "javascript:alert(1)", "data:image/svg+xml;base64," + PNG, "capa.png", "", null, undefined, 1]) {
      expect(displayableImage(value)).toBeNull();
    }
  });

  it("deveAceitarFotosDoSupabaseConfigurado", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://projeto.supabase.co");
    expect(displayableImage("http://127.0.0.1:54321/storage/v1/object/public/avatars/a.png")).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    expect(displayableImage("http://127.0.0.1:54321/storage/v1/object/public/avatars/a.png")).not.toBeNull();
  });
});

describe("campos digitados", () => {
  it("deveNormalizarERecusarTextoSuspeito", () => {
    expect(personName("  Maria   da Silva ")).toBe("Maria da Silva");
    for (const value of ["A", "x".repeat(121), "Maria\u202Eavlis", "a\u0000b", null, 3, ["Maria"]]) expect(personName(value)).toBeNull();
    expect(nicknameOf("Admin")).toBe("admin");
    for (const value of ["ab", "a".repeat(21), "com espaço", "аdmin", null, {}]) expect(nicknameOf(value)).toBeNull();
    expect(cpfOf("529.982.247-25")).toBe("52998224725");
    for (const value of ["11111111111", "123", 52998224725, null]) expect(cpfOf(value)).toBeNull();
    expect(emailOf(" Pessoa@Exemplo.COM ")).toBe("pessoa@exemplo.com");
    for (const value of ["sem-arroba", "a b@c.d", "x".repeat(250) + "@a.bc", null]) expect(emailOf(value)).toBeNull();
    expect(newPasswordError("12345678")).toBeNull();
    for (const value of ["1234567", "x".repeat(73), undefined, 12345678]) expect(newPasswordError(value)).toBeTruthy();
  });

  it("deveManterODestinoDoLoginDentroDoSite", () => {
    const origin = "https://site.test";
    expect(internalPath("/atualizar-senha?x=1", origin)).toBe("/atualizar-senha?x=1");
    for (const value of ["@outro.test", ".outro.test", "//outro.test", "/\\outro.test", "/\t/outro.test", "https://outro.test", "", null]) {
      expect(new URL(internalPath(value, origin), origin).origin).toBe(origin);
    }
    expect(internalPath("/\t/outro.test", origin)).toBe("/");
  });
});

describe("cabeçalhos", () => {
  const header = (env: Parameters<typeof securityHeaders>[0], name: string) => securityHeaders(env).find(item => item.key === name)?.value;

  it("deveBloquearMoldurasPluginsEScriptsDeOutrosSites", () => {
    const env = { NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://site.test", NEXT_PUBLIC_SUPABASE_URL: "https://projeto.supabase.co" };
    const csp = header(env, "Content-Security-Policy")!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("script-src 'self' 'unsafe-inline';");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("form-action 'self' https://projeto.supabase.co https://accounts.google.com");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(header(env, "Strict-Transport-Security")).toBe("max-age=63072000");
    expect(header(env, "X-Content-Type-Options")).toBe("nosniff");
    expect(header(env, "Permissions-Policy")).toContain("camera=(self)");
  });

  it("naoDeveForcarHttpsNoAmbienteLocal", () => {
    const env = { NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "http://localhost:3101", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" };
    expect(header(env, "Strict-Transport-Security")).toBeUndefined();
    expect(header(env, "Content-Security-Policy")).not.toContain("upgrade-insecure-requests");
    expect(header(env, "Content-Security-Policy")).toContain("http://127.0.0.1:*");
  });
});

it("deveRecusarSegredoDeExemploNaEmissaoEmProducao", () => {
  vi.stubEnv("NODE_ENV", "production");
  for (const value of ["", "curto", "change-me-to-a-random-64-char-string"]) {
    vi.stubEnv("TICKET_SECRET_HASH", value);
    expect(() => generateTicketHash("a", "b", "c")).toThrow("TICKET_SECRET_HASH");
  }
  vi.stubEnv("TICKET_SECRET_HASH", "x".repeat(32));
  expect(generateTicketHash("a", "b", "c")).toMatch(/^[\da-f]+$/);
});

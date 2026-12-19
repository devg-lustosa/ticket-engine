import { imageHosts } from "./image-hosts";

type Env = Partial<Record<"NODE_ENV" | "NEXT_PUBLIC_SITE_URL" | "NEXT_PUBLIC_SUPABASE_URL" | "NEXT_PUBLIC_SENTRY_DSN", string>>;

function origin(value?: string) {
  try { return value ? new URL(value).origin : null; } catch { return null; }
}

/**
 * Cabeçalhos de segurança de todas as respostas (TE-14).
 * Os scripts usam 'unsafe-inline': um nonce por requisição impediria o cache estático das páginas
 * de evento. A política ainda barra scripts de outros sites, molduras, plugins e envio de formulário para fora.
 */
export function securityHeaders(env: Env = process.env as Env) {
  const dev = env.NODE_ENV === "development";
  const https = origin(env.NEXT_PUBLIC_SITE_URL)?.startsWith("https:") ?? false;
  const supabase = origin(env.NEXT_PUBLIC_SUPABASE_URL);
  const sentry = origin(env.NEXT_PUBLIC_SENTRY_DSN);
  const images = imageHosts(env.NEXT_PUBLIC_SUPABASE_URL).map(host => host.protocol + "://" + host.hostname + (host.protocol === "http" ? ":*" : ""));
  const policy: Record<string, (string | null | false)[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", dev && "'unsafe-eval'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...images, "https://*.mapbox.com", "https://www.transparenttextures.com"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", "https://*.mapbox.com", sentry, dev && "ws:"],
    "media-src": ["'self'", "blob:"],
    // O mapa (Mapbox) roda em um worker criado a partir de blob.
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    // "Continuar com Google" é um formulário que redireciona para o Supabase e depois para o Google.
    "form-action": ["'self'", supabase, "https://accounts.google.com"],
  };
  const csp = Object.entries(policy).map(([name, values]) => [name, ...values.filter(Boolean)].join(" "));
  if (https) csp.push("upgrade-insecure-requests");
  return [
    { key: "Content-Security-Policy", value: csp.join("; ") },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // A câmera é usada pela portaria; o resto não é usado pelo site.
    { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    ...(https ? [{ key: "Strict-Transport-Security", value: "max-age=63072000" }] : []),
  ];
}
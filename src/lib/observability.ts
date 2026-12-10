/**
 * Configuração compartilhada do alerta de erros (Sentry).
 * Sem NEXT_PUBLIC_SENTRY_DSN, nada é carregado nem enviado.
 */

type SentryEvent = {
  request?: { cookies?: unknown; data?: unknown; query_string?: unknown; headers?: Record<string, string> };
  user?: Record<string, unknown>;
};

const SENSITIVE_HEADERS = ["authorization", "cookie", "x-forwarded-for", "x-real-ip", "asaas-access-token"];

export function sentryDsn() {
  return process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;
}

/** Remove dados pessoais e credenciais antes de o erro sair do servidor ou do navegador. */
export function scrubEvent<T extends SentryEvent>(event: T): T {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    if (event.request.headers) {
      for (const name of Object.keys(event.request.headers)) {
        if (SENSITIVE_HEADERS.includes(name.toLowerCase())) delete event.request.headers[name];
      }
    }
  }
  if (event.user) event.user = event.user.id ? { id: event.user.id } : {};
  return event;
}

export function sentryOptions() {
  return {
    dsn: sentryDsn(),
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    sendDefaultPii: false,
    // Só erros: rastreamento de desempenho fica desligado para caber no plano gratuito.
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
  };
}

import { sentryOptions } from "@/lib/observability";

// NEXT_PUBLIC_* é fixado no build: sem DSN, o Sentry nem entra no pacote do navegador.
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  import("@sentry/nextjs")
    .then((Sentry) => Sentry.init(sentryOptions()))
    .catch(() => undefined);
}

import type { Instrumentation } from "next";
import { sentryDsn, sentryOptions } from "@/lib/observability";

export async function register() {
  if (!sentryDsn()) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.init(sentryOptions());
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (!sentryDsn()) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.captureRequestError(error, request, context);
};

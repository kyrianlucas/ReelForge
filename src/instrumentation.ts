import * as Sentry from "@sentry/nextjs";
import { monitoringOptions } from "@/lib/monitoring";

/** Next.js runs this once when the server starts. */
export function register() {
  Sentry.init(monitoringOptions);
}

/** Next.js calls this for every error we didn't catch ourselves. */
export const onRequestError = Sentry.captureRequestError;

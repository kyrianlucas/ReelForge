import * as Sentry from "@sentry/nextjs";
import { monitoringOptions } from "@/lib/monitoring";

// Runs in the browser before the page starts, so errors there are reported too.
Sentry.init(monitoringOptions);

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

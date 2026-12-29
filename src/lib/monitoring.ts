import type { ErrorEvent } from "@sentry/nextjs";

/** Removes emails, keys, tokens and the end of web addresses, where secrets hide. */
export function hidePrivate(text: string): string {
  return text
    .replace(/(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, "$1")
    .replace(/[^\s@<>"'()=:,;]+@[^\s@<>"'(),;]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b(?:sk|rk|pk|whsec|sb_secret|sb_publishable)[-_][\w-]{6,}/g, "[key]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [token]");
}

const withoutQuery = (address: string) => address.replace(/[?#].*/s, "");

/** Keeps what is needed to find a bug, and nothing about the person who met it. */
export function cleanEvent(event: ErrorEvent): ErrorEvent {
  const problem = typeof event.extra?.problem === "string" ? { problem: hidePrivate(event.extra.problem) } : undefined;
  const page = event.contexts?.nextjs;
  const id = typeof event.extra?.id === "string" ? { id: hidePrivate(event.extra.id) } : undefined;
  return {
    ...event,
    message: event.message && hidePrivate(event.message),
    exception: event.exception && {
      values: event.exception.values?.map((exception) => ({
        ...exception,
        value: exception.value && hidePrivate(exception.value),
      })),
    },
    request: event.request?.url
      ? { method: event.request.method, url: withoutQuery(event.request.url) }
      : undefined,
    // Next.js adds the full address of the page here. The part after "?" can hold a login link's secret.
    contexts: {
      ...event.contexts,
      ...(page && { nextjs: { ...page, request_path: withoutQuery(String(page.request_path ?? "")) } }),
    },
    extra: { ...problem, ...id },
    user: undefined,
    breadcrumbs: undefined,
    server_name: undefined,
  };
}

/** The same settings for our server and for the browser. Without a DSN, nothing is sent. */
export const monitoringOptions = {
  // The one setting browsers may see: it can only be used to send errors, not to read them.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN || undefined,
  environment: process.env.NODE_ENV,
  // Everything that could carry prompts, emails or cookies stays off.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    databaseQueryData: false,
    stackFrameVariables: false,
  },
  maxBreadcrumbs: 0,
  // Sentry would also count every page view. We only want to hear about errors.
  integrations: <T extends { name: string }>(defaults: T[]) => defaults.filter(({ name }) => name !== "BrowserSession"),
  beforeSend: cleanEvent,
};

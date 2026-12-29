import "server-only";
import { captureException, flush } from "@sentry/nextjs";
import { after } from "next/server";

/**
 * For problems we survive: writes them to the server log and to error monitoring.
 * Errors we don't catch are reported by src/instrumentation.ts.
 * `problem` should always be the same text, so equal problems are grouped together.
 */
export function reportProblem(problem: string, cause: unknown, id?: string) {
  console.error(id ? `${problem} (${id}):` : `${problem}:`, cause);
  // Text from another service could repeat a user's prompt, so it stays in our own log.
  captureException(cause instanceof Error ? cause : new Error(problem), { extra: { problem, id } });
  try {
    // Vercel stops the server right after the answer, so ask it to wait for the report.
    after(() => flush(2000));
  } catch {
    // Not inside a request, for example in a test.
  }
}

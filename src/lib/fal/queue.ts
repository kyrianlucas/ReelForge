import "server-only";
import { ApiError, createFalClient } from "@fal-ai/client";
import { falEnv } from "@/lib/env";
import { readResult, type FinishedJob } from "./payloads";

export type SendResult =
  | { outcome: "accepted"; requestId: string }
  /** fal said no, so nothing is running and nothing will be billed. */
  | { outcome: "refused"; detail: string }
  /** We got no clear answer. The job MAY be running, so don't return credits yet. */
  | { outcome: "unknown"; detail: string };

export type JobState = { state: "running" } | FinishedJob;

type FalJob = { fal_endpoint: string; fal_request_id: string; kind: "image" | "video" };

/**
 * Sends a job exactly once.
 *
 * This is the one call that doesn't use fal's client: that client resends by
 * itself when a connection drops, and every resend could be a second paid job.
 */
export async function sendJob(endpoint: string, input: object, webhookUrl: string | null): Promise<SendResult> {
  const { FAL_KEY, FAL_QUEUE_URL } = falEnv();
  try {
    const query = webhookUrl ? `?${new URLSearchParams({ fal_webhook: webhookUrl })}` : "";
    const response = await fetch(`${FAL_QUEUE_URL}/${endpoint}${query}`, {
      method: "POST",
      headers: {
        Authorization: `Key ${FAL_KEY}`,
        "Content-Type": "application/json",
        // Ask fal to drop the job if it hasn't started within 10 minutes. That is
        // before we call it stuck, so we don't pay for a job we already gave up on.
        "X-Fal-Request-Start-Timeout": "600",
        // We keep our own copy, so fal can delete theirs after a day.
        "X-Fal-Object-Lifecycle-Preference": JSON.stringify({ expiration_duration_seconds: 86_400 }),
      },
      body: JSON.stringify(input),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    if (response.ok) {
      const requestId = (JSON.parse(text) as { request_id?: unknown }).request_id;
      if (typeof requestId === "string" && requestId) return { outcome: "accepted", requestId };
      return { outcome: "unknown", detail: "fal answered without a request id" };
    }
    const detail = `fal answered ${response.status}: ${text.slice(0, 500)}`;
    // 408 means a timeout along the way, so it isn't a clear "no".
    const clearNo = response.status >= 400 && response.status < 500 && response.status !== 408;
    return { outcome: clearNo ? "refused" : "unknown", detail };
  } catch (error) {
    return { outcome: "unknown", detail: String(error) };
  }
}

function client() {
  const { FAL_KEY, FAL_QUEUE_URL } = falEnv();
  return createFalClient({
    credentials: FAL_KEY,
    requestMiddleware: async (request) => ({
      ...request,
      url: request.url.replace("https://queue.fal.run", FAL_QUEUE_URL),
    }),
  });
}

/** Asks fal what really happened. Throws if fal can't be reached. */
export async function checkJob(job: FalJob): Promise<JobState> {
  const options = { requestId: job.fal_request_id, abortSignal: AbortSignal.timeout(10_000) };
  try {
    const status = await client().queue.status(job.fal_endpoint, options);
    if (status.status !== "COMPLETED") return { state: "running" };
    const { error } = status as { error?: string };
    if (error) return { state: "failed", detail: error };

    const { data } = await client().queue.result(job.fal_endpoint, options);
    return readResult(job.kind, data) ?? { state: "failed", detail: "fal returned no usable file" };
  } catch (error) {
    // A 404 or 422 is an answer: the job doesn't exist or didn't work.
    if (error instanceof ApiError && [400, 404, 422].includes(error.status)) {
      return { state: "failed", detail: `fal answered ${error.status}: ${error.message}` };
    }
    throw error;
  }
}

/** Asks fal to stop. Returns false if the job had already finished. */
export async function cancelJob(job: FalJob): Promise<boolean> {
  try {
    await client().queue.cancel(job.fal_endpoint, {
      requestId: job.fal_request_id,
      abortSignal: AbortSignal.timeout(10_000),
    });
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) return false;
    if (error instanceof ApiError && error.status === 404) return true;
    throw error;
  }
}

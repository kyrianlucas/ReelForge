import "server-only";
import { falEnv } from "@/lib/env";
import type { Category } from "@/lib/content-filter";
import { buildInput, type FinishedJob } from "@/lib/fal/payloads";
import { cancelJob, checkJob, sendJob } from "@/lib/fal/queue";
import { download, prepareFile, UnusableFile, type PreparedFile } from "@/lib/media";
import { checkPictures, logBlocked, reviewPrompt } from "@/lib/moderation";
import { saveFiles } from "@/lib/storage";
import { createAdminClient } from "@/lib/supabase/admin";

export type NewGeneration = {
  id: string;
  userId: string;
  modelId: string;
  prompt: string;
  seconds: number | null;
  aspectRatio: string;
  expectedCredits: number;
};

export type StartAnswer =
  | "started"
  | "already_started"
  | "price_changed"
  | "unavailable"
  | "insufficient_credits"
  | "account_suspended"
  | "paused"
  | "too_fast"
  | "daily_limit"
  /** fal said no straight away. The credits are already back. */
  | "refused";

async function callDatabase<T = string>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await createAdminClient().rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data as T;
}

type RequestAnswer = { answer: StartAnswer; blocked?: undefined } | { answer?: undefined; blocked: Category };

/** The front door: checks the limits, then the prompt, and only then starts the job. */
export async function requestGeneration(job: NewGeneration): Promise<RequestAnswer> {
  const allowed = await callDatabase<StartAnswer | "ok">("check_generation_allowed", { p_user_id: job.userId });
  if (allowed !== "ok") return { answer: allowed };
  const review = await reviewPrompt(job.userId, job.prompt);
  if (!review.allowed) return { blocked: review.category };
  return { answer: await startGeneration(job) };
}

/** Reserves the credits, then sends the job. The prompt must already be checked. */
export async function startGeneration(job: NewGeneration): Promise<StartAnswer> {
  const { SITE_URL } = falEnv(); // stop before touching credits if fal isn't set up
  const answer = await callDatabase<StartAnswer>("start_generation", {
    p_user_id: job.userId,
    p_id: job.id,
    p_model_id: job.modelId,
    p_prompt: job.prompt,
    p_seconds: job.seconds,
    p_aspect_ratio: job.aspectRatio,
    p_expected_credits: job.expectedCredits,
  });
  if (answer !== "started") return answer;

  const { data, error } = await createAdminClient()
    .from("generations")
    .select("webhook_token, models(fal_endpoint)")
    .eq("id", job.id)
    .single<{ webhook_token: string; models: { fal_endpoint: string } }>();
  // From here on, an error only delays things: the stuck-job check returns the credits.
  if (error) throw new Error(`Could not read generation ${job.id}: ${error.message}`);

  const webhook = new URLSearchParams({ generation: job.id, token: data.webhook_token });
  const sent = await sendJob(
    data.models.fal_endpoint,
    buildInput(job.modelId, job),
    `${SITE_URL}/api/webhooks/fal?${webhook}`,
  );

  if (sent.outcome === "accepted") {
    await callDatabase("mark_generation_sent", { p_id: job.id, p_request_id: sent.requestId });
  } else if (sent.outcome === "refused") {
    console.error(`Generation ${job.id} was refused:`, sent.detail);
    await fail(job.id, "rejected", sent.detail);
    return "refused";
  } else {
    // It may be running. Its webhook will tell us, or the stuck-job check will.
    console.error(`Generation ${job.id} got no clear answer:`, sent.detail);
  }
  return "started";
}

const fail = (id: string, failure: "rejected" | "failed" | "timed_out" | "blocked", detail: string) =>
  callDatabase("fail_generation", { p_id: id, p_failure: failure, p_detail: detail });

/** Records how a job ended. Safe to repeat. */
async function settle(job: OpenJob, result: FinishedJob): Promise<string> {
  if (result.state === "failed") return fail(job.id, "failed", result.detail);

  const { data: take, error } = await createAdminClient()
    .from("generations")
    .select("user_id, prompt, status")
    .eq("id", job.id)
    .single<{ user_id: string; prompt: string; status: string }>();
  if (error) throw new Error(`Could not read generation ${job.id}: ${error.message}`);

  /** The result isn't allowed: return the credits, and log it once. */
  const block = async (category: Category, detail: string) => {
    const answer = await fail(job.id, "blocked", detail);
    if (answer === "failed") await logBlocked(take.user_id, "result", category, "ai", take.prompt);
    return answer;
  };
  const complete = (filePath: string | null, previewPath: string | null) =>
    callDatabase("complete_generation", { p_id: job.id, p_file_path: filePath, p_preview_path: previewPath });

  if (result.state === "blocked") return block("sexual", result.detail);
  // Already settled, so don't fetch the file again. The database notes a late result.
  if (take.status === "succeeded" || take.status === "failed") return complete(null, null);

  // Look at the file, then save it, and only then charge. If a step can't be done
  // right now it throws, and the job is tried again later.
  let file: PreparedFile;
  try {
    file = await prepareFile(job.kind, await download(result.url));
  } catch (error) {
    if (error instanceof UnusableFile) return fail(job.id, "failed", error.message);
    throw error;
  }
  const check = await checkPictures(file.frames);
  if (!check.allowed) return block(check.category, "Marked by the AI content check");
  const { filePath, previewPath } = await saveFiles(take.user_id, job.id, file);
  return complete(filePath, previewPath);
}

export type FalReport = { requestId: string; result: FinishedJob | null };
export type OpenJob = { id: string; fal_request_id: string | null; fal_endpoint: string; kind: "image" | "video" };

/** Finds the job a webhook is about. The token proves the address came from us. */
export async function findJobForWebhook(id: string, token: string): Promise<OpenJob | null> {
  const { data, error } = await createAdminClient()
    .from("generations")
    .select("id, fal_request_id, models(fal_endpoint, kind)")
    .eq("id", id)
    .eq("webhook_token", token)
    .maybeSingle<{ id: string; fal_request_id: string | null; models: Pick<OpenJob, "fal_endpoint" | "kind"> }>();
  if (error) throw new Error(`Could not look up generation ${id}: ${error.message}`);
  return data && { id: data.id, fal_request_id: data.fal_request_id, ...data.models };
}

/** Acts on a webhook whose signature and token are ALREADY checked. */
export async function applyReport(job: OpenJob, { requestId, result }: FalReport): Promise<string> {
  // The webhook can beat fal's answer to our own request, so note the id here too.
  if (!job.fal_request_id) await callDatabase("mark_generation_sent", { p_id: job.id, p_request_id: requestId });
  // A large result can be missing from the message. Then ask fal for it.
  const final = result ?? (await checkJob({ ...job, fal_request_id: requestId }));
  if (final.state === "running") throw new Error(`fal reported ${requestId} as done, but it is still running`);
  return settle(job, final);
}

/** Finds jobs that have waited too long and settles each one. */
export async function settleStuckJobs(): Promise<Record<string, string>> {
  const jobs = await callDatabase<OpenJob[]>("get_stuck_generations");
  const answers = await Promise.all(
    jobs.map(async (job) => {
      try {
        return [job.id, await settleStuckJob(job)];
      } catch (error) {
        // Leave it for the next round. The database's own safety net is the last resort.
        console.error(`Stuck generation ${job.id} could not be checked:`, error);
        return [job.id, "try_again"];
      }
    }),
  );
  return Object.fromEntries(answers);
}

async function settleStuckJob(job: OpenJob): Promise<string> {
  if (!job.fal_request_id) return fail(job.id, "timed_out", "fal never confirmed the job");
  const falJob = { ...job, fal_request_id: job.fal_request_id };

  let result = await checkJob(falJob);
  if (result.state === "running") {
    // Cancel BEFORE returning credits, so we don't pay for work nobody will get.
    if (await cancelJob(falJob)) return fail(job.id, "timed_out", "Still running after the time limit");
    result = await checkJob(falJob); // it finished at the last moment
    if (result.state === "running") throw new Error("fal says the job is both finished and running");
  }
  return settle(job, result);
}

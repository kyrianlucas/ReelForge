import { createHash, timingSafeEqual } from "node:crypto";
import { sendAlerts } from "@/lib/alerts";
import { jobsEnv } from "@/lib/env";
import { collectFinishedJobs, settleStuckJobs } from "@/lib/generation-flow";
import { reportProblem } from "@/lib/report";
import { deleteOldFiles } from "@/lib/storage";
import { collectStripeFees } from "@/lib/stripe-fees";

export const maxDuration = 60;

const hash = (value: string) => createHash("sha256").update(value).digest();

/** The database's timer calls this every minute while there is something to do. */
export async function POST(request: Request) {
  const given = request.headers.get("authorization") ?? "";
  // Compares in constant time, so response speed gives no hints about the password.
  if (!timingSafeEqual(hash(given), hash(`Bearer ${jobsEnv().CRON_SECRET}`))) {
    return Response.json({ error: "Not allowed" }, { status: 401 });
  }

  // Used on a developer's computer, by "npm run fal:collect".
  if (new URL(request.url).searchParams.has("collect")) {
    return Response.json({ collected: await collectFinishedJobs() });
  }

  // Side by side, so a problem with email never delays returning credits.
  const tasks = await Promise.allSettled([settleStuckJobs(), sendAlerts(), deleteOldFiles(), collectStripeFees()]);
  const [settled, alertsSent, filesDeleted, feesCollected] = tasks;
  for (const task of tasks) {
    if (task.status === "rejected") reportProblem("Background work failed", task.reason);
  }
  const ok = tasks.every(({ status }) => status === "fulfilled");
  return Response.json(
    {
      settled: settled.status === "fulfilled" ? settled.value : null,
      alertsSent: alertsSent.status === "fulfilled" ? alertsSent.value : null,
      filesDeleted: filesDeleted.status === "fulfilled" ? filesDeleted.value : null,
      feesCollected: feesCollected.status === "fulfilled" ? feesCollected.value : null,
    },
    { status: ok ? 200 : 500 },
  );
}

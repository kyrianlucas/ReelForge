import { createHash, timingSafeEqual } from "node:crypto";
import { sendAlerts } from "@/lib/alerts";
import { jobsEnv } from "@/lib/env";
import { settleStuckJobs } from "@/lib/generation-flow";

export const maxDuration = 60;

const hash = (value: string) => createHash("sha256").update(value).digest();

/** The database's timer calls this every minute while there is something to do. */
export async function POST(request: Request) {
  const given = request.headers.get("authorization") ?? "";
  // Compares in constant time, so response speed gives no hints about the password.
  if (!timingSafeEqual(hash(given), hash(`Bearer ${jobsEnv().CRON_SECRET}`))) {
    return Response.json({ error: "Not allowed" }, { status: 401 });
  }

  // Side by side, so a problem with email never delays returning credits.
  const [settled, alertsSent] = await Promise.allSettled([settleStuckJobs(), sendAlerts()]);
  for (const task of [settled, alertsSent]) {
    if (task.status === "rejected") console.error("Background work failed:", task.reason);
  }
  const ok = settled.status === "fulfilled" && alertsSent.status === "fulfilled";
  return Response.json(
    {
      settled: settled.status === "fulfilled" ? settled.value : null,
      alertsSent: alertsSent.status === "fulfilled" ? alertsSent.value : null,
    },
    { status: ok ? 200 : 500 },
  );
}

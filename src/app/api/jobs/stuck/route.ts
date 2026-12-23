import { createHash, timingSafeEqual } from "node:crypto";
import { jobsEnv } from "@/lib/env";
import { settleStuckJobs } from "@/lib/generation-flow";

export const maxDuration = 60;

const hash = (value: string) => createHash("sha256").update(value).digest();

/** The database's timer calls this every minute while there are stuck jobs. */
export async function POST(request: Request) {
  const given = request.headers.get("authorization") ?? "";
  // Compares in constant time, so response speed gives no hints about the password.
  if (!timingSafeEqual(hash(given), hash(`Bearer ${jobsEnv().CRON_SECRET}`))) {
    return Response.json({ error: "Not allowed" }, { status: 401 });
  }
  try {
    return Response.json({ settled: await settleStuckJobs() });
  } catch (error) {
    console.error("Stuck-job check failed:", error);
    return Response.json({ error: "Check failed" }, { status: 500 });
  }
}

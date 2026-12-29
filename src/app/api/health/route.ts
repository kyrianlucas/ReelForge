import { createAdminClient } from "@/lib/supabase/admin";
import { reportProblem } from "@/lib/report";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

const KEEP_MS = 20_000;
let last: { at: number; problems: string[] } | undefined;

/**
 * An uptime service opens this address every few minutes and emails the owner when
 * it doesn't answer 200. It also fails when background work has silently stopped.
 */
export async function GET() {
  // Anyone can open this, so remember the answer for a moment to spare the database.
  if (!last || Date.now() - last.at > KEEP_MS) last = { at: Date.now(), problems: await findProblems() };
  const isHealthy = last.problems.length === 0;
  return Response.json(
    { ok: isHealthy, problems: last.problems },
    { status: isHealthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

async function findProblems(): Promise<string[]> {
  try {
    const { data, error } = await createAdminClient()
      .rpc("find_problems")
      .abortSignal(AbortSignal.timeout(4000));
    if (error) throw new Error(`find_problems: ${error.message}`);
    return data as string[];
  } catch (error) {
    reportProblem("The health check failed", error);
    return ["database"];
  }
}

import { z } from "zod";
import { findResultUrl } from "@/lib/fal/payloads";
import { isSignedByFal } from "@/lib/fal/signature";
import { applyReport, findJobForWebhook, type FalReport } from "@/lib/generation-flow";

export const maxDuration = 60;

const addressSchema = z.object({ generation: z.uuid(), token: z.uuid() });
const messageSchema = z.object({
  request_id: z.string().min(1),
  status: z.enum(["OK", "ERROR"]),
  payload: z.unknown(),
  error: z.string().nullish(),
});

/**
 * fal calls this address when a job ends. A message must pass three checks:
 * fal's signature, our secret token for that job, and fal's id for that job.
 * The signature alone isn't enough, because fal signs messages for all its customers.
 */
export async function POST(request: Request) {
  const body = await request.text();
  try {
    if (!(await isSignedByFal(request.headers, body))) {
      return Response.json({ error: "Invalid signature" }, { status: 401 });
    }

    const address = addressSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    const message = messageSchema.safeParse(JSON.parse(body));
    if (!address.success || !message.success) return Response.json({ error: "Unexpected message" }, { status: 400 });

    const { request_id: requestId, status, payload, error } = message.data;
    const job = await findJobForWebhook(address.data.generation, address.data.token);
    if (!job || (job.fal_request_id && job.fal_request_id !== requestId)) {
      return Response.json({ error: "Unknown job" }, { status: 404 });
    }

    let result: FalReport["result"];
    if (status === "ERROR") {
      result = { state: "failed", detail: error ?? "fal reported an error" };
    } else {
      const url = findResultUrl(job.kind, payload);
      result = url ? { state: "succeeded", url } : null;
    }
    return Response.json({ result: await applyReport(job, { requestId, result }) });
  } catch (error) {
    console.error("fal webhook failed:", error);
    return Response.json({ error: "Not processed, please retry" }, { status: 500 });
  }
}

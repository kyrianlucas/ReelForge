import "server-only";
import { createHash, createPublicKey, verify, type JsonWebKeyInput, type KeyObject } from "node:crypto";
import { falEnv } from "@/lib/env";

const MAX_AGE_SECONDS = 5 * 60;
const KEEP_KEYS_MS = 12 * 60 * 60 * 1000;
const MIN_REFETCH_MS = 60 * 1000;

let cache: { url: string; keys: KeyObject[]; fetchedAt: number } | undefined;

/** fal's public keys. They can check a signature, but can't create one. */
async function getKeys(maxAge: number): Promise<KeyObject[]> {
  const { FAL_JWKS_URL: url } = falEnv();
  if (cache?.url === url && Date.now() - cache.fetchedAt < maxAge) return cache.keys;
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load fal's public keys: ${response.status}`);
  const { keys } = (await response.json()) as { keys: JsonWebKeyInput["key"][] };
  cache = { url, keys: keys.map((key) => createPublicKey({ key, format: "jwk" })), fetchedAt: Date.now() };
  return cache.keys;
}

/** Did fal write this message, unchanged, within the last five minutes? */
export async function isSignedByFal(headers: Headers, body: string): Promise<boolean> {
  const requestId = headers.get("x-fal-webhook-request-id");
  const userId = headers.get("x-fal-webhook-user-id");
  const timestamp = headers.get("x-fal-webhook-timestamp");
  const signature = headers.get("x-fal-webhook-signature");
  if (!requestId || !userId || !timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_AGE_SECONDS) return false;
  if (!/^[0-9a-f]{128}$/i.test(signature)) return false;

  const bodyHash = createHash("sha256").update(body).digest("hex");
  const message = Buffer.from([requestId, userId, timestamp, bodyHash].join("\n"));
  const matches = (key: KeyObject) => verify(null, message, key, Buffer.from(signature, "hex"));

  if ((await getKeys(KEEP_KEYS_MS)).some(matches)) return true;
  // fal may have changed its keys. Look again, but at most once a minute, so
  // fake messages can't make us flood fal with requests.
  return (await getKeys(MIN_REFETCH_MS)).some(matches);
}

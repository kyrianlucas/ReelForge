import "server-only";
import { parseEnv, type Env } from "./env-schema";

let cached: Env | undefined;

/** Settings from .env, checked once on first use. Server only. */
export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

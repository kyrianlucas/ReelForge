import "server-only";
import { parseAdminEnv, parseCheckoutEnv, parseEnv, parseFalEnv, parseJobsEnv, parseWebhookEnv } from "./env-schema";

// Settings from .env. Server only: importing this file in browser code fails the build.
export const env = () => parseEnv(process.env);
export const adminEnv = () => parseAdminEnv(process.env);
export const checkoutEnv = () => parseCheckoutEnv(process.env);
export const webhookEnv = () => parseWebhookEnv(process.env);
export const falEnv = () => parseFalEnv(process.env);
export const jobsEnv = () => parseJobsEnv(process.env);

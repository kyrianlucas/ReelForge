"use client";

import { useRefreshWhile } from "./use-refresh-while";

/** Keeps the reel up to date while takes are being made. Give it a new `key` per set of open takes. */
export function TakesRefresher() {
  useRefreshWhile(true, 3000, 400);
  return null;
}

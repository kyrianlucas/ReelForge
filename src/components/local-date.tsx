"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const format = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString("en-CA", { dateStyle: "medium", timeZone });

/** A date in the visitor's own time zone. The server doesn't know it, so it sends UTC first. */
export function LocalDate({ iso }: { iso: string }) {
  const text = useSyncExternalStore(
    subscribe,
    () => format(iso),
    () => format(iso, "UTC"),
  );
  return <time dateTime={iso}>{text}</time>;
}

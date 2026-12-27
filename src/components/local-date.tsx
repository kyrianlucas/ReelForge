"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const format = (iso: string, withTime: boolean, timeZone?: string) =>
  new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: withTime ? "short" : undefined, timeZone });

/** A date in the visitor's own time zone. The server doesn't know it, so it sends UTC first. */
export function LocalDate({ iso, withTime = false }: { iso: string; withTime?: boolean }) {
  const text = useSyncExternalStore(
    subscribe,
    () => format(iso, withTime),
    () => format(iso, withTime, "UTC"),
  );
  return <time dateTime={iso}>{text}</time>;
}

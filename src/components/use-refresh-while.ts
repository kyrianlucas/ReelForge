"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Reloads the page's data every few seconds while `active`. Returns false once it has given up. */
export function useRefreshWhile(active: boolean, everyMs: number, maxChecks: number): boolean {
  const router = useRouter();
  const [checks, setChecks] = useState(0);
  const waiting = active && checks < maxChecks;

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setChecks(checks + 1);
      router.refresh();
    }, everyMs);
    return () => clearTimeout(timer);
  }, [waiting, checks, everyMs, router]);

  return waiting;
}

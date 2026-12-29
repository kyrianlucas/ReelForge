"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, string>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

/** Cloudflare's robot check. It adds a hidden "cf-turnstile-response" field to the form around it. */
export function HumanCheck({ siteKey }: { siteKey: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [isReady, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);

  useEffect(() => {
    const { turnstile } = window;
    if (!isReady || !turnstile || !box.current) return;
    const form = box.current.closest("form");
    const id = turnstile.render(box.current, { sitekey: siteKey, theme: "dark", size: "flexible" });
    // React resets the form after each answer. A check works only once, so get a new one.
    const renew = () => turnstile.reset(id);
    form?.addEventListener("reset", renew);
    return () => {
      form?.removeEventListener("reset", renew);
      turnstile.remove(id);
    };
  }, [isReady, siteKey]);

  return (
    <>
      <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit" onReady={onReady} />
      <div ref={box} className="min-h-[65px]" />
    </>
  );
}

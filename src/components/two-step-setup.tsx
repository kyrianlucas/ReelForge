"use client";

import { useActionState } from "react";
import { checkCode, startTwoStep } from "@/actions/two-step";
import { Form } from "./form";

/** First visit: scan a picture with an authenticator app, then prove that it worked. */
export function TwoStepSetup() {
  const [{ error, picture, secret }, start, isPending] = useActionState(startTwoStep, {});

  if (!picture) {
    return (
      <form action={start} className="flex flex-col gap-5">
        {error && (
          <p role="alert" className="text-alert">
            {error}
          </p>
        )}
        <button className="button-primary" disabled={isPending}>
          {isPending ? "Preparing\u2026" : "Set up two-step login"}
        </button>
      </form>
    );
  }

  return (
    <>
      {/* The picture is made for this one setup, so there is nothing for next/image to improve. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={picture} alt="Code to scan with your authenticator app" className="size-[212px] rounded-[9px] bg-white p-3" />
      <details className="mt-4 mb-7">
        <summary className="cursor-pointer text-dim">Can&rsquo;t scan it?</summary>
        <p className="mt-2 leading-relaxed">
          Type this key into your app: <code className="font-semibold break-all select-all">{secret}</code>
        </p>
      </details>
      <Form
        action={checkCode}
        submit="Turn it on"
        pending="Checking&hellip;"
        fields={[{ name: "code", label: "6-digit code", autoComplete: "one-time-code", inputMode: "numeric" }]}
      />
    </>
  );
}

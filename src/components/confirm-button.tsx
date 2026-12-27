"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/lib/validation";

type ConfirmButtonProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  label: string;
  /** What the button says once it has been pressed, so one slip can't change anything.
   *  Leave it out for a button that acts at once. */
  confirm?: string;
  hidden: Record<string, string>;
  className?: string;
};

/** A button for changes that matter: press once to arm it, press again to do it. */
export function ConfirmButton({ action, label, confirm, hidden, className = "button-line" }: ConfirmButtonProps) {
  const [isPressed, setArmed] = useState(false);
  const isArmed = isPressed || !confirm;
  const [state, formAction, isPending] = useActionState(async (previous: FormState, formData: FormData) => {
    const answer = await action(previous, formData);
    setArmed(false);
    return answer;
  }, {});

  const message = state.error ?? state.notice;

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-y-1">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button
        type={isArmed ? "submit" : "button"}
        // A new key, so the browser doesn't treat the first press as a submit.
        key={isArmed ? "confirm" : "ask"}
        autoFocus={isPressed}
        disabled={isPending}
        onClick={isArmed ? undefined : () => setArmed(true)}
        className={className}
      >
        {isPending ? "Working\u2026" : isPressed ? confirm : label}
      </button>
      {isPressed && !isPending && (
        <button type="button" onClick={() => setArmed(false)} className="button-quiet ml-1 text-dim">
          Cancel
        </button>
      )}
      <span aria-live="polite" className={message && `ml-3 ${state.error ? "text-alert" : "text-dim"}`}>
        {message}
      </span>
    </form>
  );
}

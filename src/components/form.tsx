"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/lib/validation";
import { HumanCheck } from "./human-check";

type Action = (previous: FormState, formData: FormData) => Promise<FormState>;

type FieldProps = {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  hint?: string;
  defaultValue?: string;
  maxLength?: number;
  inputMode?: "numeric";
};

type FormProps = {
  action: Action;
  submit: string;
  /** Button text while the server is working. */
  pending: string;
  fields?: FieldProps[];
  hidden?: Record<string, string>;
  /** A box that must be ticked. */
  agree?: { name: string; label: ReactNode };
  /** Cloudflare's site key, for forms that robots would abuse. */
  robotCheck?: string;
  children?: ReactNode;
};

/** One form for the whole app: labels, errors and the waiting state always work the same way. */
export function Form({ action, submit, pending, fields = [], hidden = {}, agree, robotCheck, children }: FormProps) {
  const [state, formAction, isPending] = useActionState(action, {});

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {fields.map((field) => (
        <Field
          key={field.name}
          {...field}
          defaultValue={state.values?.[field.name] ?? field.defaultValue}
          error={state.fieldErrors?.[field.name]}
        />
      ))}
      {agree && (
        <div>
          <label className="flex items-start gap-3 leading-snug">
            <input
              type="checkbox"
              name={agree.name}
              defaultChecked={state.values?.[agree.name] === "on"}
              aria-invalid={state.fieldErrors?.[agree.name] ? true : undefined}
              aria-describedby={state.fieldErrors?.[agree.name] ? `${agree.name}-note` : undefined}
              className="mt-0.5 size-5 shrink-0 accent-tungsten"
            />
            <span>{agree.label}</span>
          </label>
          {state.fieldErrors?.[agree.name] && (
            <p id={`${agree.name}-note`} className="mt-2 text-[0.95rem] leading-snug text-alert">
              {state.fieldErrors[agree.name]}
            </p>
          )}
        </div>
      )}
      {robotCheck && <HumanCheck siteKey={robotCheck} />}
      <div aria-live="polite" className="leading-snug empty:hidden">
        {state.error && <p className="text-alert">{state.error}</p>}
        {state.notice && <p>{state.notice}</p>}
      </div>
      <button type="submit" disabled={isPending} className="button-primary">
        {isPending ? pending : submit}
      </button>
      {children}
    </form>
  );
}

function Field({ name, label, type = "text", hint, error, ...input }: FieldProps & { error?: string }) {
  const note = error ?? hint;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={name} className="font-medium">
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? `${name}-note` : undefined}
        className="h-12 w-full rounded-[9px] border border-edge bg-seat px-4 text-base transition-colors hover:border-dim aria-invalid:border-alert"
        {...input}
      />
      {note && (
        <p id={`${name}-note`} className={`text-[0.95rem] leading-snug ${error ? "text-alert" : "text-dim"}`}>
          {note}
        </p>
      )}
    </div>
  );
}

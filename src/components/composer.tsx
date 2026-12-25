"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { generate } from "@/actions/generate";
import type { StudioModel } from "@/lib/studio";
import type { FormState } from "@/lib/validation";

const shapeNames: Record<string, string> = { "16:9": "Wide", "1:1": "Square", "9:16": "Tall" };

type ComposerProps = {
  models: StudioModel[];
  balance: number;
  /** True while new takes are stopped for everyone. */
  isPaused: boolean;
  /** The model this user can still try once for free. */
  freeModelId: string | null;
};

/** Where a take is described. The price on the button is the price charged, or nothing happens. */
export function Composer({ models, balance, isPaused, freeModelId }: ComposerProps) {
  const [prompt, setPrompt] = useState("");
  const [modelId, setModelId] = useState(models[0]?.id);
  const [wantedSeconds, setSeconds] = useState<number | null>(null);
  const [wantedShape, setShape] = useState("16:9");
  // Names this click. If the connection drops and it is sent again, the server
  // sees the same name and doesn't start or charge a second take.
  const requestId = useRef<string>(undefined);

  const [state, action, isPending] = useActionState(async (previous: FormState, formData: FormData) => {
    formData.set("requestId", (requestId.current ??= crypto.randomUUID()));
    try {
      const answer = await generate(previous, formData);
      requestId.current = undefined;
      return answer;
    } catch {
      return { error: "The connection dropped. Press Generate again; you won't be charged twice." };
    }
  }, {});

  const model = models.find(({ id }) => id === modelId) ?? models[0];
  if (!model) return <p className="mt-10 text-dim">No models are available right now. Check back soon.</p>;

  const option = model.options.find(({ seconds }) => seconds === wantedSeconds) ?? model.options[0]!;
  const shape = model.aspectRatios.includes(wantedShape) ? wantedShape : model.aspectRatios[0]!;
  const price = `${option.credits} ${option.credits === 1 ? "credit" : "credits"}`;
  const isFree = balance < option.credits && model.id === freeModelId;
  const isShort = balance < option.credits && !isFree;
  const freeModel = models.find(({ id }) => id === freeModelId);

  return (
    <form action={action} className="mt-10 grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
      <div className="flex min-w-0 flex-col gap-3">
        <label htmlFor="prompt" className="font-medium">
          Describe the shot
        </label>
        <textarea
          id="prompt"
          name="prompt"
          required
          maxLength={2000}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="A lighthouse in heavy fog, its beam sweeping past the camera"
          className="min-h-[200px] flex-1 resize-y rounded-[9px] border border-edge bg-seat p-5 text-[1.25rem] leading-relaxed transition-colors placeholder:text-dim hover:border-dim"
        />
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <fieldset>
          <legend className="mb-3 font-medium">Model</legend>
          <div className="overflow-hidden rounded-[9px] border border-edge">
            {models.map(({ id, name, tagline }) => (
              <label key={id} className="choice flex items-baseline justify-between gap-4 px-4 py-3 not-first:border-t not-first:border-seam">
                <input
                  type="radio"
                  name="modelId"
                  value={id}
                  checked={id === model.id}
                  onChange={() => setModelId(id)}
                  className="sr-only"
                />
                <span className="font-medium">{name}</span>
                <span className="text-right text-[0.95rem] text-dim">{tagline}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap gap-x-8 gap-y-6">
          <Choices
            legend="Shape"
            name="aspectRatio"
            value={shape}
            choices={model.aspectRatios.map((ratio) => [ratio, shapeNames[ratio] ?? ratio])}
            onChange={setShape}
          />
          {option.seconds !== null && (
            <Choices
              legend="Length"
              name="seconds"
              value={String(option.seconds)}
              choices={model.options.map(({ seconds }) => [String(seconds), `${seconds} s`])}
              onChange={(seconds) => setSeconds(Number(seconds))}
            />
          )}
        </div>

        <input type="hidden" name="expectedCredits" value={option.credits} />
        <div className="flex flex-col gap-3">
          {isPaused ? (
            <p role="status" className="rounded-[9px] border border-edge bg-seat px-5 py-4 leading-relaxed">
              <span className="font-semibold">New takes are paused right now.</span>{" "}
              <span className="text-dim">Your credits are safe, and takes already running will finish.</span>
            </p>
          ) : isShort ? (
            <>
              <p className="leading-snug">
                This take costs {price}. You have {balance}.
                {freeModel && ` Your first take with ${freeModel.name} is free.`}
              </p>
              <Link href="/credits/buy" className="button-primary">
                Buy credits
              </Link>
            </>
          ) : (
            <button disabled={isPending} className="button-primary">
              {isPending ? "Sending…" : isFree ? "Make your free take" : `Generate for ${price}`}
            </button>
          )}
          <p aria-live="polite" className={`min-h-[1.4em] leading-snug ${state.error ? "text-alert" : "text-dim"}`}>
            {state.error ??
              state.notice ??
              (isFree ? "Your first take is on us." : "If a take fails, its credits come straight back.")}
          </p>
        </div>
      </div>
    </form>
  );
}

type ChoicesProps = {
  legend: string;
  name: string;
  value: string;
  choices: [value: string, label: string][];
  onChange: (value: string) => void;
};

function Choices({ legend, name, value, choices, onChange }: ChoicesProps) {
  return (
    <fieldset>
      <legend className="mb-3 font-medium">{legend}</legend>
      <div className="flex overflow-hidden rounded-[9px] border border-edge">
        {choices.map(([choice, label]) => (
          <label key={choice} className="choice px-4 py-2.5 not-first:border-l not-first:border-seam">
            <input
              type="radio"
              name={name}
              value={choice}
              checked={choice === value}
              onChange={() => onChange(choice)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

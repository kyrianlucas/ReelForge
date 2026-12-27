"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { generate } from "@/actions/generate";
import type { StudioModel } from "@/lib/studio";
import type { FormState } from "@/lib/validation";
import { PicturePicker } from "./picture-picker";
import { PresetPicker } from "./preset-picker";

const shapeNames: Record<string, string> = { "16:9": "Wide", "1:1": "Square", "9:16": "Tall" };

type Mode = "image" | "video" | "animate";
const modes: Record<Mode, { label: string; prompt: string; example: string; fits: (model: StudioModel) => boolean }> = {
  image: {
    label: "Image",
    prompt: "Describe the picture",
    example: "A lighthouse in heavy fog, its beam cutting through the dark",
    fits: ({ kind }) => kind === "image",
  },
  video: {
    label: "Video",
    prompt: "Describe the shot",
    example: "A lighthouse in heavy fog, its beam sweeping past the camera",
    fits: ({ kind }) => kind === "video",
  },
  animate: {
    label: "Animate a picture",
    prompt: "Describe what moves",
    example: "The fog drifts past, and the light turns slowly",
    fits: ({ takesPicture }) => takesPicture,
  },
};

const inCredits = (amount: number) => `${amount} ${amount === 1 ? "credit" : "credits"}`;

type ComposerProps = {
  models: StudioModel[];
  balance: number;
  /** True while new takes are stopped for everyone. */
  isPaused: boolean;
  /** The model this user can still try once for free. */
  freeModelId: string | null;
  /** A picture that is ready to be animated. */
  startPictureId: string | null;
};

/** Where a take is described. The price on the button is the price charged, or nothing happens. */
export function Composer({ models, balance, isPaused, freeModelId, startPictureId }: ComposerProps) {
  const [mode, setMode] = useState<Mode>(startPictureId ? "animate" : "image");
  const [prompt, setPrompt] = useState("");
  const [pictureId, setPictureId] = useState(startPictureId);
  const [wantedModel, setModel] = useState<string>();
  const [wantedRival, setRival] = useState("");
  const [wantedSeconds, setSeconds] = useState<number | null>(null);
  const [wantedShape, setShape] = useState("16:9");
  // Names this click. If the connection drops and the SAME shot is sent again, the
  // server sees the same names and doesn't start or charge anything twice.
  const request = useRef<{ content: string; ids: [string, string] }>(undefined);

  const [state, action, isPending] = useActionState(async (previous: FormState, formData: FormData) => {
    const content = JSON.stringify([...formData]);
    if (request.current?.content !== content) {
      request.current = { content, ids: [crypto.randomUUID(), crypto.randomUUID()] };
    }
    const [id, rivalId] = request.current.ids;
    formData.set("requestId", id);
    if (formData.has("rivalModelId")) formData.set("rivalId", rivalId);
    try {
      const answer = await generate(previous, formData);
      request.current = undefined;
      return answer;
    } catch {
      return { error: "The connection dropped. Press Generate again; you won't be charged twice." };
    }
  }, {});

  const { fits, ...words } = modes[mode];
  const choices = models.filter(fits);
  const model = choices.find(({ id }) => id === wantedModel) ?? choices[0];

  const option = model && (model.options.find(({ seconds }) => seconds === wantedSeconds) ?? model.options[0]!);
  const shape = model && (model.aspectRatios.includes(wantedShape) ? wantedShape : model.aspectRatios[0]!);
  // Only models that can make exactly the same shot can be compared.
  const rivals = choices.flatMap((other) => {
    const same = other.options.find(({ seconds }) => seconds === option?.seconds);
    const isPossible = other !== model && same && (mode === "animate" || other.aspectRatios.includes(shape!));
    return isPossible ? [{ id: other.id, name: other.name, credits: same.credits }] : [];
  });
  const rival = rivals.find(({ id }) => id === wantedRival);

  const price = (option?.credits ?? 0) + (rival?.credits ?? 0);
  const isFree = !rival && balance < price && model?.id === freeModelId;
  const isShort = balance < price && !isFree;
  const freeModel = models.find(({ id }) => id === freeModelId);
  const needsPicture = mode === "animate" && !pictureId;

  return (
    <form action={action} className="mt-10">
      <div role="group" aria-label="What do you want to make?" className="flex w-fit max-w-full overflow-hidden rounded-[9px] border border-edge">
        {(Object.keys(modes) as Mode[]).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === mode}
            onClick={() => setMode(name)}
            className="choice px-4 py-3 font-medium not-first:border-l not-first:border-seam sm:px-6"
          >
            {modes[name].label}
          </button>
        ))}
      </div>

      <div className="mt-8 grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        <div className="flex min-w-0 flex-col gap-7">
          {mode === "animate" && <PicturePicker pictureId={pictureId} onChange={setPictureId} />}
          <div className="flex flex-1 flex-col gap-3">
            <label htmlFor="prompt" className="font-medium">
              {words.prompt}
            </label>
            <textarea
              id="prompt"
              name="prompt"
              required
              maxLength={2000}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={words.example}
              className="min-h-[170px] flex-1 resize-y rounded-[9px] border border-edge bg-seat p-5 text-[1.25rem] leading-relaxed transition-colors placeholder:text-dim hover:border-dim"
            />
          </div>
          <PresetPicker
            groups={mode === "image" ? ["Look"] : ["Camera", "Time", "Look"]}
            prompt={prompt}
            onChange={setPrompt}
          />
        </div>

        {!model || !option || !shape ? (
          <p className="text-dim">No models are available for this right now. Check back soon.</p>
        ) : (
          <div className="flex min-w-0 flex-col gap-6">
            <fieldset>
              <legend className="mb-3 font-medium">Model</legend>
              <div className="overflow-hidden rounded-[9px] border border-edge">
                {choices.map(({ id, name, tagline }) => (
                  <label
                    key={id}
                    className="choice flex items-baseline justify-between gap-4 px-4 py-3 not-first:border-t not-first:border-seam"
                  >
                    <input
                      type="radio"
                      name="modelId"
                      value={id}
                      checked={id === model.id}
                      onChange={() => setModel(id)}
                      className="sr-only"
                    />
                    <span className="font-medium">{name}</span>
                    <span className="text-right text-[0.95rem] text-dim">{tagline}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex flex-wrap gap-x-8 gap-y-6">
              {mode === "animate" ? (
                <input type="hidden" name="aspectRatio" value="auto" />
              ) : (
                <Choices
                  legend="Shape"
                  name="aspectRatio"
                  value={shape}
                  choices={model.aspectRatios.map((ratio) => [ratio, shapeNames[ratio] ?? ratio])}
                  onChange={setShape}
                />
              )}
              {option.seconds !== null && (
                <Choices
                  legend="Length"
                  name="seconds"
                  value={String(option.seconds)}
                  choices={model.options.map(({ seconds }) => [String(seconds), `${seconds} s`])}
                  onChange={(seconds) => setSeconds(Number(seconds))}
                />
              )}
              {rivals.length > 0 && (
                <Choices
                  legend="Compare side by side"
                  name="compareWith"
                  value={rival?.id ?? ""}
                  choices={[["", "Off"], ...rivals.map(({ id, name }): [string, string] => [id, `With ${name}`])]}
                  onChange={setRival}
                />
              )}
            </div>

            <input type="hidden" name="expectedCredits" value={option.credits} />
            {mode === "animate" && pictureId && <input type="hidden" name="uploadId" value={pictureId} />}
            {rival && (
              <>
                <input type="hidden" name="rivalModelId" value={rival.id} />
                <input type="hidden" name="rivalCredits" value={rival.credits} />
              </>
            )}

            <div className="flex flex-col gap-3">
              {rival && (
                <dl className="border-y border-seam py-3 tabular-nums">
                  {[
                    [model.name, option.credits],
                    [rival.name, rival.credits],
                  ].map(([name, credits]) => (
                    <div key={name} className="flex justify-between gap-4 py-1">
                      <dt>{name}</dt>
                      <dd>{inCredits(Number(credits))}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {isPaused ? (
                <p role="status" className="rounded-[9px] border border-edge bg-seat px-5 py-4 leading-relaxed">
                  <span className="font-semibold">New takes are paused right now.</span>{" "}
                  <span className="text-dim">Your credits are safe, and takes already running will finish.</span>
                </p>
              ) : isShort ? (
                <>
                  <p className="leading-snug">
                    {rival ? "Both takes cost" : "This take costs"} {inCredits(price)}. You have {balance}.
                    {freeModel && ` Your first take with ${freeModel.name} is free.`}
                  </p>
                  <Link href="/credits/buy" className="button-primary">
                    Buy credits
                  </Link>
                </>
              ) : (
                <button disabled={isPending || needsPicture} className="button-primary">
                  {isPending
                    ? "Sending…"
                    : needsPicture
                      ? "Add a picture first"
                      : isFree
                        ? "Make your free take"
                        : `Generate ${rival ? "both " : ""}for ${inCredits(price)}`}
                </button>
              )}
              <p aria-live="polite" className={`min-h-[1.4em] leading-snug ${state.error ? "text-alert" : "text-dim"}`}>
                {state.error ??
                  state.notice ??
                  (isFree
                    ? "Your first take is on us."
                    : rival
                      ? "You pay for both. If one fails, its credits come straight back."
                      : "If a take fails, its credits come straight back.")}
              </p>
            </div>
          </div>
        )}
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

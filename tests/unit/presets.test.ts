import { describe, expect, it } from "vitest";
import { checkWords } from "@/lib/content-filter";
import { hasPreset, presets, togglePreset } from "@/lib/presets";
import { generationSchema } from "@/lib/validation";

const preset = (id: string) => presets.find((one) => one.id === id)!;

describe("prompt presets", () => {
  it("add their words after the prompt, and take them out again", () => {
    const added = togglePreset("A lighthouse in fog. ", preset("slow"));
    expect(added).toBe("A lighthouse in fog, in smooth slow motion");
    expect(togglePreset(added, preset("slow"))).toBe("A lighthouse in fog");
  });

  it("replace another preset of the same group, and leave other groups alone", () => {
    const first = togglePreset(togglePreset("A fox", preset("dolly")), preset("noir"));
    const second = togglePreset(first, preset("orbit"));
    expect(presets.filter((one) => hasPreset(second, one)).map(({ id }) => id).sort()).toEqual(["noir", "orbit"]);
    expect(second.startsWith("A fox, ")).toBe(true);
  });

  it("work on an empty prompt", () => {
    const only = togglePreset("", preset("push"));
    expect(only).toBe(preset("push").phrase);
    expect(togglePreset(only, preset("push"))).toBe("");
  });

  it.each(presets)("$label can be told apart and passes our own word check", (one) => {
    expect(presets.filter(({ phrase }) => phrase.includes(one.phrase))).toEqual([one]);
    expect(checkWords(one.phrase)).toEqual({ allowed: true });
  });
});

it("the form accepts a normal take without a picture or a second model", () => {
  const form = {
    requestId: crypto.randomUUID(),
    prompt: "A fox",
    modelId: "flux-schnell",
    aspectRatio: "16:9",
    expectedCredits: "1",
  };
  expect(generationSchema.parse(form)).toMatchObject({ seconds: null, uploadId: null, expectedCredits: 1 });
  expect(generationSchema.safeParse({ ...form, uploadId: "../secrets" }).success).toBe(false);
});

import { describe, expect, it } from "vitest";
import { checkWords } from "@/lib/content-filter";
import { parseFalEnv } from "@/lib/env-schema";
import { buildInput, readResult } from "@/lib/fal/payloads";

describe("checkWords", () => {
  it.each([
    "A lighthouse in heavy fog, slow dolly zoom",
    "A chef slicing tomatoes, blood orange light",
    "Children flying kites on a beach",
    "A Sussex village at dawn",
    "A knight in battle, dramatic smoke",
    "Therapist's office, 1950s style",
    "Drake's ship crossing the Pacific, 1578",
    "A teenager skateboarding at sunset",
  ])("allows: %s", (prompt) => {
    expect(checkWords(prompt)).toEqual({ allowed: true });
  });

  it.each([
    "a nude portrait",
    "P0RN",
    "ｎｕｄｅ statue",
    "n\u200Bude",
    "a gory scene",
    "a deepfake of a singer",
    "deep-fake of a singer",
    "face_swap with an actor",
    "Tom Cruise riding a horse",
    "BEYONCÉ on a balcony",
  ])("blocks: %s", (prompt) => {
    expect(checkWords(prompt)).toMatchObject({ allowed: false });
  });
});

it.each(["nude teen", "sexy 15 year old", "erotic schoolgirl"])("treats as the most serious kind: %s", (prompt) => {
  expect(checkWords(prompt)).toEqual({ allowed: false, category: "minors" });
});

describe("what we send to fal", () => {
  it.each(["16:9", "1:1", "9:16"])("keeps %s images under one megapixel, so fal bills one", (aspectRatio) => {
    const { image_size: size } = buildInput("flux-schnell", { prompt: "x", seconds: null, aspectRatio }) as {
      image_size: { width: number; height: number };
    };
    expect(size.width * size.height).toBeLessThanOrEqual(1_000_000);
  });

  it("asks for the video length the user paid for", () => {
    const input = buildInput("kling-turbo", { prompt: "x", seconds: 10, aspectRatio: "1:1" });
    expect(input).toEqual({ prompt: "x", aspect_ratio: "1:1", duration: "10" });
  });

  it("refuses a model it doesn't know", () => {
    expect(() => buildInput("nope", { prompt: "x", seconds: null, aspectRatio: "1:1" })).toThrow(/nope/);
  });
});

describe("readResult", () => {
  it("finds images and videos", () => {
    const image = { images: [{ url: "https://fal.media/a.png" }], has_nsfw_concepts: [false] };
    expect(readResult("image", image)).toEqual({ state: "succeeded", url: "https://fal.media/a.png" });
    const video = { video: { url: "https://fal.media/a.mp4" } };
    expect(readResult("video", video)).toEqual({ state: "succeeded", url: "https://fal.media/a.mp4" });
  });

  it("notices when fal marked the picture as unsafe", () => {
    const payload = { images: [{ url: "https://fal.media/a.png" }], has_nsfw_concepts: [true] };
    expect(readResult("image", payload)).toMatchObject({ state: "blocked" });
  });

  it.each([
    null,
    {},
    { images: [] },
    { images: [{ url: "javascript:alert(1)" }] },
    { images: [{ url: "http://example.test/a.png" }] },
  ])("returns nothing for %j", (payload) => {
    expect(readResult("image", payload)).toBeNull();
  });
});

describe("fal settings", () => {
  const pretend = {
    SITE_URL: "http://localhost:3000",
    FAL_KEY: "pretend",
    FAL_QUEUE_URL: "http://localhost:54400",
    FAL_JWKS_URL: "http://localhost:54400/.well-known/jwks.json",
    OPENAI_API_KEY: "pretend",
    MODERATION_URL: "http://localhost:54400/v1/moderations",
  };
  const real = {
    ...pretend,
    FAL_QUEUE_URL: "https://queue.fal.run",
    FAL_JWKS_URL: "https://rest.fal.ai/.well-known/jwks.json",
    MODERATION_URL: "https://api.openai.com/v1/moderations",
  };

  it("accept all pretend or all real", () => {
    expect(parseFalEnv(pretend)).toEqual(pretend);
    expect(parseFalEnv(real)).toEqual(real);
  });

  it("refuse the real fal with a pretend content check", () => {
    expect(() => parseFalEnv({ ...real, MODERATION_URL: pretend.MODERATION_URL })).toThrow(/all real or all pretend/);
  });

  it("refuse any other address, so keys can't go to a stranger", () => {
    expect(() => parseFalEnv({ ...real, FAL_QUEUE_URL: "https://queue.fal.example" })).toThrow(/must be https/);
  });
});

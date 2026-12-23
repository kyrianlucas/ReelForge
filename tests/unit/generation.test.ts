import { describe, expect, it } from "vitest";
import { checkPrompt } from "@/lib/content-filter";
import { parseFalEnv } from "@/lib/env-schema";
import { buildInput, findResultUrl } from "@/lib/fal/payloads";

describe("checkPrompt", () => {
  it.each([
    "A lighthouse in heavy fog, slow dolly zoom",
    "A chef slicing tomatoes, blood orange light",
    "Children flying kites on a beach",
    "A Sussex village at dawn",
    "A knight in battle, dramatic smoke",
    "Therapist's office, 1950s style",
  ])("allows: %s", (prompt) => {
    expect(checkPrompt(prompt)).toEqual({ allowed: true });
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
  ])("blocks: %s", (prompt) => {
    expect(checkPrompt(prompt)).toMatchObject({ allowed: false });
  });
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

describe("findResultUrl", () => {
  it("finds images and videos", () => {
    expect(findResultUrl("image", { images: [{ url: "https://fal.media/a.png" }] })).toBe("https://fal.media/a.png");
    expect(findResultUrl("video", { video: { url: "https://fal.media/a.mp4" } })).toBe("https://fal.media/a.mp4");
  });

  it.each([
    null,
    {},
    { images: [] },
    { images: [{ url: "javascript:alert(1)" }] },
    { images: [{ url: "http://example.test/a.png" }] },
  ])("returns nothing for %j", (payload) => {
    expect(findResultUrl("image", payload)).toBeNull();
  });
});

it("refuses the real fal until the spending cap exists", () => {
  const settings = {
    SITE_URL: "http://localhost:3000",
    FAL_KEY: "pretend",
    FAL_QUEUE_URL: "http://localhost:54400",
    FAL_JWKS_URL: "http://localhost:54400/.well-known/jwks.json",
  };
  expect(parseFalEnv(settings)).toEqual(settings);
  expect(() => parseFalEnv({ ...settings, FAL_QUEUE_URL: "https://queue.fal.run" })).toThrow(/pretend fal/);
});

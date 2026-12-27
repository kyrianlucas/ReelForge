export type Preset = {
  id: string;
  /** Only one preset per group makes sense at a time. */
  group: "Camera" | "Time" | "Look";
  label: string;
  /** Added to the prompt, where the user can see and change it. */
  phrase: string;
};

export const presets: Preset[] = [
  { id: "dolly", group: "Camera", label: "Dolly zoom", phrase: "slow dolly zoom, the background stretching away behind the subject" },
  { id: "push", group: "Camera", label: "Push in", phrase: "the camera pushes in slowly" },
  { id: "orbit", group: "Camera", label: "Orbit", phrase: "the camera orbits around the subject" },
  { id: "crane", group: "Camera", label: "Crane up", phrase: "the camera cranes up to reveal the scene" },
  { id: "handheld", group: "Camera", label: "Handheld", phrase: "handheld camera with natural movement" },
  { id: "slow", group: "Time", label: "Slow motion", phrase: "in smooth slow motion" },
  { id: "lapse", group: "Time", label: "Time-lapse", phrase: "as a time-lapse, light and clouds racing by" },
  { id: "golden", group: "Look", label: "Golden hour", phrase: "golden hour light, long warm shadows" },
  { id: "noir", group: "Look", label: "Film noir", phrase: "black and white film noir, hard shadows" },
  { id: "neon", group: "Look", label: "Neon night", phrase: "neon-lit night, wet reflections" },
  { id: "mist", group: "Look", label: "Misty", phrase: "soft mist, muted colours" },
  { id: "film", group: "Look", label: "35mm film", phrase: "shot on 35mm film, fine grain" },
];

export const hasPreset = (prompt: string, preset: Preset) => prompt.includes(preset.phrase);

/** Removes a phrase together with the comma that joined it to the rest. */
function without(prompt: string, phrase: string): string {
  return prompt.replace(`, ${phrase}`, "").replace(`${phrase}, `, "").replace(phrase, "").trim();
}

/** Adds a preset's words to the prompt, or takes them out again. Replaces another one of its group. */
export function togglePreset(prompt: string, preset: Preset): string {
  if (hasPreset(prompt, preset)) return without(prompt, preset.phrase);
  const rest = presets
    .filter(({ group }) => group === preset.group)
    .reduce((text, { phrase }) => without(text, phrase), prompt.trim());
  return rest ? `${rest.replace(/[.,\s]+$/, "")}, ${preset.phrase}` : preset.phrase;
}

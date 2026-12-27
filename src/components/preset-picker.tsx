import { hasPreset, presets, togglePreset, type Preset } from "@/lib/presets";

type PresetPickerProps = { groups: Preset["group"][]; prompt: string; onChange: (prompt: string) => void };

/** Styles to add to a prompt. Each one is a tiny film frame that acts out what it does. */
export function PresetPicker({ groups, prompt, onChange }: PresetPickerProps) {
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-6">
      {groups.map((group) => (
        <fieldset key={group} className="min-w-0">
          <legend className="mb-3 font-medium">{group}</legend>
          <div className="flex flex-wrap gap-x-3 gap-y-4">
            {presets
              .filter((preset) => preset.group === group)
              .map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={hasPreset(prompt, preset)}
                  title={preset.phrase}
                  onClick={() => onChange(togglePreset(prompt, preset))}
                  className={`preset preset-${preset.id}`}
                >
                  <Scene />
                  <span>{preset.label}</span>
                </button>
              ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/** One lone tree on a ridge. The styles in globals.css move and colour its layers. */
function Scene() {
  return (
    <svg viewBox="0 0 120 50" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="120" height="50" className="scene-sky" />
      <g className="scene-back">
        <circle cx="82" cy="19" r="7" className="scene-sun" />
        <path d="M-60 40 -30 26-10 34 14 20 34 32 58 18 84 33 104 22 126 34 150 24 180 40V90H-60Z" className="scene-far" />
      </g>
      <g className="scene-front">
        <path d="M-60 44Q60 34 180 44V90H-60Z" className="scene-near" />
        <path d="M60 12 53 25h4l-6 9h8v6h2v-6h8l-6-9h4Z" className="scene-near" />
      </g>
    </svg>
  );
}

/**
 * The strip of film on the home and sign-in pages. These four scenes are drawn
 * in code as placeholders until we have real ReelForge videos to show.
 */
function Dunes() {
  return (
    <>
      <defs>
        <linearGradient id="dune-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1c3a3c" />
          <stop offset=".45" stopColor="#a65f3c" />
          <stop offset=".72" stopColor="#ffb061" />
        </linearGradient>
        <radialGradient id="dune-sun">
          <stop offset="0" stopColor="#fff3d1" />
          <stop offset=".2" stopColor="#ffdd98" />
          <stop offset=".24" stopColor="#ffb868" stopOpacity=".55" />
          <stop offset="1" stopColor="#ff9a3d" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="dune-near" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7d3d22" />
          <stop offset="1" stopColor="#1e0f0a" />
        </linearGradient>
      </defs>
      <rect width="956" height="400" fill="url(#dune-sky)" />
      <circle cx="640" cy="216" r="210" fill="url(#dune-sun)" />
      <path d="M0 268C140 232 250 262 380 246S640 214 760 244s140 10 196-2v158H0Z" fill="#b8683a" />
      <path d="M0 306c110-34 230-52 350-22 60 15 96 38 170 40 160 4 250-66 436-40v116H0Z" fill="#83432a" />
      <path d="M350 284c60 15 96 38 170 40-70 26-190 34-300 76H60c120-30 250-62 290-116Z" fill="#d98a4e" />
      <path d="M0 362c180-46 300 20 470 6s300-66 486-28v60H0Z" fill="url(#dune-near)" />
      <path d="M452 322l3-15 4-3 3 4 1 14-3 1-2-8-2 8Z" fill="#160a06" />
    </>
  );
}

// [x, y, width] of each streak of moonlight on the water.
const glints = [
  [462, 232, 60],
  [448, 243, 96],
  [470, 255, 44],
  [436, 268, 128],
  [458, 283, 74],
  [424, 299, 150],
  [452, 318, 84],
  [408, 338, 180],
  [440, 362, 104],
] as const;

function NightSea() {
  return (
    <>
      <defs>
        <linearGradient id="sea-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#07141c" />
          <stop offset="1" stopColor="#2b5a63" />
        </linearGradient>
        <linearGradient id="sea-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1d454e" />
          <stop offset="1" stopColor="#040c11" />
        </linearGradient>
        <linearGradient id="sea-beam">
          <stop offset="0" stopColor="#ffcf8d" stopOpacity="0" />
          <stop offset="1" stopColor="#ffcf8d" stopOpacity=".55" />
        </linearGradient>
        <radialGradient id="sea-moon">
          <stop offset="0" stopColor="#fbf6e6" />
          <stop offset=".2" stopColor="#efe8d2" />
          <stop offset=".22" stopColor="#b9d3cd" stopOpacity=".35" />
          <stop offset="1" stopColor="#7fb0ae" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="956" height="222" fill="url(#sea-sky)" />
      <circle cx="492" cy="112" r="170" fill="url(#sea-moon)" />
      <rect y="222" width="956" height="178" fill="url(#sea-water)" />
      {glints.map(([x, y, width]) => (
        <rect key={y} x={x} y={y} width={width} height="3" rx="1.5" fill="#d9e6da" opacity=".5" />
      ))}
      <path d="M680 222c36-34 78-26 108-56 28-26 80-24 168-46v102Z" fill="#050d11" />
      <path d="M818 97 540 54v72Z" fill="url(#sea-beam)" />
      <path d="M806 162l5-58h14l5 56ZM809 104v-14h18v14ZM812 90l6-9 6 9Z" fill="#101c20" />
      <circle cx="818" cy="97" r="6" fill="#ffdda8" />
    </>
  );
}

function Ridges() {
  return (
    <>
      <defs>
        <linearGradient id="ridge-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7f9d90" />
          <stop offset="1" stopColor="#ece3c8" />
        </linearGradient>
        <linearGradient id="ridge-fog" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#dfe0cb" stopOpacity="0" />
          <stop offset="1" stopColor="#dfe0cb" stopOpacity=".7" />
        </linearGradient>
      </defs>
      <rect width="956" height="400" fill="url(#ridge-sky)" />
      <path
        d="M0 214l92-62 58 34 118-118 74 78 52-34 120 98 96-60 82 44 104-86 160 102v190H0Z"
        fill="#a3b5a2"
      />
      <rect y="110" width="956" height="150" fill="url(#ridge-fog)" />
      <path d="M0 262l120-50 88 40 140-84 116 84 98-34 132 58 118-68 144 56v136H0Z" fill="#5f7f70" />
      <rect y="190" width="956" height="140" fill="url(#ridge-fog)" />
      <path d="M0 330l160-60 130 46 180-40 150 52 176-62 160 46v88H0Z" fill="#27433a" />
      <path
        d="M0 372l70-16 12-34 12 32 40-10 13-46 14 44 60 12 11-30 12 30 110 8 14-52 15 50 80 4 12-34 12 34 130-6 15-56 16 54 70 0 12-38 13 36 60-4 14-48 15 46 116-8v62H0Z"
        fill="#0d1c17"
      />
    </>
  );
}

// [x, y, width] of each building.
const towers = [
  [0, 150, 86],
  [92, 88, 70],
  [168, 190, 96],
  [270, 120, 64],
  [340, 60, 84],
  [430, 170, 74],
  [600, 130, 78],
  [684, 44, 70],
  [760, 160, 92],
  [858, 96, 98],
] as const;

function City() {
  return (
    <>
      <defs>
        <linearGradient id="city-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0c1520" />
          <stop offset=".7" stopColor="#5a3140" />
          <stop offset="1" stopColor="#d3703f" />
        </linearGradient>
        <linearGradient id="city-street" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb560" />
          <stop offset="1" stopColor="#5b2a16" />
        </linearGradient>
      </defs>
      <rect width="956" height="400" fill="url(#city-sky)" />
      <path d="M504 330h96l150 70H380Z" fill="url(#city-street)" />
      {towers.map(([x, y, width], tower) => {
        const pane = (width - 16) / 4;
        return (
          <g key={x}>
            <rect x={x} y={y} width={width} height={400 - y} fill={tower % 2 ? "#0b1119" : "#121a24"} />
            {Array.from({ length: Math.floor((390 - y) / 18) * 4 }, (_, i) =>
              // A fixed pattern that looks random, so server and browser draw the same windows.
              (i * 7 + tower * 5 + ((i * i) % 11)) % 5 < 2 ? (
                <rect
                  key={i}
                  x={x + 11 + (i % 4) * pane}
                  y={y + 12 + Math.floor(i / 4) * 18}
                  width={pane - 6}
                  height="8"
                  fill={i % 3 ? "#ffc070" : "#8fc0bb"}
                  opacity={[0.35, 0.5, 0.7, 0.85][i % 4]}
                />
              ) : null,
            )}
          </g>
        );
      })}
      <path d="M541 352l3-19 5-4 5 4 3 19-4 1-3-13-2 13Z" fill="#160b08" />
    </>
  );
}

const scenes = [Dunes, NightSea, City, Ridges];

export function FilmStrip({ direction, frameClass }: { direction: "x" | "y"; frameClass: string }) {
  return (
    <div className={`film film-${direction} film-running`} aria-hidden="true">
      {[...scenes, ...scenes].map((Scene, index) => (
        <svg key={index} viewBox="0 0 956 400" preserveAspectRatio="xMidYMid slice" className={frameClass}>
          <Scene />
        </svg>
      ))}
    </div>
  );
}

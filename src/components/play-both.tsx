"use client";

import { useRef, type ReactNode } from "react";

/** Two videos next to each other, with one button that starts them together. */
export function PlayBoth({ children }: { children: ReactNode }) {
  const pair = useRef<HTMLDivElement>(null);
  const play = () => {
    for (const video of pair.current!.querySelectorAll("video")) {
      video.currentTime = 0;
      video.play().catch(() => {}); // the browser shows its own message on the video
    }
  };
  return (
    <>
      <div ref={pair}>{children}</div>
      <button type="button" onClick={play} className="button-line mx-4 mb-4">
        Play both from the start
      </button>
    </>
  );
}

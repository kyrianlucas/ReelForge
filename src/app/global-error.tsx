"use client";

import ErrorPage from "./error";
import "./globals.css";

/** The last resort, when even the frame around every page can't be shown. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong | ReelForge</title>
        <ErrorPage {...props} />
      </body>
    </html>
  );
}

/**
 * Our pages never read the login cookie with browser JavaScript, so we hide it
 * (httpOnly). A malicious script on the page then can't steal the session.
 */
export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: process.env.NODE_ENV === "production",
  path: "/",
} as const;

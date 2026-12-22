import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { parseEnv } from "@/lib/env-schema";
import { sessionCookieOptions } from "@/lib/supabase/cookies";

/**
 * Runs before each page and keeps the login session fresh.
 * It does NOT decide who may see a page: requireUser() does that, next to the data.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = parseEnv(process.env);

  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: sessionCookieOptions,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        // Stops shared caches from ever storing one user's session.
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  await supabase.auth.getClaims();
  return response;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|icon.svg|.*\\.(?:ico|png|jpg|webp|svg|mp4)$).*)"],
};

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const code = req.nextUrl.searchParams.get("code");
  const reset = path === "/auth/reset-password";
  const callback = path === "/auth/callback" || (reset && Boolean(code));
  const redirect = (to: string) =>
    NextResponse.redirect(new URL(to, process.env.FRONTEND_URL || req.url));
  let response = callback
    ? redirect(reset ? "/auth/reset-password" : "/workspace")
    : NextResponse.next({ request: req });
  const auth = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll(items) {
          for (const { name, value } of items) req.cookies.set(name, value);
          if (!callback) response = NextResponse.next({ request: req });
          for (const { name, value, options } of items)
            response.cookies.set(name, value, options);
        },
      },
    },
  );
  if (callback) {
    if (!code || (await auth.auth.exchangeCodeForSession(code)).error)
      return redirect("/login?link=invalid");
  } else if (!(await auth.auth.getUser()).data.user) return redirect("/login");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export const config = {
  matcher: ["/workspace/:path*", "/auth/callback", "/auth/reset-password"],
};

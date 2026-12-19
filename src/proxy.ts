import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieOptions } from "@/lib/supabase/cookies";

/** Routes accessible only to authenticated users with ORGANIZER or STAFF role */
const ORGANIZER_ROUTES = ["/dashboard"];
const STAFF_ROUTES     = ["/portaria"];
const BUYER_ROUTES     = ["/meus-ingressos", "/checkout"];
/** Sem sessão vai para o login; com sessão e sem o papel, a página responde 404. */
const ADMIN_ROUTES     = ["/admin"];

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: sessionCookieOptions,
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session — IMPORTANT: do not remove getUser() call.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  const redirect = (path: string) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    return NextResponse.redirect(url);
  };

  // ── Unauthenticated users trying to access protected routes ──
  const isProtected = [
    ...ORGANIZER_ROUTES,
    ...STAFF_ROUTES,
    ...BUYER_ROUTES,
    ...ADMIN_ROUTES,
  ].some((route) => pathname.startsWith(route));

  if (!user && isProtected) {
    return redirect("/login");
  }

  if (user) {
    // Redirect authenticated users away from auth pages
    if (pathname === "/login" || pathname === "/cadastro") {
      return redirect("/");
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, sitemap.xml, robots.txt
     * - /api/webhooks/** (public webhook endpoints)
     * - /api/health (monitor de disponibilidade; não precisa de sessão)
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|api/webhooks|api/health).*)",
  ],
};

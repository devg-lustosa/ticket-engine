/**
 * Cookies da sessão. O site só usa o Supabase no servidor, então o JavaScript da página
 * não precisa ler a sessão: com httpOnly, um script injetado não consegue copiá-la.
 */
export const sessionCookieOptions = {
  path: "/",
  sameSite: "lax" as const,
  httpOnly: true,
  secure: process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://") ?? false,
};
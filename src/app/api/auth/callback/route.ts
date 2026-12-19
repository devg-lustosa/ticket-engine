import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { internalPath } from "@/lib/user-input";
import { ensureAccount } from "@/services/account.service";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  let next = internalPath(searchParams.get("next"), origin);

  if (code) {
    const supabase = await createClient();
    const { error, data } = await supabase.auth.exchangeCodeForSession(code);

    if (!error && data.user) {
      try {
        // Conta nova do Google, ou antiga que ainda não escolheu o nickname: completar o perfil.
        const account = await ensureAccount(data.user);
        if (!account.nickname && next === "/") next = "/completar-perfil";
      } catch (err) {
        console.error("[auth] Erro ao sincronizar usuário:", err instanceof Error ? err.name : "UnknownError");
      }
      return NextResponse.redirect(new URL(next, origin));
    }
  }

  // Se der erro ou não tiver code
  return NextResponse.redirect(`${origin}/login?error=O%20link%20expirou%20ou%20é%20inválido`);
}
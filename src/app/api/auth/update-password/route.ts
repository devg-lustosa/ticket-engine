import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authErrorMessage } from "@/lib/auth-errors";

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    
    // Verifica se o usuário está logado
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const { password } = await request.json();

    if (!password || password.length < 6) {
      return NextResponse.json(
        { error: "A senha deve ter no mínimo 6 caracteres." },
        { status: 400 }
      );
    }

    // Atualiza a senha no Supabase Auth
    const { error } = await supabase.auth.updateUser({
      password: password
    });

    if (error) {
      return NextResponse.json({ error: authErrorMessage(error) }, { status: 400 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Erro interno ao atualizar senha." },
      { status: 500 }
    );
  }
}

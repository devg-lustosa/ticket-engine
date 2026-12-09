"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { isValidCPF } from "@/lib/cpf";
import { authErrorMessage } from "@/lib/auth-errors";

export async function login(_prevState: unknown, formData: FormData) {
  const supabase = await createClient();

  const email    = formData.get("email") as string;
  const password = formData.get("password") as string;

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    // Retorna o erro para ser exibido na UI via useActionState.
    // O React limpa o formulário depois da ação: devolvemos o e-mail para não precisar digitar de novo.
    return { error: authErrorMessage(error), values: { email } };
  }

  // Sincronização preguiçosa (Lazy sync) para contas que foram criadas
  // antes da sincronização no signup ser implementada
  if (data.user) {
    try {
      const dbUser = await prisma.user.findUnique({ where: { authId: data.user.id } });
      if (!dbUser) {
        await prisma.user.create({
          data: {
            authId: data.user.id,
            email: data.user.email!,
            name: data.user.user_metadata?.name || "Usuário",
            cpf: data.user.user_metadata?.cpf || null,
            role: "BUYER",
          },
        });
      }
    } catch (e) {
      console.error("Erro ao sincronizar usuário no login", e);
    }
  }

  revalidatePath("/", "layout");
  redirect("/");
}

export async function signup(_prevState: unknown, formData: FormData) {
  const supabase = await createClient();

  const email           = formData.get("email") as string;
  const password        = formData.get("password") as string;
  const confirmPassword = formData.get("confirmPassword") as string;
  const name            = formData.get("name") as string;
  const cpf             = formData.get("cpf") as string;
  // O React limpa o formulário depois da ação. Em caso de erro, devolvemos o que foi digitado
  // (nunca as senhas) para a pessoa corrigir só o campo errado.
  const values = { name, cpf, email };

  if (password !== confirmPassword) {
    return { error: "As senhas não coincidem.", values };
  }

  if (!cpf) {
    return { error: "CPF é obrigatório.", values };
  }

  if (!isValidCPF(cpf)) {
    return { error: "CPF inválido. Por favor, insira um CPF válido.", values };
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        name,
        cpf,
        role: "BUYER",
      },
    },
  });

  if (error) {
    return { error: authErrorMessage(error), values };
  }

  // Cria o usuário imediatamente no Prisma após o cadastro no Supabase
  if (data.user) {
    try {
      await prisma.user.create({
        data: {
          authId: data.user.id,
          email: data.user.email!,
          name: name,
          cpf: cpf,
          role: "BUYER",
        },
      });
    } catch (dbError) {
      console.error("Erro ao sincronizar usuário no Prisma:", dbError);
      // Mesmo se falhar, deixamos passar pois o checkout tenta recriar (lazy)
      // mas logamos o erro.
    }
  }

  revalidatePath("/", "layout");
  redirect("/completar-perfil");
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath("/", "layout");
  redirect("/login");
}

export async function resetPassword(_prevState: unknown, formData: FormData) {
  const supabase = await createClient();
  const email = formData.get("email") as string;
  
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${siteUrl}/api/auth/callback?next=/atualizar-senha`,
  });

  if (error) {
    return { error: authErrorMessage(error), values: { email } };
  }

  return { success: "E-mail de recuperação enviado! Verifique sua caixa de entrada." };
}

export async function updatePassword(_prevState: unknown, formData: FormData) {
  const supabase = await createClient();
  const password = formData.get("password") as string;

  const { error } = await supabase.auth.updateUser({ password });

  if (error) {
    return { error: authErrorMessage(error) };
  }

  redirect("/login");
}

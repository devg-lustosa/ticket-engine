"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ApiError } from "@/lib/api";
import { authErrorMessage } from "@/lib/auth-errors";
import { clientIp } from "@/lib/client-ip";
import { cpfOf, emailOf, newPasswordError, personName } from "@/lib/user-input";
import { ensureAccount } from "@/services/account.service";
import { byIp, clearExpiredRateLimits, enforceRateLimits, releaseRateLimits, type RateRule } from "@/services/rate-limit.service";

/** Texto de um campo; arquivos e campos ausentes viram "". */
function field(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** Mensagem do limite de tentativas, ou null se pode seguir. */
async function limited(rules: RateRule[]) {
  try { await enforceRateLimits(rules); return null; }
  catch (error) { if (error instanceof ApiError) return error.message; throw error; }
}

async function syncAccount(user: Parameters<typeof ensureAccount>[0]) {
  // Mesmo se falhar, o acesso continua: a sincronização é refeita no próximo login.
  try { await ensureAccount(user); }
  catch (error) { console.error("[auth] Erro ao sincronizar usuário:", error instanceof Error ? error.name : "UnknownError"); }
}

export async function login(_prevState: unknown, formData: FormData) {
  const email = emailOf(field(formData, "email"));
  const password = field(formData, "password");
  // O React limpa o formulário depois da ação: devolvemos o e-mail para não precisar digitar de novo.
  const values = { email: field(formData, "email").slice(0, 254) };
  if (!email || !password) return { error: "Informe e-mail e senha.", values };

  const requestHeaders = await headers();
  const rules: RateRule[] = [
    { name: "loginAccountIp", subject: email + "|" + (clientIp(requestHeaders) ?? "") },
    { name: "loginAccount", subject: email },
    byIp("loginIp", requestHeaders),
  ];
  const blocked = await limited(rules);
  if (blocked) return { error: blocked, values };
  if (Math.random() < 0.02) await clearExpiredRateLimits();

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) return { error: authErrorMessage(error), values };

  await releaseRateLimits(rules);
  if (data.user) await syncAccount(data.user);

  revalidatePath("/", "layout");
  redirect("/");
}

export async function signup(_prevState: unknown, formData: FormData) {
  const password = field(formData, "password");
  // Em caso de erro, devolvemos o que foi digitado (nunca as senhas) para a pessoa corrigir só o campo errado.
  const values = { name: field(formData, "name").slice(0, 120), cpf: field(formData, "cpf").slice(0, 20), email: field(formData, "email").slice(0, 254) };
  const email = emailOf(values.email), name = personName(field(formData, "name")), cpf = cpfOf(field(formData, "cpf"));

  if (!name) return { error: "Informe seu nome (de 2 a 120 caracteres).", values };
  if (!values.cpf) return { error: "CPF é obrigatório.", values };
  if (!cpf) return { error: "CPF inválido. Por favor, insira um CPF válido.", values };
  if (!email) return { error: "Informe um e-mail válido.", values };
  if (password !== field(formData, "confirmPassword")) return { error: "As senhas não coincidem.", values };
  const passwordError = newPasswordError(password);
  if (passwordError) return { error: passwordError, values };

  const blocked = await limited([{ name: "signupEmail", subject: email }, byIp("signupIp", await headers())]);
  if (blocked) return { error: blocked, values };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { name, cpf } } });
  if (error) return { error: authErrorMessage(error), values };

  // Com confirmação de e-mail ligada, o Supabase devolve um usuário fictício, sem identidades,
  // quando o e-mail já existe: não cria cadastro local para ele.
  if (data.user && data.user.identities?.length !== 0) await syncAccount(data.user);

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
  const values = { email: field(formData, "email").slice(0, 254) };
  const email = emailOf(values.email);
  if (!email) return { error: "Informe um e-mail válido.", values };
  const blocked = await limited([{ name: "passwordResetEmail", subject: email }, byIp("passwordResetIp", await headers())]);
  if (blocked) return { error: blocked, values };

  const supabase = await createClient();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${siteUrl}/api/auth/callback?next=/atualizar-senha`,
  });

  if (error) return { error: authErrorMessage(error), values };

  return { success: "E-mail de recuperação enviado! Verifique sua caixa de entrada." };
}

export async function updatePassword(_prevState: unknown, formData: FormData) {
  const password = field(formData, "password");
  const passwordError = newPasswordError(password);
  if (passwordError) return { error: passwordError };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sua sessão expirou. Peça um novo link de recuperação." };
  const blocked = await limited([{ name: "passwordChangeUser", subject: user.id }]);
  if (blocked) return { error: blocked };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: authErrorMessage(error) };
  // Quem tinha a senha antiga em outro aparelho perde o acesso.
  await supabase.auth.signOut({ scope: "others" });

  redirect("/login");
}
/** Erro do Supabase Auth como chega das chamadas (`AuthError`): código estável e mensagem em inglês. */
type AuthErrorLike = { code?: string | null; message?: string | null; status?: number | null };

const MESSAGES: Record<string, string> = {
  invalid_credentials: "E-mail ou senha incorretos.",
  email_not_confirmed: "Confirme seu e-mail antes de entrar. Procure a mensagem de confirmação na sua caixa de entrada.",
  user_banned: "Esta conta está bloqueada. Fale com o suporte.",
  user_not_found: "Não encontramos uma conta com esses dados.",
  user_already_exists: "Já existe uma conta com este e-mail. Entre ou use \"Esqueci a senha\".",
  email_exists: "Já existe uma conta com este e-mail. Entre ou use \"Esqueci a senha\".",
  email_address_invalid: "Informe um e-mail válido.",
  email_address_not_authorized: "Não foi possível enviar e-mail para este endereço.",
  weak_password: "A senha é fraca. Use pelo menos 8 caracteres, misturando letras e números.",
  same_password: "A nova senha precisa ser diferente da atual.",
  signup_disabled: "O cadastro está temporariamente desativado.",
  over_request_rate_limit: "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.",
  over_email_send_rate_limit: "Muitos e-mails enviados em pouco tempo. Aguarde alguns minutos e tente de novo.",
  otp_expired: "O link expirou. Peça um novo.",
  session_not_found: "Sua sessão expirou. Entre novamente.",
  reauthentication_needed: "Por segurança, entre novamente antes de trocar a senha.",
  captcha_failed: "Não foi possível confirmar que você não é um robô. Tente de novo.",
  validation_failed: "Confira os dados informados.",
};

/** Mensagens antigas que chegam sem código. */
const BY_MESSAGE: [RegExp, string][] = [
  [/invalid login credentials/i, MESSAGES.invalid_credentials],
  [/email not confirmed/i, MESSAGES.email_not_confirmed],
  [/already (been )?registered|already exists/i, MESSAGES.user_already_exists],
  [/password should be at least/i, "A senha é muito curta. Use pelo menos 8 caracteres."],
  [/rate limit|too many/i, MESSAGES.over_request_rate_limit],
];

/** Mensagem em português para mostrar ao usuário. Códigos desconhecidos recebem um texto genérico. */
export function authErrorMessage(error: AuthErrorLike, fallback = "Não foi possível concluir agora. Tente novamente.") {
  if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
  const text = error.message ?? "";
  for (const [pattern, message] of BY_MESSAGE) if (pattern.test(text)) return message;
  if (error.status === 429) return MESSAGES.over_request_rate_limit;
  return fallback;
}

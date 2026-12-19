import { isValidCPF } from "@/lib/cpf";
import { digitsOnly } from "@/lib/document";

/** Caracteres de controle e os que invertem a direção do texto, usados para disfarçar nomes. */
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;

/** Nome de pessoa sem espaços repetidos, de 2 a 120 caracteres; null se inválido. */
export function personName(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  const name = value.trim().replace(/ +/g, " ");
  return name.length >= 2 && name.length <= 120 && !UNSAFE_TEXT.test(name) ? name : null;
}

/** Nickname em minúsculas, de 3 a 20 letras, números, ponto ou underline; null se inválido. */
export function nicknameOf(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9_.]{3,20}$/i.test(value) ? value.toLowerCase() : null;
}

/** Nome de um aparelho da portaria, de 1 a 40 caracteres; null se inválido. */
export function deviceNameOf(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 200) return null;
  const name = value.trim().replace(/ +/g, " ");
  return name.length >= 1 && name.length <= 40 && !UNSAFE_TEXT.test(name) ? name : null;
}

/** CPF válido só com dígitos; null se inválido. */
export function cpfOf(value: unknown): string | null {
  return typeof value === "string" && value.length <= 20 && isValidCPF(value) ? digitsOnly(value) : null;
}

export function emailOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Senha nova: de 8 a 72 caracteres (o que o Supabase Auth guarda). Devolve a mensagem de erro ou null. */
export function newPasswordError(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 8) return "A senha deve ter no mínimo 8 caracteres.";
  if (Buffer.byteLength(value) > 72) return "A senha deve ter no máximo 72 caracteres.";
  return null;
}

/** Destino interno depois do login. Endereços de outros sites viram "/". */
export function internalPath(value: string | null, origin: string): string {
  if (!value || !/^\/(?![/\\])/.test(value)) return "/";
  try {
    const url = new URL(value, origin);
    return url.origin === origin ? url.pathname + url.search : "/";
  } catch { return "/"; }
}
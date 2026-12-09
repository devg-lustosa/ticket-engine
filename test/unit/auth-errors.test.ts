import { describe, expect, it } from "vitest";
import { authErrorMessage } from "@/lib/auth-errors";

describe("mensagens de erro do login e do cadastro", () => {
  it("deveTraduzirPeloCodigoDoSupabase", () => {
    expect(authErrorMessage({ code: "invalid_credentials", message: "Invalid login credentials" })).toBe("E-mail ou senha incorretos.");
    expect(authErrorMessage({ code: "user_already_exists", message: "User already registered" })).toContain("Já existe uma conta");
    expect(authErrorMessage({ code: "weak_password", message: "Password is known to be weak" })).toContain("senha é fraca");
  });
  it("deveTraduzirMensagensQueChegamSemCodigo", () => {
    expect(authErrorMessage({ message: "Invalid login credentials" })).toBe("E-mail ou senha incorretos.");
    expect(authErrorMessage({ message: "Password should be at least 6 characters." })).toContain("muito curta");
    expect(authErrorMessage({ message: "whatever", status: 429 })).toContain("Muitas tentativas");
  });
  it("deveNuncaMostrarIngles", () => {
    expect(authErrorMessage({ code: "unexpected_failure", message: "Database error saving new user" })).toBe("Não foi possível concluir agora. Tente novamente.");
    expect(authErrorMessage({})).toBe("Não foi possível concluir agora. Tente novamente.");
  });
});

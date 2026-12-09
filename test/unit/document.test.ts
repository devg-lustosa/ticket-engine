import { describe, expect, it } from "vitest";
import { formatDocument, formatPhone, isValidCNPJ, normalizeDocument, normalizePhone } from "@/lib/document";
import { organizerRequestInput } from "@/services/organizer-request.service";

const valid = { name: "  Atlética   Exemplo ", type: "ATHLETIC", document: "11.222.333/0001-81", city: "Campinas", state: "sp", contactName: "Maria Souza", contactPhone: "+55 (19) 99876-5432" };

describe("documento e telefone do cadastro de organizador", () => {
  it("deveValidarCnpjPelosDigitosVerificadores", () => {
    expect(isValidCNPJ("11.222.333/0001-81")).toBe(true);
    expect(isValidCNPJ("11.222.333/0001-82")).toBe(false);
    expect(isValidCNPJ("11111111111111")).toBe(false);
    expect(isValidCNPJ("1122233300018")).toBe(false);
  });
  it("deveAceitarCpfOuCnpjGuardandoSoDigitos", () => {
    expect(normalizeDocument("529.982.247-25")).toBe("52998224725");
    expect(normalizeDocument("11.222.333/0001-81")).toBe("11222333000181");
    expect(normalizeDocument("529.982.247-26")).toBeNull();
    expect(normalizeDocument("123")).toBeNull();
    expect(formatDocument("52998224725")).toBe("529.982.247-25");
    expect(formatDocument("11222333000181")).toBe("11.222.333/0001-81");
  });
  it("deveExigirTelefoneComDdd", () => {
    expect(normalizePhone("(19) 99876-5432")).toBe("19998765432");
    expect(normalizePhone("+55 19 3232-1010")).toBe("1932321010");
    expect(normalizePhone("99876-5432")).toBeNull();
    expect(normalizePhone("(01) 99876-5432")).toBeNull();
    expect(normalizePhone("(19) 89876-5432")).toBeNull();
    expect(formatPhone("19998765432")).toBe("(19) 99876-5432");
  });
  it("deveNormalizarOFormularioQueroVenderIngressos", () => {
    expect(organizerRequestInput(valid)).toEqual({ name: "Atlética Exemplo", type: "ATHLETIC", document: "11222333000181", city: "Campinas", state: "SP", contactName: "Maria Souza", contactPhone: "19998765432" });
  });
  it("deveRecusarCamposInvalidosComMensagemClara", () => {
    expect(() => organizerRequestInput({ ...valid, type: "ADMIN" })).toThrow("Escolha o tipo");
    expect(() => organizerRequestInput({ ...valid, document: "000.000.000-00" })).toThrow("CPF ou CNPJ válido");
    expect(() => organizerRequestInput({ ...valid, state: "XX" })).toThrow("UF");
    expect(() => organizerRequestInput({ ...valid, name: "AB" })).toThrow("Nome da organização");
    expect(() => organizerRequestInput({ ...valid, contactPhone: "123" })).toThrow("DDD");
  });
});

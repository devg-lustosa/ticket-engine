/**
 * Taxa da plataforma por contrato (TE-04). Valores em centavos e pontos-base (1000 = 10%).
 * Funções puras: o checkout, o repasse no Asaas e os relatórios usam a mesma regra.
 */

/** Taxa de pedidos antigos, gravados antes da TE-04 sem taxa. */
export const LEGACY_FEE_BPS = 1000;
/** Limite aceito do administrador: acima disso é quase certamente erro de digitação. */
export const MAX_FEE_BPS = 5000;

/**
 * Taxa de um pedido: o percentual do contrato sobre o valor pago, com o mínimo por ingresso
 * pago quando houver, e nunca acima do próprio pedido. Pedido gratuito não paga taxa.
 */
export function platformFeeCents(amountCents: number, paidTickets: number, bps: number, minPerTicketCents: number | null) {
  if (amountCents <= 0) return 0;
  const percent = Math.round(amountCents * bps / 10000);
  const minimum = minPerTicketCents ? minPerTicketCents * paidTickets : 0;
  return Math.min(amountCents, Math.max(percent, minimum));
}

/**
 * Parte do organizador no split do Asaas, em percentual com até 4 casas (limite do Asaas).
 * O Asaas aplica o percentual sobre o valor líquido da cobrança, como antes da TE-04
 * (organizador e plataforma dividem a taxa do Asaas na mesma proporção).
 * Arredonda para baixo: a sobra de centavos fica com a plataforma, nunca falta no split.
 */
export function organizerSharePercent(amountCents: number, feeCents: number) {
  if (amountCents <= 0) return 0;
  // Conta inteira (centésimos de milésimo de ponto) para 90% sair 90, e não 89,9999.
  return Math.floor((amountCents - feeCents) * 1_000_000 / amountCents) / 10000;
}

/** "7,5%" a partir de pontos-base. */
export function formatFeeBps(bps: number) {
  return (bps / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";
}

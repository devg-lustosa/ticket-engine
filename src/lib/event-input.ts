import { ApiError } from "@/lib/api";
import { decodeImage, displayableImage } from "@/lib/images";
import { fromCents, toCents } from "@/lib/money";

function text(value: unknown, label: string, max: number, required = false): string | null {
  if (value == null || value === "") { if (required) throw new ApiError(400, `Preencha ${label}.`); return null; }
  if (typeof value !== "string" || value.length > max || value.includes("\u0000") || (required && !value.trim())) throw new ApiError(400, `Confira ${label}: até ${max} caracteres.`);
  return value.trim() || null;
}

function date(value: unknown, label: string, required = false): Date | null {
  const raw = text(value, label, 40, required);
  if (!raw) return null;
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) throw new ApiError(400, "Data inválida.");
  return parsed;
}

function batch(raw: unknown, index: number) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ApiError(400, "Lote inválido.");
  const value = raw as Record<string, unknown>;
  let cents: number;
  try { cents = toCents(String(value.price)); } catch { throw new ApiError(400, "Preço inválido."); }
  if (cents > 9999999999 || !Number.isInteger(value.totalQty) || Number(value.totalQty) < 1 || Number(value.totalQty) > 10000000) throw new ApiError(400, "Capacidade ou preço inválido.");
  const startAt = date(value.startAt, "o início das vendas"), endAt = date(value.endAt, "o término das vendas");
  if (startAt && endAt && startAt >= endAt) throw new ApiError(400, "O início das vendas deve anteceder o término.");
  return { name: text(value.name, "o nome do lote", 200, true)!, price: fromCents(cents), totalQty: Number(value.totalQty), startAt, endAt, sortOrder: index };
}

/** Capa enviada pelo aparelho (conferida pelos bytes) ou link de um site permitido. */
function cover(value: unknown): string | null {
  if (value == null || value === "") return null;
  if (typeof value === "string" && value.startsWith("data:")) {
    const image = decodeImage(value);
    if (!image) throw new ApiError(400, "A capa precisa ser uma imagem PNG, JPEG ou WebP.");
    return `data:${image.mime};base64,${image.data.toString("base64")}`;
  }
  const link = displayableImage(value);
  if (!link) throw new ApiError(400, "Este link de capa não é aceito. Envie a imagem do seu aparelho ou use um link de images.unsplash.com.");
  return link;
}

/** Valida a criação e a edição de um evento. Na edição, endereço e capa que não mudaram são mantidos como estão. */
export function eventInput(body: Record<string, unknown>, current?: { slug: string; coverImage: string | null }) {
  if (!Array.isArray(body.batches) || body.batches.length > 100) throw new ApiError(400, "Lotes inválidos.");
  const batches = body.batches.map(batch);
  if (new Set(batches.map(item => item.name.toLowerCase())).size !== batches.length) throw new ApiError(400, "Nomes de lotes repetidos.");
  const slug = text(body.slug, "o endereço do evento", 200, true)!;
  if (slug !== current?.slug && !/^[a-z0-9-]+$/.test(slug)) throw new ApiError(400, "Endereço do evento inválido: use letras minúsculas, números e hífens.");
  const data = {
    title: text(body.title, "o nome do evento", 200, true)!, slug, date: date(body.date, "a data do evento", true)!, doorsOpen: date(body.doorsOpen, "a abertura da casa"),
    venue: text(body.venue, "o local", 200, true)!, address: text(body.address, "o endereço", 300), city: text(body.city, "a cidade", 120), state: text(body.state, "o estado", 60),
    description: text(body.description, "a descrição", 10000),
    coverImage: current && body.coverImage && body.coverImage === current.coverImage ? current.coverImage : cover(body.coverImage),
  };
  return { data, batches };
}
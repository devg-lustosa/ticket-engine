import { imageHosts } from "@/config/image-hosts";

const SIGNATURES = [
  { mime: "image/png", extension: "png", matches: (data: Buffer) => data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/jpeg", extension: "jpg", matches: (data: Buffer) => data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { mime: "image/webp", extension: "webp", matches: (data: Buffer) => data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP" },
] as const;

/**
 * Lê uma imagem enviada em base64. O tipo vem dos primeiros bytes do arquivo, não do que o
 * navegador declarou: HTML e SVG (que podem conter scripts) são recusados. null se não for PNG, JPEG ou WebP.
 */
export function decodeImage(value: unknown) {
  if (typeof value !== "string") return null;
  const comma = value.indexOf(",");
  if (comma < 0 || !/^data:image\/[a-z0-9.+-]{1,20};base64$/i.test(value.slice(0, comma))) return null;
  const encoded = value.slice(comma + 1);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const data = Buffer.from(encoded, "base64");
  const type = SIGNATURES.find(item => item.matches(data));
  return type ? { data, mime: type.mime, extension: type.extension } : null;
}

/**
 * Endereço de imagem que o `next/image` aceita, ou null. Um caminho com "?" faz o componente
 * lançar erro e derruba a página inteira, então nada fora do padrão chega à tela.
 */
export function displayableImage(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (value.startsWith("data:")) return /^data:image\/(png|jpe?g|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value) ? value : null;
  if (value.startsWith("/")) return /^\/(?!\/)[\w./-]+$/.test(value) && !value.includes("..") ? value : null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (/\s/.test(value) || url.username || url.password) return null;
  return imageHosts().some(host => host.protocol + ":" === url.protocol && host.hostname === url.hostname) ? value : null;
}
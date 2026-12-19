import { isIP } from "node:net";

/**
 * IP de quem fez a requisição. Usa o último endereço de `x-forwarded-for`: é o que o proxy
 * mais próximo (Vercel, por exemplo) acrescentou; os anteriores podem ter sido escritos pelo cliente.
 */
export function clientIp(headers: Pick<Headers, "get">): string | null {
  const ip = headers.get("x-forwarded-for")?.split(",").pop()?.trim();
  return ip && isIP(ip) ? ip : null;
}

/** Em IPv6 uma pessoa controla um bloco /64 inteiro; o limite vale para o bloco. */
export function ipNetwork(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(":") + "::/64";
}
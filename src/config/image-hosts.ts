/** Sites de onde o `next/image` pode carregar imagens. Usado também para validar capas e fotos. */
export function imageHosts(supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL) {
  const hosts = [
    { protocol: "https", hostname: "images.unsplash.com" },
    // Foto da conta Google de quem entra com Google.
    { protocol: "https", hostname: "lh3.googleusercontent.com" },
    { protocol: "https", hostname: "seivtbhepctfxeiubnnv.supabase.co" },
  ] as { protocol: "http" | "https"; hostname: string }[];
  if (supabaseUrl) {
    const url = new URL(supabaseUrl);
    const protocol = url.protocol === "http:" ? "http" : "https";
    if (!hosts.some(host => host.protocol === protocol && host.hostname === url.hostname)) hosts.push({ protocol, hostname: url.hostname });
  }
  return hosts;
}
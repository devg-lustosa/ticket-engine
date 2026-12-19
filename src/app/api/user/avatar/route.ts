import { NextResponse } from "next/server";
import { createClient as createSupabaseAdmin } from "@supabase/supabase-js";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { decodeImage } from "@/lib/images";
import { prisma } from "@/lib/prisma";
import { enforceRateLimits } from "@/services/rate-limit.service";

/** O recorte do site gera um JPEG de 300×300, bem abaixo disto. */
const MAX_BYTES = 2 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "avatarUser", subject: actor.id }]);
    const { imageBase64 } = await jsonBody(request, Math.ceil(MAX_BYTES * 4 / 3) + 1024);
    const image = decodeImage(imageBase64);
    if (!image) throw new ApiError(400, "Envie uma foto PNG, JPEG ou WebP.");
    if (image.data.length > MAX_BYTES) throw new ApiError(413, "A foto não pode ter mais que 2 MB.");

    // O bucket não tem políticas públicas de escrita: só o servidor envia.
    const bucket = createSupabaseAdmin(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }).storage.from("avatars");
    // Nome, extensão e tipo são definidos aqui; nada vem do que o navegador declarou.
    const fileName = `${actor.authId}-${Date.now()}.${image.extension}`;
    const { error } = await bucket.upload(fileName, image.data, { contentType: image.mime });
    if (error) {
      console.error("[avatar] Storage recusou o envio:", error.name);
      throw new ApiError(502, "Não foi possível salvar a foto agora. Tente novamente.");
    }

    const { data: { publicUrl } } = bucket.getPublicUrl(fileName);
    await prisma.user.update({ where: { id: actor.id }, data: { avatarUrl: publicUrl } });

    return NextResponse.json({ success: true, avatarUrl: publicUrl });
  } catch (error) { return apiError(error); }
}
import { NextResponse } from "next/server";
import { ApiError, apiError, assertSameOrigin, jsonBody, requireActor } from "@/lib/api";
import { authErrorMessage } from "@/lib/auth-errors";
import { createClient } from "@/lib/supabase/server";
import { newPasswordError } from "@/lib/user-input";
import { enforceRateLimits } from "@/services/rate-limit.service";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireActor();
    await enforceRateLimits([{ name: "passwordChangeUser", subject: actor.authId }]);
    const { password } = await jsonBody(request, 2048);
    const invalid = newPasswordError(password);
    if (invalid) throw new ApiError(400, invalid);

    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ password: password as string });
    if (error) throw new ApiError(400, authErrorMessage(error));
    // Quem tinha a senha antiga em outro aparelho perde o acesso.
    await supabase.auth.signOut({ scope: "others" });

    return NextResponse.json({ success: true });
  } catch (error) { return apiError(error); }
}
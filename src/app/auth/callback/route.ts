import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { authReturnPath } from "@/lib/authReturnPath";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = authReturnPath(searchParams.get("next"));

  if (code) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        return NextResponse.redirect(new URL(next, origin));
      }
    } catch (err) {
      console.error("[auth/callback] exchange error:", err);
    }
  }

  // Redirect to login with error code if failed
  return NextResponse.redirect(new URL("/login?error=callback", origin));
}

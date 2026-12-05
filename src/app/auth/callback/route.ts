import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/infrastructure/http/safe-next";
import { siteOrigin } from "@/infrastructure/http/site-origin";
import { createServerSupabase } from "@/infrastructure/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const origin = siteOrigin(request);
  const fail = () => NextResponse.redirect(new URL("/sign-in?error=link_expired", origin));
  const code = searchParams.get("code");
  if (!code) return fail();

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return fail();

  return NextResponse.redirect(new URL(safeNextPath(searchParams.get("next")), origin));
}

import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/infrastructure/http/safe-next";
import { createServerSupabase } from "@/infrastructure/supabase/server";

export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const fail = () => NextResponse.redirect(new URL("/sign-in?error=link_expired", origin));
  const code = searchParams.get("code");
  if (!code) return fail();

  const supabase = await createServerSupabase();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return fail();

  return NextResponse.redirect(new URL(safeNextPath(searchParams.get("next")), origin));
}

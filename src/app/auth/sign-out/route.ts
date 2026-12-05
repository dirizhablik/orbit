import { NextResponse, type NextRequest } from "next/server";
import { siteOrigin } from "@/infrastructure/http/site-origin";
import { createServerSupabase } from "@/infrastructure/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabase();
  await supabase.auth.signOut({ scope: "local" });
  // 303 so the browser follows the POST with a GET.
  return NextResponse.redirect(new URL("/sign-in", siteOrigin(request)), 303);
}

import { NextResponse, type NextRequest } from "next/server";
import { hasSupabaseEnv } from "@/utils/supabase/config";
import { updateSession } from "@/utils/supabase/middleware";

export async function proxy(request: NextRequest) {
  if (!hasSupabaseEnv) return NextResponse.next();
  return updateSession(request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|tesseract|tessdata|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|wasm)$).*)",
  ],
};

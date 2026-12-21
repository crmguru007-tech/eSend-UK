import { NextResponse } from "next/server";
import { publicProviders } from "@/lib/sso";

/** W1: the sign-in buttons the login page shows. Labels only. */
export async function GET() {
  return NextResponse.json({ providers: publicProviders() }, { headers: { "Cache-Control": "no-store" } });
}

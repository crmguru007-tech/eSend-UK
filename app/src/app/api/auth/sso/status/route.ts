import { NextResponse } from "next/server";
import { publicProviders } from "@/lib/sso";

/** W1: whether single sign-on is configured. Providers come from SSO_PROVIDERS (see src/lib/sso.ts). */
export async function GET() {
  const providers = publicProviders();
  return NextResponse.json({ enabled: providers.length > 0, providers });
}

import { NextResponse } from "next/server";

/**
 * Basic health check endpoint for local smoke tests and Cloudflare Workers monitoring.
 */
export async function GET() {
  return NextResponse.json({
    status: "ok",
    service: "polaris",
  });
}

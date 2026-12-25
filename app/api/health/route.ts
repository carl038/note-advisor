import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { missingEnv } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const time = new Date().toISOString();
  const missing = missingEnv();
  if (missing.length) {
    return NextResponse.json({ ok: false, db: "unknown", missing, time }, { status: 503 });
  }
  try {
    await pool.query("select 1");
    return NextResponse.json({ ok: true, db: "up", llm: "configured", time });
  } catch (e) {
    return NextResponse.json({ ok: false, db: "down", error: (e as Error).message, time }, { status: 503 });
  }
}

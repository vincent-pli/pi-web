import { NextResponse } from "next/server";
import { homedir } from "os";
import { defaultCwdRoot } from "@/lib/default-cwd";

export async function GET() {
  return NextResponse.json({ home: homedir(), filesRoot: defaultCwdRoot() });
}

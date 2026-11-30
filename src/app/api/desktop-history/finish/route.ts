import { readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { decodeDesktopHistoryReturn, hasSessionTiming } from "@/lib/desktopHistory";
import config from "../../../../../desktop/src-tauri/tauri.conf.json";
import { POST } from "../route";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const ticket = url.searchParams.get("ticket");
  const base = process.env.LOCALAPPDATA;
  const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

  if (!["localhost", "127.0.0.1"].includes(url.hostname) || !base
    || !ticket || !/^[a-f0-9]{32}$/.test(ticket)) {
    return new Response("Invalid local LOCKIN handoff.", { status: 404, headers });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    const login = new URL("/login", url);
    login.searchParams.set("next", url.pathname + url.search);
    return NextResponse.redirect(login, { status: 303, headers });
  }

  const file = path.join(base, config.identifier, "pending-history", ticket + ".txt");
  let encoded: string;
  try {
    encoded = await readFile(file, "utf8");
  } catch {
    return new Response("This LOCKIN handoff is no longer available. Open History to check your saved sessions.",
      { status: 404, headers });
  }

  const recap = decodeDesktopHistoryReturn(encoded);
  if (!recap || !hasSessionTiming(recap)) {
    return new Response("The widget returned a recap without session timing. Rebuild the widget and start a new session.",
      { status: 422, headers });
  }
  if (recap.accountId && recap.accountId !== user.id) {
    return new Response("Sign in to the account that started this session, then reopen this address.",
      { status: 403, headers });
  }

  const result = await POST(new Request(new URL("/api/desktop-history", url), {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: url.origin },
    body: JSON.stringify({ ...recap, accountId: user.id }),
  }));
  if (!result.ok) {
    return new Response("LOCKIN kept your recap. Reload this page to retry the save.",
      { status: result.status, headers });
  }

  await unlink(file).catch(() => {});
  return NextResponse.redirect(new URL("/history", url), { status: 303, headers });
}

import { handle, HttpError, json, requireUser } from "@/lib/api/http";
import { hasSessionTiming, parseDesktopRecap } from "@/lib/desktopHistory";

export const GET = handle(async () => {
  const { supabase, userId } = await requireUser();
  const [records, overview] = await Promise.all([
    supabase
      .from("desktop_focus_sessions")
      .select(
        "id, finished_at_ms, elapsed_ms, distracted_ms, away_ms, eyes_closed_ms, phone_count, phone_visible_ms, activity",
      )
      .eq("user_id", userId)
      .order("finished_at_ms", { ascending: false })
      .order("id", { ascending: false })
      .limit(100),
    supabase.rpc("desktop_focus_overview"),
  ]);
  if (records.error) throw records.error;
  if (overview.error) throw overview.error;

  const history = records.data.map((row) => ({
    id: row.id,
    accountId: userId,
    finishedAt: row.finished_at_ms,
    elapsedMs: row.elapsed_ms,
    distractedMs: row.distracted_ms,
    awayMs: row.away_ms,
    eyesClosedMs: row.eyes_closed_ms,
    phoneCount: row.phone_count,
    phoneVisibleMs: row.phone_visible_ms,
    activity: row.activity,
  }));
  return json({ accountId: userId, history, overview: overview.data });
});

export const POST = handle(async (request: Request) => {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    throw new HttpError(403, "invalid_origin");
  }
  const { supabase, userId } = await requireUser();
  const content = await request.text();
  if (content.length > 16_384) throw new HttpError(413, "recap_too_large");

  let payload: unknown;
  try {
    payload = JSON.parse(content);
  } catch {
    throw new HttpError(400, "invalid_json");
  }

  const recap = parseDesktopRecap(payload);
  if (!recap || !hasSessionTiming(recap))
    throw new HttpError(422, "invalid_recap");
  if (recap.accountId !== userId) throw new HttpError(403, "account_mismatch");

  const { error } = await supabase.from("desktop_focus_sessions").upsert(
    {
      user_id: userId,
      id: recap.id,
      finished_at_ms: recap.finishedAt,
      elapsed_ms: recap.elapsedMs,
      distracted_ms: recap.distractedMs,
      away_ms: recap.awayMs,
      eyes_closed_ms: recap.eyesClosedMs,
      phone_count: recap.phoneCount,
      phone_visible_ms: recap.phoneVisibleMs,
      activity: recap.activity,
    },
    { onConflict: "user_id,id", ignoreDuplicates: true },
  );
  if (error) throw error;
  return json({ saved: true });
});

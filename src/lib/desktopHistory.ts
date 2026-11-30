export type Activity = {
  kind: "app" | "site" | "other";
  name: string;
  ms: number;
};

export type DesktopRecap = {
  id: string;
  accountId: string | null;
  finishedAt: number | null;
  elapsedMs: number | null;
  distractedMs: number | null;
  phoneVisibleMs: number | null;
  awayMs: number;
  eyesClosedMs: number;
  phoneCount: number | null;
  activity: Activity[];
};

export type TimedDesktopRecap = DesktopRecap & {
  finishedAt: number;
  elapsedMs: number;
  distractedMs: number;
  phoneVisibleMs: number | null;
};

export type DesktopOverview = {
  totalMs: number;
  focusMs: number;
  top: Activity[];
  count: number;
};

export const emptyOverview: DesktopOverview = {
  totalMs: 0,
  focusMs: 0,
  top: [],
  count: 0,
};
export const desktopHistoryKey = "lockin.desktop.history.v1";
export const pendingKey = (id: string) => "lockin.desktop.pending.v1." + id;
export const accountPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxSessionMs = 7 * 24 * 60 * 60 * 1_000;
const sessionPattern = /^[a-f0-9]{32}$/;

function isCount(value: unknown, max = maxSessionMs): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= max
  );
}

export function parseDesktopRecap(
  value: unknown,
  legacy = false,
): DesktopRecap | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<DesktopRecap>;
  const { awayMs, eyesClosedMs, phoneCount } = record;
  if (
    !isCount(awayMs) ||
    !isCount(eyesClosedMs) ||
    (phoneCount !== null && !isCount(phoneCount)) ||
    !Array.isArray(record.activity) ||
    record.activity.length > 41 ||
    !record.activity.every(
      (item) =>
        item &&
        ["app", "site", "other"].includes(item.kind) &&
        typeof item.name === "string" &&
        item.name.trim().length > 0 &&
        item.name.length <= 253 &&
        !/[\u0000-\u001f\u007f]/.test(item.name) &&
        isCount(item.ms),
    )
  )
    return null;
  const activity = record.activity.map(({ kind, name, ms }) => ({
    kind,
    name,
    ms,
  }));

  const accountId = record.accountId ?? null;
  if (
    accountId !== null &&
    (typeof accountId !== "string" || !accountPattern.test(accountId))
  )
    return null;
  const elapsedMs = record.elapsedMs ?? null;
  const distractedMs = record.distractedMs ?? null;
  const phoneVisibleMs = record.phoneVisibleMs ?? null;
  if (elapsedMs === null) {
    if (distractedMs !== null || phoneVisibleMs !== null || accountId !== null)
      return null;
  } else if (
    !isCount(elapsedMs) ||
    !isCount(distractedMs, elapsedMs) ||
    (phoneVisibleMs !== null && !isCount(phoneVisibleMs, distractedMs)) ||
    awayMs > elapsedMs ||
    eyesClosedMs > elapsedMs
  )
    return null;
  const metrics = {
    accountId,
    elapsedMs,
    distractedMs,
    phoneVisibleMs,
    awayMs,
    eyesClosedMs,
    phoneCount,
    activity,
  };

  if (
    typeof record.id === "string" &&
    sessionPattern.test(record.id) &&
    isCount(record.finishedAt, 8_640_000_000_000_000)
  ) {
    return { id: record.id, finishedAt: record.finishedAt, ...metrics };
  }
  if (
    legacy &&
    (record.id === undefined || record.id === "legacy-last") &&
    elapsedMs === null
  ) {
    return { id: "legacy-last", finishedAt: null, ...metrics };
  }
  return null;
}

export function hasSessionTiming(
  recap: DesktopRecap,
): recap is TimedDesktopRecap {
  return (
    recap.finishedAt !== null &&
    recap.elapsedMs !== null &&
    recap.distractedMs !== null
  );
}

function parseJson(raw: string | null): unknown {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function readRecaps(storage: Storage, key: string, legacy = false) {
  const stored = parseJson(storage.getItem(key));
  if (!Array.isArray(stored)) return [];
  return stored
    .map((value) => parseDesktopRecap(value, legacy))
    .filter((value): value is DesktopRecap => value !== null);
}

export function readDesktopHistory(storage: Storage) {
  const records = readRecaps(storage, desktopHistoryKey, true);
  const legacy = parseDesktopRecap(
    parseJson(storage.getItem("lockin.desktop.dashboard-recap.v1")),
    true,
  );
  if (legacy && !records.some((recap) => recap.id === legacy.id))
    records.push(legacy);
  return records.filter((recap) => recap.accountId === null);
}

export function decodeDesktopHistoryReturn(encoded: string) {
  if (encoded.length > 1600 || !/^[a-zA-Z0-9_-]+$/.test(encoded)) return null;
  try {
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (value) => value.charCodeAt(0));
    return parseDesktopRecap(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

export function mergeDesktopHistory(
  history: DesktopRecap[],
  recap: DesktopRecap,
) {
  return [recap, ...history.filter((item) => item.id !== recap.id)];
}

export function summarizeDesktopHistory(
  history: DesktopRecap[],
): DesktopOverview {
  let totalMs = 0;
  let focusMs = 0;
  const usage = new Map<string, Activity>();
  for (const recap of history) {
    if (!hasSessionTiming(recap)) continue;
    totalMs += recap.elapsedMs;
    focusMs += recap.elapsedMs - recap.distractedMs;
    for (const item of recap.activity) {
      if (item.kind === "other" || item.ms === 0) continue;
      const key = item.kind + ":" + item.name.toLowerCase();
      const existing = usage.get(key);
      if (existing) existing.ms += item.ms;
      else usage.set(key, { ...item });
    }
  }
  const top = [...usage.values()]
    .sort((a, b) => b.ms - a.ms || a.name.localeCompare(b.name))
    .slice(0, 3);
  return { totalMs, focusMs, top, count: history.length };
}

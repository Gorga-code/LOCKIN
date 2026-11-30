"use client";

import { useEffect, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  decodeDesktopHistoryReturn,
  desktopHistoryKey,
  emptyOverview,
  hasSessionTiming,
  mergeDesktopHistory,
  parseDesktopRecap,
  pendingKey,
  readDesktopHistory,
  summarizeDesktopHistory,
  type DesktopOverview,
  type DesktopRecap,
} from "@/lib/desktopHistory";

function clock(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

function storePending(recap: DesktopRecap) {
  if (!recap.accountId) return;
  localStorage.setItem(
    pendingKey(recap.accountId) + ":" + recap.id,
    JSON.stringify(recap),
  );
}

function pendingFor(accountId: string) {
  const list: DesktopRecap[] = [];
  const prefix = pendingKey(accountId) + ":";
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const recap = parseDesktopRecap(
        JSON.parse(localStorage.getItem(key) ?? "null"),
      );
      if (recap?.accountId === accountId && key === prefix + recap.id)
        list.push(recap);
    } catch {
      /* Skip an unreadable entry. */
    }
  }
  return list;
}

type Issue =
  "historyStorage" | "historyInvalid" | "cloudUnavailable" | "syncPending";

export function DesktopSessionHistory({
  accountId = null,
}: {
  accountId?: string | null;
}) {
  const t = useTranslations("desktopFocus");
  const format = useFormatter();
  const [data, setData] = useState<{
    history: DesktopRecap[];
    overview: DesktopOverview;
  } | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [differentAccount, setDifferentAccount] = useState(false);
  const [unlinked, setUnlinked] = useState<DesktopRecap | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let controller: AbortController | undefined;

    async function load() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      let problem: Issue | null = null;
      let local: DesktopRecap[] = [];
      const encoded = new URLSearchParams(location.hash.slice(1)).get(
        "lockin-recap",
      );
      const incoming = encoded ? decodeDesktopHistoryReturn(encoded) : null;
      if (encoded && !incoming) problem = "historyInvalid";

      let pending: DesktopRecap[] = [];
      try {
        if (!accountId || (incoming && !incoming.accountId))
          local = readDesktopHistory(localStorage);
        if (incoming) {
          if (incoming.accountId) {
            setDifferentAccount(incoming.accountId !== accountId);
            storePending(incoming);
          } else {
            local = mergeDesktopHistory(local, incoming);
            localStorage.setItem(desktopHistoryKey, JSON.stringify(local));
            if (accountId && hasSessionTiming(incoming)) setUnlinked(incoming);
          }
          window.history.replaceState(
            window.history.state,
            "",
            location.pathname + location.search,
          );
        }
        if (accountId) pending = pendingFor(accountId);
      } catch {
        problem = "historyStorage";
        if (incoming && incoming.accountId === accountId && accountId)
          pending = [incoming];
      }

      if (!accountId) {
        setData({ history: local, overview: summarizeDesktopHistory(local) });
        setIssue(problem);
        return;
      }

      try {
        for (const recap of pending) {
          const response = await fetch("/api/desktop-history", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(recap),
            signal,
          });
          if (!response.ok) {
            problem ??= "syncPending";
            continue;
          }
          try {
            localStorage.removeItem(pendingKey(accountId) + ":" + recap.id);
          } catch {
            /* Repeat saves are idempotent. */
          }
          if (
            incoming?.id === recap.id &&
            incoming.accountId === accountId &&
            new URLSearchParams(location.hash.slice(1)).get("lockin-recap") ===
              encoded
          ) {
            window.history.replaceState(
              window.history.state,
              "",
              location.pathname + location.search,
            );
          }
        }

        const response = await fetch("/api/desktop-history", {
          cache: "no-store",
          signal,
        });
        if (!response.ok) throw new Error("Could not load account history");
        const result = (await response.json()) as {
          accountId: string;
          history: unknown[];
          overview: DesktopOverview;
        };
        if (result.accountId !== accountId) throw new Error("Account changed");
        const history = result.history
          .map((entry) => parseDesktopRecap(entry))
          .filter(
            (entry): entry is DesktopRecap =>
              entry !== null && entry.accountId === accountId,
          );
        if (!signal.aborted) setData({ history, overview: result.overview });
      } catch {
        if (!signal.aborted) setData(null);
        problem ??= pending.length ? "syncPending" : "cloudUnavailable";
      }
      if (!signal.aborted) setIssue(problem);
    }

    const reload = () => void load();
    reload();
    window.addEventListener("hashchange", reload);
    window.addEventListener("online", reload);
    return () => {
      controller?.abort();
      window.removeEventListener("hashchange", reload);
      window.removeEventListener("online", reload);
    };
  }, [accountId, revision]);

  function saveUnlinked() {
    if (!accountId || !unlinked) return;
    try {
      storePending({ ...unlinked, accountId });
      setUnlinked(null);
      setRevision((value) => value + 1);
    } catch {
      setIssue("historyStorage");
    }
  }

  function period(ms: number) {
    const seconds = Math.floor(ms / 1000);
    return format.list(
      [
        ...(seconds >= 3600
          ? [
              format.number(Math.floor(seconds / 3600), {
                style: "unit",
                unit: "hour",
                unitDisplay: "narrow",
              }),
            ]
          : []),
        ...(seconds >= 60
          ? [
              format.number(Math.floor(seconds / 60) % 60, {
                style: "unit",
                unit: "minute",
                unitDisplay: "narrow",
              }),
            ]
          : []),
        ...(seconds < 60 || seconds % 60 > 0
          ? [
              format.number(seconds % 60, {
                style: "unit",
                unit: "second",
                unitDisplay: "narrow",
              }),
            ]
          : []),
      ],
      { type: "unit", style: "narrow" },
    );
  }

  const overview = data?.overview ?? emptyOverview;
  const stats = [
    {
      title: t("timeFocused"),
      detail: t("timeFocusedHint"),
      value: overview.focusMs,
    },
    {
      title: t("timeTotal"),
      detail: t("timeTotalHint"),
      value: overview.totalMs,
    },
  ];
  const hasLegacy = data?.history.some((record) => !hasSessionTiming(record));

  return (
    <section
      className="mb-8 space-y-5 rounded-3xl bg-[#0b2032] p-4 text-[#f6e6df] sm:p-6"
      aria-label={t("historyHeading")}
    >
      <div>
        <h2 className="text-xl font-extrabold text-white">{t("overview")}</h2>
        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          {stats.map((stat) => (
            <div key={stat.title} className="rounded-2xl bg-[#142e47] p-4">
              <h3 className="text-sm font-semibold">{stat.title}</h3>
              <p className="mt-2 text-2xl font-extrabold text-white tabular-nums">
                {data ? period(stat.value) : "—"}
              </p>
              <p className="mt-1 text-xs text-[#bfd1e1]">{stat.detail}</p>
            </div>
          ))}
          <div className="rounded-2xl bg-[#142e47] p-4">
            <h3 className="text-sm font-semibold">{t("topApps")}</h3>
            {overview.top.length === 0 ? (
              <p className="mt-2 text-xs text-[#bfd1e1]">
                {data ? t("noUsage") : "—"}
              </p>
            ) : (
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-white">
                {overview.top.map((item) => (
                  <li key={item.kind + ":" + item.name.toLowerCase()}>
                    <span className="flex justify-between gap-2">
                      <span className="min-w-0 break-words">{item.name}</span>
                      <span className="shrink-0 text-[#edc7b7] tabular-nums">
                        {period(item.ms)}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
        {hasLegacy && (
          <p className="mt-3 text-xs text-[#bfd1e1]">{t("legacyTiming")}</p>
        )}
      </div>

      <div>
        <h2 className="text-lg font-bold text-white">{t("historyHeading")}</h2>
        {differentAccount && (
          <p className="mt-2 text-sm text-[#edc7b7]" role="status">
            {t("differentAccount")}
          </p>
        )}
        {issue && (
          <p className="mt-2 text-sm text-[#edc7b7]" role="status">
            {t(issue)}
          </p>
        )}
        {accountId && issue && (
          <button
            type="button"
            onClick={() => setRevision((value) => value + 1)}
            className="mt-2 rounded-lg bg-[#edc7b7] px-3 py-1 text-xs font-semibold text-[#0b2032]"
          >
            {t("retrySync")}
          </button>
        )}
        {unlinked && (
          <button
            type="button"
            onClick={saveUnlinked}
            className="mt-2 rounded-lg bg-[#edc7b7] px-3 py-1 text-xs font-semibold text-[#0b2032]"
          >
            {t("saveUnlinked")}
          </button>
        )}
        {data?.history.length === 0 && (
          <p className="mt-2 text-sm">{t("historyEmpty")}</p>
        )}
        {data && overview.count > data.history.length && (
          <p className="mt-2 text-xs text-[#bfd1e1]">
            {t("recentOnly", { count: data.history.length })}
          </p>
        )}
        <div className="mt-3 space-y-2">
          {data?.history.map((recap, index) => (
            <details
              key={recap.id}
              open={index === 0}
              className="rounded-xl bg-[#142e47] px-4 py-3"
            >
              <summary className="cursor-pointer font-semibold text-[#edc7b7]">
                {recap.finishedAt === null
                  ? t("historyPrevious")
                  : format.dateTime(new Date(recap.finishedAt), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
              </summary>
              <dl className="my-3 grid gap-2 text-sm sm:grid-cols-3">
                <div className="rounded-lg bg-[#0f263c] p-3">
                  <dt>{t("away")}</dt>
                  <dd className="font-bold tabular-nums">
                    {clock(recap.awayMs)}
                  </dd>
                </div>
                <div className="rounded-lg bg-[#0f263c] p-3">
                  <dt>{t("eyes")}</dt>
                  <dd className="font-bold tabular-nums">
                    {clock(recap.eyesClosedMs)}
                  </dd>
                </div>
                <div className="rounded-lg bg-[#0f263c] p-3">
                  <dt>{t("phone")}</dt>
                  <dd className="font-bold">
                    {recap.phoneCount ?? t("unavailable")}
                  </dd>
                  {recap.phoneVisibleMs !== null && (
                    <dd className="text-xs text-[#bfd1e1]">
                      {t("phoneVisible", { time: clock(recap.phoneVisibleMs) })}
                    </dd>
                  )}
                </div>
              </dl>
              {recap.activity.length > 0 && (
                <>
                  <h3 className="mb-1 text-sm font-semibold">
                    {t("activity")}
                  </h3>
                  <ul className="text-sm">
                    {recap.activity.map((item, index) => (
                      <li
                        key={item.kind + ":" + item.name + ":" + index}
                        className="flex justify-between gap-3 rounded px-2 py-1 odd:bg-[#0f263c]"
                      >
                        <span className="break-all">
                          {item.kind === "other" ? t("other") : item.name}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {clock(item.ms)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

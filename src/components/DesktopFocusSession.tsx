"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";

const browserKey = "lockin.desktop.browser-link.v1";
const installer = process.env.NEXT_PUBLIC_LOCKIN_WINDOWS_INSTALLER_URL
  || "/downloads/lockin-desktop-setup.exe";

export function DesktopStartButton({ label, className }: { label: string; className: string }) {
  const t = useTranslations("desktopFocus");
  const [launching, setLaunching] = useState(false);
  const router = useRouter();
  const accountEnabled = Boolean(publicEnv.supabaseUrl && publicEnv.supabaseAnonKey);
  const [accountId, setAccountId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    if (!accountEnabled) return;
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      setAccountId(session?.user.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, [accountEnabled]);

  useEffect(() => {
    function linkBrowser() {
      const pair = new URLSearchParams(location.hash.slice(1)).get("lockin-pair");
      if (!pair || !/^[a-f0-9]{64}$/.test(pair)) return;
      try {
        localStorage.setItem(browserKey, pair);
        history.replaceState(history.state, "", location.pathname + location.search);
      } catch { /* The hash can be retried on the next visit. */ }
    }
    linkBrowser();
    window.addEventListener("hashchange", linkBrowser);
    return () => window.removeEventListener("hashchange", linkBrowser);
  }, []);

  function launch() {
    if (accountEnabled && !accountId) {
      if (accountId === null) router.push("/login?next=%2Fdashboard");
      return;
    }
    let key = "";
    try { key = localStorage.getItem(browserKey) ?? ""; } catch { /* Pair again if storage is unavailable. */ }
    const params = new URLSearchParams();
    if (/^[a-f0-9]{64}$/.test(key)) params.set("key", key);
    if (accountId) params.set("account", accountId);
    const url = "lockin-focus://start" + (params.size ? "?" + params : "");
    setLaunching(true);
    window.location.assign(url);
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <button className={className} type="button" onClick={launch} disabled={accountEnabled && accountId === undefined}>{label}</button>
      <a className="text-xs font-semibold underline underline-offset-2" href={installer}>{t("download")}</a>
      {launching && <p className="basis-full text-xs" role="status">{t("launch")}</p>}
    </div>
  );
}


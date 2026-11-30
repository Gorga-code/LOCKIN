"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/LocaleSwitcher";

interface NavbarProps {
  userEmail?: string | null;
}

export function Navbar({ userEmail }: NavbarProps) {
  const t = useTranslations("nav");
  const site = useTranslations("site");
  const pathname = usePathname();

  const links = [
  { href: "/dashboard", label: t("dashboard") },
  { href: "/session/new", label: site("start") },
  { href: "/history", label: t("history") },
  { href: "/team", label: site("teams") },
];

  return (
    <header className="lockin-site-header fixed inset-x-0 top-3 z-40 mx-auto  w-[calc(100%_-_1.5rem)] max-w-5xl shrink-0 rounded-3xl sm:top-4 sm:w-[calc(100%_-_2rem)] bg-black">
      <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2 sm:px-6 lg:px-8">
        {/* Brand */}
        <div className="flex items-center gap-8">
          <Link href="/" className="group flex items-center gap-2.5">
            <Image
              src="/logo.png"
              alt="LOCKIN logo"
              width={36}
              height={36}
              priority
              className="h-9 w-9 rounded-xl object-cover shadow-sm transition-transform group-hover:scale-105"
            />
            <div className="flex flex-col">
              <span className="font-extrabold tracking-tight text-zinc-900 dark:text-zinc-50 text-base leading-tight">
                LOCKIN
              </span>
              <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                FOCUS & PRIVACY
              </span>
            </div>
          </Link>

          {/* Nav links */}
          <nav aria-label={t("label")} className="hidden md:flex items-center gap-1">
            {links.map((link) => {
              const isActive = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  aria-current={isActive ? "page" : undefined}
                  href={link.href}
                  className={`relative flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "text-zinc-950 dark:text-zinc-50 bg-zinc-100 dark:bg-zinc-900"
                      : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                  }`}
                >
                  {link.label}
                  
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-3">
          <LocaleSwitcher />

          {userEmail ? (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline-block text-xs text-zinc-500 dark:text-zinc-400 truncate max-w-[120px]">
                {userEmail}
              </span>
              <form action="/api/auth/signout" method="POST">
                <button
                  type="submit"
                  className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
                >
                  {t("signOut")}
                </button>
              </form>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                href="/login"
                className="rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-700 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100"
              >
                {t("signIn")}
              </Link>
              <Link
                href="/signup"
                className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-100"
              >
                {t("signUp")}
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

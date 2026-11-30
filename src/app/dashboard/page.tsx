"use client";

import Link from "next/link";
import { DesktopStartButton } from "@/components/DesktopFocusSession";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import "./dashboard.css";

function FocusArtwork({ showOptions }: { showOptions: boolean }) {
  return (
    <div className="lockin-artwork lockin-scroll-frames" data-frame={showOptions ? "options" : "intro"} aria-hidden="true">
      <Image
        src="/focus-relaxed.png"
        alt=""
        fill
        sizes="(min-width: 54rem) 34rem, 90vw"
        loading="eager"
        className="lockin-scroll-frame"
        data-pose="intro"
      />
      <Image
        src="/focus-engaged.png"
        alt=""
        fill
        sizes="(min-width: 54rem) 34rem, 90vw"
        loading="eager"
        className="lockin-scroll-frame"
        data-pose="options"
      />
    </div>
  );
}

export default function DashboardPage() {
  const t = useTranslations("dashboard");
  const cardsRef = useRef<HTMLDivElement>(null);
  const [showOptions, setShowOptions] = useState(false);

  useEffect(() => {
    const cards = cardsRef.current;
    if (!cards) return;

    const visibleRatio = 0.18;
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Keep the second frame below the cards, including when the footer comes into view.
        const passedTop = entry.boundingClientRect.top <= (entry.rootBounds?.top ?? 0);
        setShowOptions(entry.intersectionRatio >= visibleRatio || passedTop);
      },
      { threshold: visibleRatio },
    );

    observer.observe(cards);
    return () => observer.disconnect();
  }, []);

  return (
    <main className="lockin-dashboard">
      <div className="lockin-layout">
        <div className="lockin-content">
          <section className="lockin-hero">
            <h1 className="lockin-headline">
              <span>{t("heroFirstLine")}</span> <span>{t("heroSecondLine")}</span>
            </h1>
            <div className="lockin-mobile-artwork">
              <FocusArtwork showOptions={false} />
            </div>
            <a className="lockin-scroll-cue" href="#dashboard-options">
              {t("scrollHint")}
            </a>
          </section>

          <section id="dashboard-options" className="lockin-options" tabIndex={-1}>
            <div className="lockin-cards" ref={cardsRef}>
              <div className="lockin-card">
                <h2>{t("startCta")}</h2>
                <DesktopStartButton className="lockin-button" label={t("startButton")} />
              </div>
              <div className="lockin-card">
                <h2>{t("historyCta")}</h2>
                <Link className="lockin-button" href="/history">
                  {t("historyButton")}
                </Link>
              </div>
            </div>
            <div className="lockin-mobile-artwork">
              <FocusArtwork showOptions={showOptions} />
            </div>
          </section>
        </div>

        <div className="lockin-desktop-artwork">
          <div className="lockin-stage">
            <FocusArtwork showOptions={showOptions} />
          </div>
        </div>
      </div>
    </main>
  );
}

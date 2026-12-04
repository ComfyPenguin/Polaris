"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatSiderealAngle, formatUtcObservatoryClock } from "@/lib/observatory/catalog-preview";

const NAV_ITEMS = [
  { href: "#explorador", label: "Explorador" },
  { href: "#telemetria", label: "Telemetría" },
  { href: "#equipo", label: "Equipo" },
] as const;

/**
 * Sticky Spanish observatory navigation header with live client UTC and sidereal clock readout.
 */
export function PublicHeader() {
  const [clockText, setClockText] = useState<string | null>(null);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockText(`${formatUtcObservatoryClock(now)} · ${formatSiderealAngle(now)}`);
    };

    updateClock();
    const timerId = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(timerId);
  }, []);

  return (
    <header className="border-border/70 bg-background/80 sticky top-0 z-40 border-b backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
        <Link
          href="/"
          className="text-foreground hover:text-primary inline-flex items-center gap-2.5 rounded-md py-1 transition-colors duration-150"
        >
          <svg
            viewBox="0 0 24 24"
            className="text-primary size-5 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="8" strokeOpacity="0.45" />
            <path d="M12 2v5M12 17v5M2 12h5M17 12h5" strokeLinecap="round" />
            <circle cx="12" cy="12" r="1.75" fill="currentColor" stroke="none" />
          </svg>
          <span className="font-display text-lg font-semibold tracking-[0.18em] uppercase">
            Polaris
          </span>
        </Link>

        <nav aria-label="Navegación principal" className="flex items-center gap-1 sm:gap-2">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-muted-foreground hover:text-foreground hover:bg-accent/60 rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150"
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div
          className="text-muted-foreground type-telemetry hidden items-center gap-2 text-xs lg:flex"
          aria-live="off"
        >
          <span className="bg-primary inline-block size-1.5 rounded-full" aria-hidden="true" />
          <span>{clockText ?? "Observatorio en línea · UTC"}</span>
        </div>
      </div>
    </header>
  );
}

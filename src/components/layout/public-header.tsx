"use client";

import { useEffect, useState } from "react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { formatSiderealAngle, formatUtcObservatoryClock } from "@/lib/observatory/catalog-preview";
import { cn } from "@/lib/utils";

const NAV_ITEMS: ReadonlyArray<{ href: Route; label: string }> = [
  { href: "/", label: "Explorador" },
  { href: "/capturas", label: "Galería" },
];

/**
 * Sticky Spanish observatory navigation header with live client UTC and sidereal clock readout.
 */
export function PublicHeader() {
  const pathname = usePathname() ?? "";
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
    <header className="fixed inset-x-0 top-0 z-40 bg-gradient-to-b from-black/85 via-black/35 to-transparent">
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
          {NAV_ITEMS.map((item) => {
            const isActive = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150",
                  isActive
                    ? "bg-accent/70 text-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-accent/60",
                )}
              >
                {item.label}
              </Link>
            );
          })}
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

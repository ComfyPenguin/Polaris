import Link from "next/link";

/**
 * Public Spanish observatory footer returning cleanly to the interactive orbital sky and capture archive.
 */
export function PublicFooter() {
  return (
    <footer className="border-border/70 bg-background border-t">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 py-8 text-sm sm:flex-row sm:items-center sm:px-8">
        <div className="space-y-1">
          <p className="font-display text-foreground tracking-[0.14em] uppercase">Polaris</p>
          <p className="text-muted-foreground text-xs">
            Observatorio digital de astrofotografía de cielo profundo · polaris.andypr.dev
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-xs">
          <Link
            href="/"
            className="text-muted-foreground hover:text-primary underline-offset-4 transition-colors duration-150 hover:underline"
          >
            Volver al cielo orbital
          </Link>
          <Link
            href="/capturas"
            className="text-muted-foreground hover:text-primary underline-offset-4 transition-colors duration-150 hover:underline"
          >
            Galería de capturas
          </Link>
          <span className="text-muted-foreground/80 type-telemetry">© 2026 Polaris</span>
        </div>
      </div>
    </footer>
  );
}

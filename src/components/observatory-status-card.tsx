"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Compass, Sparkles, Telescope } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

const TELEMETRY_READINGS = [
  { label: "Entorno", value: "Cloudflare Workers · OpenNext" },
  { label: "Dominio objetivo", value: "polaris.andypr.dev" },
  { label: "Estado del hito", value: "Base técnica M1 lista" },
] as const;

/**
 * Interactive observatory status card verifying Motion, Tailwind, and shadcn/ui integration.
 */
export function ObservatoryStatusCard() {
  const prefersReducedMotion = useReducedMotion();
  const [hudExpanded, setHudExpanded] = useState(false);

  return (
    <motion.section
      initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.45, ease: "easeOut" }}
      className="border-border bg-card/90 relative w-full max-w-2xl rounded-2xl border p-8 shadow-2xl backdrop-blur-md"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Badge>
          <Sparkles className="size-3.5" aria-hidden="true" />
          Observatorio en línea
        </Badge>
        <span className="text-muted-foreground font-mono text-xs">RA 02h 31m · DEC +89° 15′</span>
      </div>

      <div className="space-y-3">
        <h1 className="flex items-center gap-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          <Telescope className="text-primary size-8" aria-hidden="true" />
          Polaris
        </h1>
        <p className="text-muted-foreground text-base leading-relaxed">
          Observatorio digital de astrofotografía de cielo profundo, almacenamiento CDN en
          Cloudflare R2 y resolución astrométrica automática.
        </p>
      </div>

      <dl className="mt-6 grid gap-3 sm:grid-cols-3">
        {TELEMETRY_READINGS.map((item) => (
          <div
            key={item.label}
            className="border-border bg-background/60 rounded-xl border px-3.5 py-3"
          >
            <dt className="text-muted-foreground text-xs">{item.label}</dt>
            <dd className="text-foreground mt-1 font-mono text-xs font-medium">{item.value}</dd>
          </div>
        ))}
      </dl>

      <div className="border-border mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setHudExpanded((current) => !current)}
          aria-expanded={hudExpanded}
        >
          <Compass className="text-primary size-4" aria-hidden="true" />
          {hudExpanded ? "Ocultar telemetría del sistema" : "Ver telemetría del sistema"}
        </Button>
        <span className="text-muted-foreground font-mono text-xs">M1 · COM-6</span>
      </div>

      {hudExpanded ? (
        <div className="border-primary/25 bg-primary/5 text-muted-foreground mt-4 rounded-xl border p-4 font-mono text-xs">
          Stack verificado: Next.js App Router, Tailwind CSS v4, shadcn/ui, Motion y Vitest listos
          para conectar Cloudflare D1, R2 y Plate Solving.
        </div>
      ) : null}
    </motion.section>
  );
}

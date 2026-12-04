import { Suspense } from "react";
import { ObservatoryHero } from "@/app/(public)/_components/observatory-hero";
import { ObservatoryTelemetry } from "@/app/(public)/_components/observatory-telemetry";

export default function HomePage() {
  return (
    <main id="contenido-principal" tabIndex={-1} className="outline-none">
      <Suspense fallback={<div className="bg-background min-h-[600px]" />}>
        <ObservatoryHero />
      </Suspense>
      <Suspense fallback={<div className="bg-background min-h-[320px]" />}>
        <ObservatoryTelemetry />
      </Suspense>
    </main>
  );
}

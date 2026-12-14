import { Suspense } from "react";
import { ObservatoryHero } from "@/app/(public)/_components/observatory-hero";

export default function HomePage() {
  return (
    <main id="contenido-principal" tabIndex={-1} className="outline-none">
      <Suspense fallback={<div className="bg-background h-dvh min-h-[600px]" />}>
        <ObservatoryHero />
      </Suspense>
    </main>
  );
}

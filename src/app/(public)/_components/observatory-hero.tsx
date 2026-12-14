"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowLeft, ArrowRight, Pause, Play } from "lucide-react";
import { useLiveAnnouncer } from "@/components/a11y/live-announcer";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import {
  type CelestialCategoryId,
  OBSERVATORY_CATEGORIES,
} from "@/lib/observatory/catalog-preview";
import { STARFIELD_PAN_SPAN, computePanEnvelope } from "@/lib/observatory/pan-curve";

const INTRO_DURATION_SECONDS = 5.4;
const DEEP_SKY_DURATION_SECONDS = 2.1;
type Stop = 0 | 1 | 2; // Earth, Saturn, deep sky

const Galaxy = dynamic(() => import("@/components/observatory/galaxy"), { ssr: false });

const DynamicStarfieldCanvas = dynamic(
  () => import("@/components/observatory/starfield-canvas").then((mod) => mod.StarfieldCanvas),
  { ssr: false },
);

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Interactive Spanish observatory hero driving the continuous WebGL voyage:
 * Earth orbit -> Saturn (Planetario) -> Black Hole (Cielo profundo).
 */
export function ObservatoryHero() {
  const reducedMotion = useReducedMotion();
  const { announce } = useLiveAnnouncer();

  const [destination, setDestination] = useState<Stop>(0);
  const [progress, setProgress] = useState<number>(0);
  const progressRef = useRef<number>(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusOnArrival = useRef(false);
  const [blackHoleRequested, setBlackHoleRequested] = useState(false);
  const [earthReady, setEarthReady] = useState(false);
  const [saturnReady, setSaturnReady] = useState(false);
  const [pauseOverride, setPauseOverride] = useState<boolean | null>(null);
  const [exploreNoticeCategoryId, setExploreNoticeCategoryId] =
    useState<CelestialCategoryId | null>(null);
  const [showCredits, setShowCredits] = useState(false);
  const isTraveling = progress !== destination;
  const introProgress = Math.min(progress, 1);
  const scrollProgress = Math.max(0, progress - 1);
  const isIntroActive = progress < 1;
  const isDeepSky = scrollProgress >= 0.5;
  const current = isDeepSky ? OBSERVATORY_CATEGORIES[1]! : OBSERVATORY_CATEGORIES[0]!;
  const effectivePaused = pauseOverride ?? reducedMotion;
  const showEarthPoster = isIntroActive && !earthReady;
  const showSaturnPoster = !isIntroActive && !isDeepSky && !saturnReady;
  const showPoster = showEarthPoster || showSaturnPoster;

  useEffect(() => {
    const from = progressRef.current;
    if (from === destination) return;
    const duration = reducedMotion
      ? 180
      : 1000 * (from < 1 ? INTRO_DURATION_SECONDS : DEEP_SKY_DURATION_SECONDS);
    let started: number | undefined;
    let frame = 0;
    const tick = (now: number) => {
      started ??= now;
      const elapsed = clamp01((now - started) / duration);
      const next = elapsed === 1 ? destination : from + (destination - from) * elapsed;
      progressRef.current = next;
      setProgress(next);
      if (elapsed < 1) frame = requestAnimationFrame(tick);
      else announce(destination === 2 ? "Cielo profundo" : "Planetario");
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [announce, destination, reducedMotion]);

  useEffect(() => {
    if (focusOnArrival.current && !isTraveling) {
      headingRef.current?.focus({ preventScroll: true });
      focusOnArrival.current = false;
    }
  }, [isTraveling]);

  function travelTo(next: Stop) {
    if (isTraveling) return;
    focusOnArrival.current = true;
    setExploreNoticeCategoryId(null);
    if (next === 2) setBlackHoleRequested(true);
    setDestination(next);
  }

  const photoCategory = isDeepSky ? "cielo profundo" : "planetas";
  const photoNotice = `La galería de ${photoCategory} estará disponible próximamente.`;
  function handleExploreCategory() {
    setExploreNoticeCategoryId(current.id);
    announce(photoNotice);
  }

  const togglePause = () => {
    const nextPaused = !effectivePaused;
    setPauseOverride(nextPaused);
    announce(nextPaused ? "Rotación WebGL en pausa" : "Rotación WebGL reanudada");
  };

  const introPhaseLabel =
    introProgress < 0.34
      ? "ÓRBITA BAJA · LIMBO TERRESTRE"
      : introProgress < 0.72
        ? "TRÁNSITO INTERPLANETARIO"
        : "APROXIMACIÓN ORBITAL · SATURNO";

  const introTelemetryLabel =
    introProgress < 0.34
      ? "SECUENCIA DE ENTRADA · PULSO ORBITAL"
      : introProgress < 0.72
        ? "RUMBO A SATURNO · SISTEMA SOLAR EXTERIOR"
        : "RA 23h 14m · DEC -06° 42′ · PLANETARIO";

  const isCruisingToSaturn = !reducedMotion && introProgress > 0.32 && introProgress < 0.92;
  const saturnScrimOpacity = 1 - smoothstep(0.03, 0.2, scrollProgress);
  const deepSkyScrimOpacity = smoothstep(0.78, 0.97, scrollProgress);
  const scrollCopyOpacity = scrollProgress < 0.5 ? saturnScrimOpacity : deepSkyScrimOpacity;
  const panEnvelope = computePanEnvelope(scrollProgress, reducedMotion);
  const starfieldPanOffset = panEnvelope.panProgress * STARFIELD_PAN_SPAN;
  const starfieldPanDirection = destination === 2 ? 1 : -1;
  const starfieldPanVelocity =
    isTraveling && !isIntroActive && !reducedMotion
      ? panEnvelope.panSpeed * starfieldPanDirection
      : 0;

  const transition = reducedMotion
    ? { duration: 0 }
    : { duration: 0.42, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <section
      id="explorador"
      role="region"
      aria-label="Explorador orbital de categorías celestes"
      className="relative bg-black"
    >
      <div className="relative h-dvh min-h-[600px] overflow-hidden">
        <Galaxy
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          panOffset={starfieldPanOffset}
          panVelocity={starfieldPanVelocity}
          density={1.15}
          glowIntensity={0.2}
          flareIntensity={0}
          starSpeed={0}
          mouseRepulsion={false}
          clickWarp={false}
          hueShift={190}
          starSize={0.3}
          twinkleIntensity={0.16}
          speed={0.02}
          rotationSpeed={0}
          layers={3}
          mouseInteraction={false}
          intro={false}
          transparent={false}
          disableAnimation={effectivePaused || reducedMotion || showPoster}
          dpr={1}
        />
        {/* Shared 3D WebGL stage */}
        <div className="absolute inset-0">
          <DynamicStarfieldCanvas
            introProgress={introProgress}
            isIntroActive={isIntroActive}
            scrollProgress={scrollProgress}
            blackHoleRequested={blackHoleRequested}
            paused={effectivePaused || showPoster}
            reducedMotion={reducedMotion}
            onEarthReadyChange={setEarthReady}
            onSaturnReadyChange={setSaturnReady}
            onSceneClick={isIntroActive || isTraveling ? undefined : handleExploreCategory}
          />
          {showEarthPoster && (
            <picture className="pointer-events-none absolute inset-0 bg-black">
              <source media="(max-aspect-ratio: 3/5)" srcSet="/earth-mobile.webp" />
              <source media="(aspect-ratio < 1/1)" srcSet="/earth-tablet.webp" />
              <source media="(min-aspect-ratio: 2/1)" srcSet="/earth-wide.webp" />
              <img
                src="/earth.webp"
                alt="Planeta Tierra desde órbita baja con luces nocturnas y la Luna al fondo"
                width={1440}
                height={810}
                fetchPriority="high"
                className="h-full w-full object-cover object-[75%_80%] portrait:object-[78%_76%]"
              />
            </picture>
          )}
          {showSaturnPoster && (
            <picture className="pointer-events-none absolute inset-0 bg-black">
              <source media="(max-aspect-ratio: 3/5)" srcSet="/saturn-mobile.webp" />
              <source media="(aspect-ratio < 1/1)" srcSet="/saturn-tablet.webp" />
              <source media="(min-aspect-ratio: 2/1)" srcSet="/saturn-wide.webp" />
              <img
                src="/saturn.webp"
                alt="Saturno a contraluz con sus anillos de hielo"
                width={1440}
                height={810}
                fetchPriority="high"
                className="h-full w-full object-cover object-[83.5%_78%] portrait:object-[81%_88%]"
              />
            </picture>
          )}
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(0,0,0,0.55),transparent_65%)] mask-[linear-gradient(180deg,transparent_24%,black_38%)]"
          style={{ opacity: saturnScrimOpacity }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(0deg,rgba(0,0,0,0.92)_20%,transparent_54%)] md:bg-[radial-gradient(ellipse_at_100%_75%,rgba(0,0,0,0.72),transparent_55%)]"
          style={{ opacity: deepSkyScrimOpacity }}
        />

        <div className="pointer-events-none relative z-10 mx-auto flex h-full max-w-7xl flex-col justify-between px-4 pt-20 pb-6 sm:px-8 sm:pt-24 sm:pb-8">
          {/* Top observatory HUD strip */}
          <div className="text-muted-foreground type-telemetry flex flex-wrap items-center justify-between gap-3 text-[11px] tracking-[0.14em] uppercase text-shadow-[0_1px_3px_black,0_0_6px_black]">
            <span>{isIntroActive ? introPhaseLabel : current.targetSample}</span>
            <span>
              {isIntroActive
                ? introTelemetryLabel
                : `RA ${current.ra} · DEC ${current.dec} · FOV ${current.fov} · ${current.optics}`}
            </span>
          </div>

          {/* Asymmetric off-center editorial copy kept clear of Earth, Saturn, Black Hole, and Sun */}
          {isIntroActive ? (
            <div className="mt-24 mb-auto flex max-w-md flex-col items-start text-left sm:mt-20 md:my-auto md:pt-12">
              <div
                className={`flex flex-col items-start transition-opacity duration-500 ${
                  isCruisingToSaturn ? "pointer-events-none opacity-0" : "opacity-100"
                }`}
              >
                <h1 className="font-display text-foreground type-display text-3xl font-semibold sm:text-5xl">
                  Del observatorio terrestre al cielo profundo
                </h1>
                <p className="text-secondary-foreground/90 type-body mt-4 max-w-sm text-sm sm:text-base">
                  El viaje al observatorio comienza en la órbita terrestre.
                </p>
              </div>
              <div className="pointer-events-auto mt-6 flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isTraveling}
                  onClick={() => travelTo(1)}
                  className="border-primary/45 bg-background/70 hover:bg-accent text-foreground backdrop-blur-md"
                >
                  {isTraveling ? "En tránsito a Saturno…" : "Entrar al observatorio"}
                </Button>
              </div>
            </div>
          ) : (
            <div
              style={{ opacity: scrollCopyOpacity }}
              className={`flex max-w-md flex-col items-start text-left transition-opacity duration-200 ${
                isDeepSky
                  ? "mt-auto mb-4 md:mb-[7dvh] md:ml-auto md:max-w-[38vw] md:items-end md:text-right max-[23rem]:[&_p]:text-xs max-[23rem]:[&_p]:tracking-normal"
                  : "mt-24 mb-auto sm:mt-20 md:my-auto md:pt-14"
              }`}
            >
              <motion.div
                key={current.id}
                initial={reducedMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={transition}
                className={`flex flex-col items-start ${isDeepSky ? "md:items-end" : ""}`}
              >
                <h1
                  ref={headingRef}
                  tabIndex={-1}
                  className={`font-display text-foreground type-display font-semibold uppercase outline-none ${
                    isDeepSky
                      ? "text-[clamp(1.625rem,8.5vw,2.25rem)] max-md:leading-tight md:text-5xl"
                      : "text-4xl sm:text-5xl"
                  }`}
                >
                  {current.title}
                </h1>
                <p className="text-primary/90 mt-1.5 text-sm font-medium tracking-wide">
                  {current.subtitle}
                </p>
              </motion.div>

              <div
                className={`pointer-events-auto mt-5 flex flex-wrap items-center gap-3 ${
                  isDeepSky ? "md:justify-end" : ""
                }`}
              >
                <button
                  type="button"
                  disabled={isTraveling}
                  onClick={handleExploreCategory}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex min-h-11 items-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold shadow-sm transition-colors duration-150"
                >
                  <span>{`Ver fotos de ${photoCategory}`}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </button>
              </div>

              {exploreNoticeCategoryId === current.id && (
                <p className="border-border/70 bg-background/75 text-secondary-foreground/90 type-telemetry mt-3 rounded-full border px-4 py-1.5 text-xs backdrop-blur-md">
                  {photoNotice}
                </p>
              )}
            </div>
          )}

          <div className="pointer-events-auto flex flex-wrap-reverse items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={effectivePaused}
                onClick={togglePause}
                className="border-border/70 bg-background/65 text-muted-foreground hover:text-foreground inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors duration-150"
              >
                {effectivePaused ? (
                  <>
                    <Play className="size-3.5" aria-hidden="true" />
                    <span>Reanudar escena</span>
                  </>
                ) : (
                  <>
                    <Pause className="size-3.5" aria-hidden="true" />
                    <span>Pausar escena</span>
                  </>
                )}
              </button>

              <button
                type="button"
                aria-expanded={showCredits}
                aria-controls="observatory-model-credits"
                onClick={() => setShowCredits((prev) => !prev)}
                className="border-border/70 bg-background/65 text-muted-foreground hover:text-foreground inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors duration-150"
              >
                <span>Créditos 3D</span>
              </button>
            </div>
            {!isIntroActive && (
              <Button
                type="button"
                variant="outline"
                disabled={isTraveling}
                onClick={() => travelTo(isDeepSky ? 1 : 2)}
                className="bg-background/75 ml-auto backdrop-blur-md"
              >
                {isDeepSky && <ArrowLeft aria-hidden="true" />}
                {isTraveling
                  ? "En tránsito…"
                  : isDeepSky
                    ? "Volver a Saturno"
                    : "Ir a cielo profundo"}
                {!isDeepSky && <ArrowRight aria-hidden="true" />}
              </Button>
            )}
          </div>

          {showCredits && (
            <aside
              id="observatory-model-credits"
              aria-label="Atribución de modelos 3D"
              className="border-border/80 bg-background/90 text-secondary-foreground pointer-events-auto absolute right-4 bottom-20 z-30 w-80 max-w-[calc(100vw-2rem)] rounded-xl border p-4 text-xs shadow-lg backdrop-blur-xl sm:right-8 sm:bottom-24"
            >
              <p className="text-foreground font-medium">
                Modelos 3D bajo licencia{" "}
                <a
                  href="https://creativecommons.org/licenses/by/4.0/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary underline-offset-4 hover:underline"
                >
                  CC-BY-4.0
                </a>
              </p>
              <ul className="text-muted-foreground mt-2.5 space-y-1.5">
                <li>
                  Tierra y Luna (versión optimizada):{" "}
                  <a
                    href="https://sketchfab.com/3d-models/earth-moon-8k-our-only-home-7d4d3a2df14c4b60a2b2e3546653f94a"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    ADITYA 3D
                  </a>{" "}
                  (CC-BY-4.0)
                </li>
                <li>
                  Luces nocturnas:{" "}
                  <a
                    href="https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    NASA · Black Marble 2016
                  </a>
                </li>
                <li>
                  Saturno con texturas adaptadas de{" "}
                  <a
                    href="https://sketchfab.com/3d-models/saturn-c09a1970148c43ad99db134a9d6d00b5"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    Nestaeric
                  </a>{" "}
                  (CC-BY-4.0)
                </li>
              </ul>
              <p className="text-muted-foreground mt-2.5">
                Gargantua · Renderizado procedimental de Polaris
              </p>
            </aside>
          )}
        </div>
      </div>
    </section>
  );
}

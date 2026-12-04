"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import { motion } from "motion/react";
import { ArrowDownRight, ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useLiveAnnouncer } from "@/components/a11y/live-announcer";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import {
  type CelestialCategoryId,
  DEFAULT_CATEGORY_ID,
  OBSERVATORY_CATEGORIES,
  getAdjacentCategories,
  wrapCategoryIndex,
} from "@/lib/observatory/catalog-preview";
import { computeEarthIntroProgress } from "@/lib/observatory/webgl-scenes";

const INTRO_STORAGE_KEY = "polaris:intro-seen";
const INTRO_DURATION_SECONDS = 2.6;

const DynamicStarfieldCanvas = dynamic(
  () => import("@/components/observatory/starfield-canvas").then((mod) => mod.StarfieldCanvas),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        className="h-full w-full bg-[radial-gradient(ellipse_at_50%_72%,rgba(56,189,248,0.16),rgba(4,7,15,0.98)_74%)]"
      />
    ),
  },
);

function CategoryGlyph({ id }: { readonly id: CelestialCategoryId }) {
  switch (id) {
    case "planetaria":
      return (
        <svg
          viewBox="0 0 24 24"
          className="size-5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4.5" />
          <ellipse cx="12" cy="12" rx="10" ry="3.2" transform="rotate(-22 12 12)" />
        </svg>
      );
    case "galaxias":
      return (
        <svg
          viewBox="0 0 24 24"
          className="size-5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <path
            d="M12 12c2.5-2.5 6.5-2 8.2.8-1.4 3.5-5.6 5.2-9.5 4.2M12 12c-2.5 2.5-6.5 2-8.2-.8 1.4-3.5 5.6-5.2 9.5-4.2"
            strokeLinecap="round"
          />
        </svg>
      );
    case "nebulosas":
      return (
        <svg
          viewBox="0 0 24 24"
          className="size-5 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden="true"
        >
          <path
            d="M5 14c1.5-4.5 5.5-7 9.5-5.5 2.8 1 4.8 3.8 4.2 6.5-.8 3.2-4.6 4.8-8.2 3.8"
            strokeLinecap="round"
          />
          <circle cx="11.5" cy="12.5" r="1.3" fill="currentColor" stroke="none" />
          <circle cx="14.5" cy="10.5" r="0.9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "cumulos":
      return (
        <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="8.5" cy="9.5" r="1.1" opacity="0.85" />
          <circle cx="15.5" cy="10" r="1" opacity="0.85" />
          <circle cx="9.5" cy="15.5" r="1" opacity="0.75" />
          <circle cx="15" cy="15" r="1.2" opacity="0.8" />
          <circle cx="12" cy="6.5" r="0.8" opacity="0.6" />
          <circle cx="6.5" cy="13" r="0.8" opacity="0.6" />
          <circle cx="17.5" cy="13.5" r="0.8" opacity="0.6" />
        </svg>
      );
  }
}

function subscribeIntroStorage(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("storage", callback);
  window.addEventListener("polaris:intro-seen-change", callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener("polaris:intro-seen-change", callback);
  };
}

function readIntroSeenFromStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(INTRO_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function readIntroSeenServer(): boolean {
  return false;
}

function saveIntroSeenToStorage(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(INTRO_STORAGE_KEY, "1");
    window.dispatchEvent(new Event("polaris:intro-seen-change"));
  } catch {
    // Ignore restricted storage contexts
  }
}

/**
 * Interactive Spanish observatory hero combining the Earth orbital pull-back intro
 * with a 3D WebGL orbital category explorer (Planetaria, Galaxias, Nebulosas, Cúmulos).
 */
export function ObservatoryHero() {
  const reducedMotion = useReducedMotion();
  const { announce } = useLiveAnnouncer();

  const [activeCategoryId, setActiveCategoryId] =
    useState<CelestialCategoryId>(DEFAULT_CATEGORY_ID);
  const introSeenInStorage = useSyncExternalStore(
    subscribeIntroStorage,
    readIntroSeenFromStorage,
    readIntroSeenServer,
  );
  const [localIntroDismissed, setLocalIntroDismissed] = useState(false);
  const [isReplayingIntro, setIsReplayingIntro] = useState(false);
  const [introProgress, setIntroProgress] = useState(0);
  const introProgressRef = useRef(0);
  const [pauseOverride, setPauseOverride] = useState<boolean | null>(null);

  const isIntroActive =
    !reducedMotion && (isReplayingIntro || (!introSeenInStorage && !localIntroDismissed));
  const effectivePaused = pauseOverride ?? reducedMotion;

  const completeIntroState = useCallback(() => {
    saveIntroSeenToStorage();
    setLocalIntroDismissed(true);
    setIsReplayingIntro(false);
    introProgressRef.current = 1;
    setIntroProgress(1);
  }, []);

  const dismissIntro = useCallback(() => {
    completeIntroState();
    announce("Explorador orbital listo: categoría activa Galaxias.");
  }, [announce, completeIntroState]);

  useEffect(() => {
    if (!isIntroActive || effectivePaused) return;

    let rafId = 0;
    const startTime = performance.now() - introProgressRef.current * INTRO_DURATION_SECONDS * 1000;

    const tick = (now: number) => {
      const elapsed = (now - startTime) * 0.001;
      const nextProgress = computeEarthIntroProgress(elapsed, INTRO_DURATION_SECONDS);
      introProgressRef.current = nextProgress;
      setIntroProgress(nextProgress);
      if (elapsed >= INTRO_DURATION_SECONDS) {
        completeIntroState();
        announce("Explorador orbital listo: categoría activa Galaxias.");
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [announce, completeIntroState, effectivePaused, isIntroActive]);

  const { previous, current, next, currentIndex } = getAdjacentCategories(activeCategoryId);

  const selectCategory = useCallback(
    (nextId: CelestialCategoryId) => {
      const target =
        OBSERVATORY_CATEGORIES.find((item) => item.id === nextId) ?? OBSERVATORY_CATEGORIES[1]!;
      setActiveCategoryId(target.id);
      announce(`Categoría activa: ${target.title}. ${target.subtitle}`);
    },
    [announce],
  );

  const stepCategory = useCallback(
    (delta: number) => {
      const nextIdx = wrapCategoryIndex(currentIndex + delta, OBSERVATORY_CATEGORIES.length);
      const target = OBSERVATORY_CATEGORIES[nextIdx]!;
      selectCategory(target.id);
    },
    [currentIndex, selectCategory],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (isIntroActive && event.key === "Escape") {
      event.preventDefault();
      dismissIntro();
      return;
    }

    if (!isIntroActive && event.key === "ArrowRight") {
      event.preventDefault();
      stepCategory(1);
    } else if (!isIntroActive && event.key === "ArrowLeft") {
      event.preventDefault();
      stepCategory(-1);
    }
  };

  const togglePause = () => {
    const nextPaused = !effectivePaused;
    setPauseOverride(nextPaused);
    announce(nextPaused ? "Rotación WebGL en pausa" : "Rotación WebGL reanudada");
  };

  const replayIntro = () => {
    setPauseOverride(false);
    introProgressRef.current = 0;
    setIntroProgress(0);
    setLocalIntroDismissed(false);
    setIsReplayingIntro(true);
    announce("Reproduciendo secuencia orbital desde la Tierra");
  };

  const transition = reducedMotion
    ? { duration: 0 }
    : { duration: 0.42, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <section
      id="explorador"
      role="region"
      aria-label="Explorador orbital de categorías celestes"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="bg-background relative min-h-[600px] overflow-hidden outline-none sm:min-h-[680px]"
    >
      {/* Shared 3D WebGL backdrop */}
      <div className="absolute inset-0">
        <DynamicStarfieldCanvas
          activeScene={isIntroActive ? "earth" : activeCategoryId}
          introProgress={introProgress}
          paused={effectivePaused}
          reducedMotion={reducedMotion}
        />
      </div>

      {/* Atmospheric vignette ensuring text contrast without muddying the 3D scene */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_34%,rgba(4,7,15,0.28)_0%,rgba(4,7,15,0.72)_72%,rgba(4,7,15,0.92)_100%)]"
      />

      <div className="pointer-events-none relative z-10 mx-auto flex min-h-[600px] max-w-7xl flex-col justify-between px-4 pt-6 pb-8 sm:min-h-[680px] sm:px-8 sm:pt-8">
        {/* Top observatory HUD strip */}
        <div className="text-muted-foreground type-telemetry flex flex-wrap items-center justify-between gap-3 text-[11px] tracking-[0.14em] uppercase">
          <span>{isIntroActive ? "ÓRBITA BAJA · LIMBO TERRESTRE" : current.targetSample}</span>
          <span>
            {isIntroActive
              ? "SECUENCIA DE ENTRADA · PULSO ORBITAL"
              : `RA ${current.ra} · DEC ${current.dec} · FOV ${current.fov}`}
          </span>
        </div>

        {/* Central stage: either Earth intro pull-back copy or active category showcase */}
        {isIntroActive ? (
          <div className="mx-auto flex max-w-2xl flex-col items-center py-12 text-center">
            <h1 className="font-display text-foreground type-display text-3xl font-semibold sm:text-5xl">
              Del observatorio terrestre al cielo profundo
            </h1>
            <p className="text-secondary-foreground/90 type-body mt-4 max-w-xl text-sm sm:text-base">
              Iniciando secuencia orbital sobre el terminador atmosférico antes de abrir el catálogo
              interactivo en 3D.
            </p>
            <div className="pointer-events-auto mt-7 flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={dismissIntro}
                className="border-primary/45 bg-background/70 hover:bg-accent text-foreground backdrop-blur-md"
              >
                Saltar intro
              </Button>
            </div>
          </div>
        ) : (
          <div className="relative my-auto grid grid-cols-1 items-center gap-6 py-4 md:grid-cols-[1fr_minmax(0,36rem)_1fr]">
            {/* Left orbital category control */}
            <div className="pointer-events-auto hidden justify-start md:flex">
              <button
                type="button"
                onClick={() => stepCategory(-1)}
                aria-label={`Categoría anterior: ${previous.title}`}
                className="border-border/70 bg-background/60 text-muted-foreground hover:border-primary/60 hover:text-foreground inline-flex min-h-11 items-center gap-2.5 rounded-full border px-4 py-2 text-xs font-medium tracking-[0.12em] uppercase backdrop-blur-md transition-colors duration-150"
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
                <CategoryGlyph id={previous.id} />
                <span>{previous.title}</span>
              </button>
            </div>

            {/* Protagonist active category copy positioned above the lower-half 3D horizon */}
            <div className="pointer-events-none flex flex-col items-center text-center md:-mt-24">
              <motion.div
                key={current.id}
                initial={reducedMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={transition}
                className="flex flex-col items-center"
              >
                <h1 className="font-display text-foreground type-display text-4xl font-semibold uppercase sm:text-6xl">
                  {current.title}
                </h1>
                <p className="text-primary mt-2 text-sm font-medium tracking-wide sm:text-base">
                  {current.subtitle}
                </p>
                <p className="text-secondary-foreground/85 type-body mt-3 max-w-lg text-sm">
                  {current.description}
                </p>
              </motion.div>

              <div className="pointer-events-auto mt-6 flex flex-wrap items-center justify-center gap-3">
                <a
                  href="#telemetria"
                  className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex min-h-11 items-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold shadow-sm transition-colors duration-150"
                >
                  <span>Explorar capturas</span>
                  <ArrowDownRight className="size-4" aria-hidden="true" />
                </a>
                <span className="border-border/70 bg-background/60 text-muted-foreground type-telemetry inline-flex min-h-11 items-center rounded-full border px-4 py-2 text-xs backdrop-blur-md">
                  {current.optics}
                </span>
              </div>
            </div>

            {/* Right orbital category control */}
            <div className="pointer-events-auto hidden justify-end md:flex">
              <button
                type="button"
                onClick={() => stepCategory(1)}
                aria-label={`Siguiente categoría: ${next.title}`}
                className="border-border/70 bg-background/60 text-muted-foreground hover:border-primary/60 hover:text-foreground inline-flex min-h-11 items-center gap-2.5 rounded-full border px-4 py-2 text-xs font-medium tracking-[0.12em] uppercase backdrop-blur-md transition-colors duration-150"
              >
                <span>{next.title}</span>
                <CategoryGlyph id={next.id} />
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Bottom orbital selector bar and accessibility motion controls */}
        <div className="pointer-events-auto flex flex-col items-center justify-between gap-4 sm:flex-row">
          <div
            role="group"
            aria-label="Selector de categorías astronómicas"
            className="flex flex-wrap items-center justify-center gap-2"
          >
            {OBSERVATORY_CATEGORIES.map((category) => {
              const isSelected = !isIntroActive && category.id === activeCategoryId;
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (isIntroActive) {
                      completeIntroState();
                    }
                    selectCategory(category.id);
                  }}
                  className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/70 bg-background/65 text-secondary-foreground hover:border-primary/50 hover:text-foreground backdrop-blur-md"
                  }`}
                >
                  <CategoryGlyph id={category.id} />
                  <span>{category.title}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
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
              onClick={replayIntro}
              className="border-border/70 bg-background/65 text-muted-foreground hover:text-foreground inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md transition-colors duration-150"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>Repetir intro</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

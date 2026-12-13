"use client";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Eye, EyeOff } from "lucide-react";
import styles from "./studio.module.css";
import type { View } from "./renderer";

const initial = { angle: 6, zoom: 100 };

export function Studio() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const render = useRef<(view: View) => void>(null);
  const [view, setView] = useState(initial);
  const [paused, setPaused] = useState<boolean | null>(null);
  const [reduced, setReduced] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const stopped = paused ?? reduced;

  const latest = useRef<View>({ ...initial, paused: true });
  useEffect(() => {
    latest.current = { ...view, paused: stopped };
    render.current?.(latest.current);
  }, [view, stopped]);

  useEffect(() => {
    const target = canvas.current!;
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    function motion() {
      setReduced(!!media?.matches);
    }
    motion();
    media?.addEventListener("change", motion);
    let active = true;
    let release: (() => void) | undefined;
    function dispose() {
      release?.();
      release = undefined;
      render.current = null;
    }
    function lost(event: Event) {
      event.preventDefault();
      dispose();
      setFailed(true);
    }
    async function start() {
      try {
        const { mount } = await import("./renderer");
        if (!active || release) return;
        const scene = mount(target);
        release = scene.dispose;
        render.current = scene.render;
        setFailed(false);
        scene.render(latest.current);
      } catch {
        if (active) {
          dispose();
          setFailed(true);
        }
      }
    }
    target.addEventListener("webglcontextlost", lost);
    target.addEventListener("webglcontextrestored", start);
    void start();
    return () => {
      active = false;
      media?.removeEventListener("change", motion);
      target.removeEventListener("webglcontextlost", lost);
      target.removeEventListener("webglcontextrestored", start);
      dispose();
    };
  }, []);
  return (
    <main className={styles.stage}>
      <div
        role="img"
        aria-label="Disco de plasma dorado que se curva por encima y por debajo de la sombra del agujero negro"
      >
        <canvas hidden={failed} ref={canvas} />
      </div>
      <header>
        <span style={{ visibility: hidden ? "hidden" : "visible" }}>
          <svg width="29" height="29" viewBox="0 0 32 32" aria-hidden="true">
            <path
              fill="currentColor"
              d="M16 0 18 13 29 5 20 15 32 16 19 18 27 27 17 20 16 32 14 19 4 28 12 17 0 16 13 14 5 5 15 12Z"
            />
          </svg>
          Polaris <b>Lab</b>
        </span>
        <button
          aria-label={hidden ? "Mostrar controles" : "Ocultar controles"}
          title={hidden ? "Mostrar controles" : "Ocultar controles"}
          onClick={() => setHidden(!hidden)}
        >
          {hidden ? <Eye /> : <EyeOff />}
        </button>
      </header>
      {!hidden && (
        <footer>
          <div>
            <h1>Gargantua</h1>
            <p>Agujero negro supermasivo</p>
          </div>
          {failed ? (
            <span role="status">Vista estática · WebGL no disponible</span>
          ) : (
            <div className={styles.controls}>
              <button
                aria-label={stopped ? "Reanudar" : "Pausar"}
                title={stopped ? "Reanudar" : "Pausar"}
                onClick={() => setPaused(!stopped)}
              >
                {stopped ? <Play /> : <Pause />}
              </button>
              {(["angle", "zoom"] as const).map((key) => {
                const angle = key === "angle";
                const title = angle ? "Inclinación" : "Zoom";
                const value = view[key] + (angle ? "°" : "%");
                return (
                  <label key={key}>
                    {title}
                    <span>{value}</span>
                    <input
                      type="range"
                      min={angle ? 1 : 65}
                      max={angle ? 35 : 160}
                      aria-label={title}
                      aria-valuetext={value}
                      value={view[key]}
                      onChange={(event) => setView({ ...view, [key]: event.target.valueAsNumber })}
                    />
                  </label>
                );
              })}
              <button
                aria-label="Restablecer vista"
                title="Restablecer vista"
                onClick={() => setView(initial)}
              >
                <RotateCcw />
              </button>
            </div>
          )}
        </footer>
      )}
    </main>
  );
}

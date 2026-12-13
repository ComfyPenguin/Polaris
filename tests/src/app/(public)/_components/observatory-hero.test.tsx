import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ObservatoryHero } from "@/app/(public)/_components/observatory-hero";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";

const mockUseReducedMotion = vi.fn(() => false);
const mockSearchParams = vi.fn(() => new URLSearchParams());

vi.mock("next/navigation", () => ({
  useSearchParams: () => mockSearchParams(),
}));

vi.mock("@/hooks/use-reduced-motion", () => ({
  useReducedMotion: () => mockUseReducedMotion(),
}));

vi.mock("@/components/observatory/starfield-canvas", () => ({
  StarfieldCanvas: (props: {
    introProgress: number;
    isIntroActive: boolean;
    scrollProgress: number;
    blackHoleRequested: boolean;
    modelSource?: string;
    paused: boolean;
    reducedMotion: boolean;
    onSceneClick?: () => void;
  }) => (
    <div
      data-testid="mock-starfield-canvas"
      data-intro={String(props.introProgress)}
      data-intro-active={String(props.isIntroActive)}
      data-scroll-progress={String(props.scrollProgress)}
      data-black-hole-requested={String(props.blackHoleRequested)}
      data-model-source={String(props.modelSource)}
      data-paused={String(props.paused)}
      data-reduced={String(props.reducedMotion)}
      onClick={props.onSceneClick}
    />
  ),
}));

vi.mock("@/components/observatory/galaxy", () => ({
  default: (props: {
    density: number;
    disableAnimation: boolean;
    hueShift: number;
    starSpeed: number;
    twinkleIntensity: number;
    mouseInteraction: boolean;
  }) => (
    <div
      data-testid="mock-galaxy"
      data-density={props.density}
      data-frozen={String(props.disableAnimation)}
      data-hue={props.hueShift}
      data-flight={props.starSpeed}
      data-twinkle={props.twinkleIntensity}
      data-interaction={String(props.mouseInteraction)}
    />
  ),
}));

function renderHero() {
  return render(
    <LiveAnnouncerProvider>
      <ObservatoryHero />
    </LiveAnnouncerProvider>,
  );
}

describe("ObservatoryHero", () => {
  beforeEach(() => {
    mockUseReducedMotion.mockReturnValue(false);
    mockSearchParams.mockReturnValue(new URLSearchParams());
    delete process.env.NEXT_PUBLIC_OBSERVATORY_MODEL_SOURCE;
  });

  it("renders Galaxy as a gently twinkling backdrop without flight or pointer effects", async () => {
    renderHero();
    const galaxy = await screen.findByTestId("mock-galaxy");
    expect(galaxy).toHaveAttribute("data-hue", "190");
    expect(galaxy).toHaveAttribute("data-density", "1.15");
    expect(galaxy).toHaveAttribute("data-flight", "0");
    expect(galaxy).toHaveAttribute("data-interaction", "false");
    expect(Number(galaxy.dataset.twinkle)).toBeGreaterThan(0);
    expect(Number(galaxy.dataset.twinkle)).toBeLessThan(0.3);
    fireEvent.click(screen.getByRole("button", { name: "Pausar escena" }));
    expect(galaxy).toHaveAttribute("data-frozen", "true");
  });

  it("passes the pause setting to the observatory scene", async () => {
    renderHero();
    const canvas = await screen.findByTestId("mock-starfield-canvas");
    expect(canvas).toHaveAttribute("data-paused", "false");

    fireEvent.click(screen.getByRole("button", { name: "Pausar escena" }));
    expect(canvas).toHaveAttribute("data-paused", "true");
    fireEvent.click(screen.getByRole("button", { name: "Reanudar escena" }));
    expect(canvas).toHaveAttribute("data-paused", "false");
  });

  it("requests a paused scene when reduced motion is enabled", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    renderHero();
    expect(await screen.findByTestId("mock-starfield-canvas")).toHaveAttribute(
      "data-paused",
      "true",
    );
  });

  it("keeps Earth in orbit until entry and ignores scrolling", async () => {
    renderHero();
    const canvas = await screen.findByTestId("mock-starfield-canvas");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 65));
    });
    fireEvent.scroll(window);
    expect(canvas).toHaveAttribute("data-intro", "0");
    expect(screen.getByRole("button", { name: "Entrar al observatorio" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Ir a cielo profundo" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    await waitFor(() => expect(Number(canvas.dataset.intro)).toBeGreaterThan(0));
    expect(Number(canvas.dataset.intro)).toBeLessThan(1);
  });

  it("travels by button between Saturn and deep sky, with category photos at each stop", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const first = renderHero();
    const canvas = await screen.findByTestId("mock-starfield-canvas");
    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    const planets = await screen.findByRole("button", { name: "Ver fotos de planetas" });
    fireEvent.click(planets);
    expect(screen.getByRole("status")).toHaveTextContent(/planet/i);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 1200 });
    fireEvent.scroll(window);
    expect(canvas).toHaveAttribute("data-scroll-progress", "0");
    expect(canvas).toHaveAttribute("data-black-hole-requested", "false");
    fireEvent.click(screen.getByRole("button", { name: "Ir a cielo profundo" }));
    expect(canvas).toHaveAttribute("data-black-hole-requested", "true");
    await waitFor(() => expect(canvas).toHaveAttribute("data-scroll-progress", "1"));
    fireEvent.click(await screen.findByRole("button", { name: "Ver fotos de cielo profundo" }));
    expect(canvas).toHaveAttribute("data-scroll-progress", "1");
    expect(screen.getByRole("status")).toHaveTextContent(/cielo profundo/i);
    fireEvent.click(screen.getByRole("button", { name: "Volver a Saturno" }));
    await waitFor(() => expect(canvas).toHaveAttribute("data-scroll-progress", "0"));
    expect(screen.getByRole("button", { name: "Ver fotos de planetas" })).toBeVisible();
    expect(canvas).toHaveAttribute("data-scroll-progress", "0");
    expect(
      screen.queryByRole("button", {
        name: /entrar al observatorio|repetir intro|volver a la tierra/i,
      }),
    ).toBeNull();
    first.unmount();
    renderHero();
    expect(screen.getByRole("button", { name: "Entrar al observatorio" })).toBeVisible();
  });

  it("credits the Earth and Saturn models and identifies the procedural black hole", async () => {
    renderHero();
    await screen.findByTestId("mock-starfield-canvas");

    const creditsButton = screen.getByRole("button", { name: /Créditos 3D/i });
    expect(creditsButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(creditsButton);
    expect(creditsButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "ADITYA 3D" })).toHaveAttribute(
      "href",
      "https://sketchfab.com/3d-models/earth-moon-8k-our-only-home-7d4d3a2df14c4b60a2b2e3546653f94a",
    );
    expect(screen.queryByText(/SebastianSosnowski/i)).not.toBeInTheDocument();
    expect(screen.getByText("Nestaeric")).toBeVisible();
    expect(screen.getByText(/Gargantua.*procedimental/i)).toBeVisible();
    expect(screen.queryByRole("link", { name: /Gargantua/i })).not.toBeInTheDocument();
    expect(screen.getAllByText(/CC-BY-4\.0/i).length).toBeGreaterThan(0);

    fireEvent.click(creditsButton);
    expect(creditsButton).toHaveAttribute("aria-expanded", "false");
  });

  it("ignores legacy original model overrides", async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams("models=original"));
    vi.stubEnv("NEXT_PUBLIC_OBSERVATORY_MODEL_SOURCE", "original");
    try {
      renderHero();
      expect(await screen.findByTestId("mock-starfield-canvas")).not.toHaveAttribute(
        "data-model-source",
        "original",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ObservatoryHero } from "@/app/(public)/_components/observatory-hero";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";

const mockUseReducedMotion = vi.fn(() => false);
const mockSearchParams = vi.fn(() => new URLSearchParams());
const mockPush = vi.fn();
let reportEarthReady: (ready: boolean) => void;
let reportSaturnReady: (ready: boolean) => void;

vi.mock("next/navigation", () => ({
  useSearchParams: () => mockSearchParams(),
  useRouter: () => ({ push: mockPush }),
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
    onEarthReadyChange: (ready: boolean) => void;
    onSaturnReadyChange: (ready: boolean) => void;
  }) => {
    reportEarthReady = props.onEarthReadyChange;
    reportSaturnReady = props.onSaturnReadyChange;
    return (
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
    );
  },
}));

vi.mock("@/components/observatory/galaxy", () => ({
  default: (props: {
    panOffset?: number;
    panVelocity?: number;
    density: number;
    disableAnimation: boolean;
    hueShift: number;
    starSpeed: number;
    twinkleIntensity: number;
    mouseInteraction: boolean;
  }) => (
    <div
      data-testid="mock-galaxy"
      data-pan-offset={String(props.panOffset ?? 0)}
      data-pan-velocity={String(props.panVelocity ?? 0)}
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
    mockPush.mockReset();
    delete process.env.NEXT_PUBLIC_OBSERVATORY_MODEL_SOURCE;
  });

  it("renders Galaxy as a gently twinkling backdrop without flight or pointer effects", async () => {
    renderHero();
    const galaxy = await screen.findByTestId("mock-galaxy");
    await screen.findByTestId("mock-starfield-canvas");
    act(() => reportEarthReady(true));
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
    act(() => reportEarthReady(true));
    expect(canvas).toHaveAttribute("data-paused", "false");

    fireEvent.click(screen.getByRole("button", { name: "Pausar escena" }));
    expect(canvas).toHaveAttribute("data-paused", "true");
    fireEvent.click(screen.getByRole("button", { name: "Reanudar escena" }));
    expect(canvas).toHaveAttribute("data-paused", "false");
  });

  it("shows the Earth preview with high priority until WebGL draws and restores it on context loss", async () => {
    renderHero();
    const preview = screen.getByRole("img", { name: /Tierra/ });
    expect(preview).toBeVisible();
    expect(preview).toHaveAttribute("fetchpriority", "high");
    expect(preview).toHaveAttribute("src", "/earth.webp");

    const galaxy = await screen.findByTestId("mock-galaxy");
    const canvas = await screen.findByTestId("mock-starfield-canvas");
    expect(canvas).toHaveAttribute("data-paused", "true");
    expect(galaxy).toHaveAttribute("data-frozen", "true");

    act(() => reportEarthReady(true));
    expect(screen.queryByRole("img", { name: /Tierra/ })).toBeNull();
    expect(canvas).toHaveAttribute("data-paused", "false");
    expect(galaxy).toHaveAttribute("data-frozen", "false");

    act(() => reportEarthReady(false));
    expect(screen.getByRole("img", { name: /Tierra/ })).toBeVisible();
    expect(canvas).toHaveAttribute("data-paused", "true");
    expect(galaxy).toHaveAttribute("data-frozen", "true");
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
    expect(screen.queryByRole("img", { name: /Saturno/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ir a cielo profundo" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    await waitFor(() => expect(Number(canvas.dataset.intro)).toBeGreaterThan(0));
    expect(Number(canvas.dataset.intro)).toBeLessThan(1);
  });

  it("shows the Saturn preview until WebGL draws, pauses sky animation while covered, and hides it in deep sky", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const { rerender } = renderHero();
    const galaxy = await screen.findByTestId("mock-galaxy");
    const canvas = await screen.findByTestId("mock-starfield-canvas");

    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    await screen.findByRole("button", { name: "Ir a cielo profundo" });

    mockUseReducedMotion.mockReturnValue(false);
    rerender(
      <LiveAnnouncerProvider>
        <ObservatoryHero />
      </LiveAnnouncerProvider>,
    );

    expect(screen.getByRole("heading", { name: "Planetario" })).toBeVisible();
    const preview = screen.getByRole("img", { name: /Saturno/ });
    expect(preview).toBeVisible();
    expect(preview).toHaveAttribute("fetchpriority", "high");
    expect(preview).toHaveAttribute("src", "/saturn.webp");
    expect(canvas).toHaveAttribute("data-paused", "true");
    expect(galaxy).toHaveAttribute("data-frozen", "true");

    act(() => reportSaturnReady(true));
    expect(screen.queryByRole("img", { name: /Saturno/ })).toBeNull();
    expect(canvas).toHaveAttribute("data-paused", "false");
    expect(galaxy).toHaveAttribute("data-frozen", "false");

    act(() => reportSaturnReady(false));
    expect(screen.getByRole("img", { name: /Saturno/ })).toBeVisible();
    expect(canvas).toHaveAttribute("data-paused", "true");
    expect(galaxy).toHaveAttribute("data-frozen", "true");

    mockUseReducedMotion.mockReturnValue(true);
    rerender(
      <LiveAnnouncerProvider>
        <ObservatoryHero />
      </LiveAnnouncerProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ir a cielo profundo" }));
    await screen.findByRole("button", { name: "Volver a Saturno" });
    expect(screen.queryByRole("img", { name: /Saturno/ })).toBeNull();
  });

  it("travels by button between Saturn and deep sky, with category photos at each stop", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const first = renderHero();
    const canvas = await screen.findByTestId("mock-starfield-canvas");
    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    const planetsLink = await screen.findByRole("link", { name: "Ver fotos de planetas" });
    expect(planetsLink).toHaveAttribute("href", "/capturas?tipo=planetaria");
    fireEvent.click(canvas);
    expect(mockPush).toHaveBeenCalledWith("/capturas?tipo=planetaria");
    Object.defineProperty(window, "scrollY", { configurable: true, value: 1200 });
    fireEvent.scroll(window);
    expect(canvas).toHaveAttribute("data-scroll-progress", "0");
    expect(canvas).toHaveAttribute("data-black-hole-requested", "false");
    fireEvent.click(screen.getByRole("button", { name: "Ir a cielo profundo" }));
    expect(canvas).toHaveAttribute("data-black-hole-requested", "true");
    await waitFor(() => expect(canvas).toHaveAttribute("data-scroll-progress", "1"));
    const deepSkyLink = await screen.findByRole("link", { name: "Ver fotos de cielo profundo" });
    expect(deepSkyLink).toHaveAttribute("href", "/capturas?tipo=cielo-profundo");
    fireEvent.click(canvas);
    expect(mockPush).toHaveBeenCalledWith("/capturas?tipo=cielo-profundo");
    expect(canvas).toHaveAttribute("data-scroll-progress", "1");
    fireEvent.click(screen.getByRole("button", { name: "Volver a Saturno" }));
    await waitFor(() => expect(canvas).toHaveAttribute("data-scroll-progress", "0"));
    expect(screen.getByRole("link", { name: "Ver fotos de planetas" })).toHaveAttribute(
      "href",
      "/capturas?tipo=planetaria",
    );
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

  it("pans the Galaxy starfield laterally with directional trail velocity unless reduced motion is enabled", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const { rerender } = renderHero();
    const galaxy = await screen.findByTestId("mock-galaxy");
    expect(galaxy.dataset.panOffset).toBe("0");
    expect(galaxy.dataset.panVelocity).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    await screen.findByRole("button", { name: "Ir a cielo profundo" });
    expect(galaxy.dataset.panOffset).toBe("0");
    expect(galaxy.dataset.panVelocity).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Ir a cielo profundo" }));
    await screen.findByRole("button", { name: "Volver a Saturno" });
    expect(galaxy.dataset.panOffset).toBe("0");
    expect(galaxy.dataset.panVelocity).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: "Volver a Saturno" }));
    await screen.findByRole("button", { name: "Ir a cielo profundo" });

    mockUseReducedMotion.mockReturnValue(false);
    rerender(
      <LiveAnnouncerProvider>
        <ObservatoryHero />
      </LiveAnnouncerProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ir a cielo profundo" }));
    await waitFor(() => {
      expect(Number(galaxy.dataset.panOffset)).toBeGreaterThan(0);
      expect(Number(galaxy.dataset.panVelocity)).toBeGreaterThan(0);
    });
  });

  it("reverses trail velocity when panning back from deep sky to Saturn", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    const { rerender } = renderHero();
    const galaxy = await screen.findByTestId("mock-galaxy");
    fireEvent.click(screen.getByRole("button", { name: "Entrar al observatorio" }));
    await screen.findByRole("button", { name: "Ir a cielo profundo" });
    fireEvent.click(screen.getByRole("button", { name: "Ir a cielo profundo" }));
    await screen.findByRole("button", { name: "Volver a Saturno" });

    mockUseReducedMotion.mockReturnValue(false);
    rerender(
      <LiveAnnouncerProvider>
        <ObservatoryHero />
      </LiveAnnouncerProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Volver a Saturno" }));
    await waitFor(() => expect(Number(galaxy.dataset.panVelocity)).toBeLessThan(0));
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
    expect(screen.getByRole("link", { name: "Nestaeric" })).toHaveAttribute(
      "href",
      "https://sketchfab.com/3d-models/saturn-c09a1970148c43ad99db134a9d6d00b5",
    );
    expect(screen.getByRole("link", { name: "CC-BY-4.0" })).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by/4.0/",
    );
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

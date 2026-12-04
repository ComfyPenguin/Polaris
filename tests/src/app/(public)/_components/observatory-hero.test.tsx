import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";
import { ObservatoryHero } from "@/app/(public)/_components/observatory-hero";

const mockUseReducedMotion = vi.fn(() => false);

vi.mock("@/hooks/use-reduced-motion", () => ({
  useReducedMotion: () => mockUseReducedMotion(),
}));

vi.mock("@/components/observatory/starfield-canvas", () => ({
  StarfieldCanvas: (props: {
    activeScene: string;
    introProgress: number;
    paused: boolean;
    reducedMotion: boolean;
  }) => (
    <div
      data-testid="mock-starfield-canvas"
      data-scene={props.activeScene}
      data-paused={String(props.paused)}
      data-reduced={String(props.reducedMotion)}
      data-intro={String(props.introProgress)}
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
    sessionStorage.clear();
  });

  it("shows the Earth orbital intro initially and lets the user skip directly into the category explorer", async () => {
    renderHero();

    const canvas = await screen.findByTestId("mock-starfield-canvas");
    expect(canvas).toHaveAttribute("data-scene", "earth");

    const skipIntroButton = screen.getByRole("button", { name: /Saltar intro/i });
    fireEvent.click(skipIntroButton);

    expect(canvas).toHaveAttribute("data-scene", "galaxias");
    expect(screen.getByRole("heading", { level: 1, name: "Galaxias" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Explorar capturas/i })).toHaveAttribute(
      "href",
      "#telemetria",
    );
  });

  it("cycles cleanly through Planetaria, Galaxias, Nebulosas, and Cúmulos via side buttons and keyboard", async () => {
    sessionStorage.setItem("polaris:intro-seen", "1");
    renderHero();

    const canvas = await screen.findByTestId("mock-starfield-canvas");
    expect(canvas).toHaveAttribute("data-scene", "galaxias");

    // Step forward via side orbital control to Nebulosas
    fireEvent.click(screen.getByRole("button", { name: /Siguiente categoría: Nebulosas/i }));
    expect(canvas).toHaveAttribute("data-scene", "nebulosas");
    expect(screen.getByRole("heading", { level: 1, name: "Nebulosas" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Nebulosas/i);

    // Step forward via keyboard ArrowRight to Cúmulos
    fireEvent.keyDown(screen.getByRole("region", { name: /Explorador orbital/i }), {
      key: "ArrowRight",
    });
    expect(canvas).toHaveAttribute("data-scene", "cumulos");
    expect(screen.getByRole("heading", { level: 1, name: "Cúmulos" })).toBeInTheDocument();

    // Wrap forward via ArrowRight to Planetaria
    fireEvent.keyDown(screen.getByRole("region", { name: /Explorador orbital/i }), {
      key: "ArrowRight",
    });
    expect(canvas).toHaveAttribute("data-scene", "planetaria");
    expect(screen.getByRole("heading", { level: 1, name: "Planetaria" })).toBeInTheDocument();
    expect(screen.getByText("Planetas del Sistema Solar y Luna")).toBeInTheDocument();

    // Wrap backward via side orbital control back to Cúmulos
    fireEvent.click(screen.getByRole("button", { name: /Categoría anterior: Cúmulos/i }));
    expect(canvas).toHaveAttribute("data-scene", "cumulos");
  });

  it("respects prefers-reduced-motion by skipping intro and pausing WebGL rotation automatically", async () => {
    mockUseReducedMotion.mockReturnValue(true);
    renderHero();

    const canvas = await screen.findByTestId("mock-starfield-canvas");
    expect(canvas).toHaveAttribute("data-scene", "galaxias");
    expect(canvas).toHaveAttribute("data-reduced", "true");
    expect(canvas).toHaveAttribute("data-paused", "true");

    const pauseBtn = screen.getByRole("button", { name: /Reanudar escena/i });
    expect(pauseBtn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(pauseBtn);
    expect(canvas).toHaveAttribute("data-paused", "false");
  });
});

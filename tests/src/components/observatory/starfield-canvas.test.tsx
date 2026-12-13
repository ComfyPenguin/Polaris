import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { StarfieldCanvas } from "@/components/observatory/starfield-canvas";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers the static Gargantua only in deep sky if WebGL is unavailable", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const props = {
    introProgress: 1,
    isIntroActive: false,
    scrollProgress: 0,
    blackHoleRequested: true,
    paused: true,
    reducedMotion: true,
  };
  const { rerender } = render(<StarfieldCanvas {...props} />);
  expect(screen.queryByRole("img", { name: /Gargantua/ })).toBeNull();
  rerender(<StarfieldCanvas {...props} scrollProgress={1} />);
  const poster = await screen.findByRole("img", { name: /Gargantua/ });
  expect(poster).toBeVisible();
  rerender(<StarfieldCanvas {...props} />);
  expect(screen.queryByRole("img", { name: /Gargantua/ })).toBeNull();
});

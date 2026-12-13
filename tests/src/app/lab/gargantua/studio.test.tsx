import { webglContext } from "@tests/mocks/webgl";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { Studio } from "@/app/lab/gargantua/studio";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("retains a static view if WebGL is unavailable", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  render(<Studio />);
  expect(await screen.findByRole("status")).toHaveTextContent(/Vista estática/);
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.getByRole("img", { name: /plasma/ })).toBeVisible();
  expect(screen.getByRole("heading")).toHaveTextContent("Gargantua");
});
it("supports keyboard-accessible adjustments, pause and reset", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(webglContext());
  render(<Studio />);
  await vi.waitFor(() => expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalled());
  const tilt = screen.getByRole("slider", { name: /Inclinación/ });
  const zoom = screen.getByRole("slider", { name: /Zoom/ });
  fireEvent.change(tilt, { target: { value: "20" } });
  fireEvent.change(zoom, { target: { value: "135" } });
  expect(tilt).toHaveValue("20");
  expect(zoom).toHaveValue("135");
  fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
  fireEvent.click(screen.getByRole("button", { name: "Restablecer vista" }));
  expect(tilt).toHaveValue("6");
  expect(zoom).toHaveValue("100");
  expect(screen.getByRole("button", { name: "Reanudar" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Ocultar controles" }));
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Mostrar controles" }));
  expect(screen.getByRole("slider", { name: "Zoom" })).toHaveValue("100");
});
it("starts without animation when reduced motion is requested", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const context = webglContext();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  render(<Studio />);
  await vi.waitFor(() => expect(context.drawArrays).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "Reanudar" })).toBeVisible();
  expect(context.drawArrays).toHaveBeenCalledTimes(1);
});

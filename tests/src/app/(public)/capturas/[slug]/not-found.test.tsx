import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CaptureNotFoundPage from "@/app/(public)/capturas/[slug]/not-found";

describe("Capture not-found page", () => {
  it("renders Spanish not-found copy with navigation links back to gallery and observatory", () => {
    render(<CaptureNotFoundPage />);

    expect(screen.getByRole("heading", { name: /Captura no encontrada/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Explorar galería/i })).toHaveAttribute(
      "href",
      "/capturas",
    );
    expect(screen.getByRole("link", { name: /Volver al observatorio/i })).toHaveAttribute(
      "href",
      "/",
    );
  });
});

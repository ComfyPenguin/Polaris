import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ObservatoryTelemetry } from "@/app/(public)/_components/observatory-telemetry";

describe("ObservatoryTelemetry", () => {
  it("renders Spanish telemetry, optical setup specs, and clear reference-mode note", () => {
    render(<ObservatoryTelemetry />);

    expect(screen.getByRole("heading", { level: 2, name: /Telemetría/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /Equipo óptico/i })).toBeInTheDocument();

    // Categories matrix in telemetry table
    expect(screen.getByText("Planetaria")).toBeInTheDocument();
    expect(screen.getByText("Galaxias")).toBeInTheDocument();
    expect(screen.getByText("Nebulosas")).toBeInTheDocument();
    expect(screen.getByText("Cúmulos")).toBeInTheDocument();

    // Honest labeling before D1/R2 dynamic archive connects in COM-10
    expect(screen.getByText(/telemetría de referencia/i)).toBeInTheDocument();
  });
});

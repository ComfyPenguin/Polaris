import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ObservatoryStatusCard } from "@/components/observatory-status-card";

describe("ObservatoryStatusCard", () => {
  it("renders the Spanish Polaris status shell and toggles telemetry details", () => {
    render(<ObservatoryStatusCard />);

    expect(screen.getByRole("heading", { name: "Polaris" })).toBeInTheDocument();
    expect(screen.getByText("Observatorio en línea")).toBeInTheDocument();
    expect(screen.getByText("polaris.andypr.dev")).toBeInTheDocument();

    const toggleButton = screen.getByRole("button", { name: "Ver telemetría del sistema" });
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggleButton);

    expect(toggleButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Stack verificado: Next\.js App Router/i)).toBeInTheDocument();
  });
});

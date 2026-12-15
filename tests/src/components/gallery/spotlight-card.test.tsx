import Link from "next/link";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SpotlightCard } from "@/components/gallery/spotlight-card";

describe("SpotlightCard", () => {
  it("renders children, custom styling, and handles pointer and focus events safely", () => {
    render(
      <SpotlightCard spotlightColor="#7dd3fc" data-testid="spotlight-card" className="p-4">
        <Link href="/capturas/m31">Andrómeda (M31)</Link>
      </SpotlightCard>,
    );

    const card = screen.getByTestId("spotlight-card");
    const link = screen.getByRole("link", { name: "Andrómeda (M31)" });

    expect(card).toBeInTheDocument();
    expect(link).toHaveAttribute("href", "/capturas/m31");

    fireEvent.pointerMove(window, { clientX: 120, clientY: 80 });
    fireEvent.pointerDown(card, { clientX: 120, clientY: 80 });
    fireEvent.pointerUp(window, { pointerType: "mouse" });
    fireEvent.focusIn(link);
    fireEvent.focusOut(link);
  });
});

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SkipLink } from "@/components/a11y/skip-link";

describe("SkipLink", () => {
  it("renders a Spanish skip link pointing to #contenido-principal", () => {
    render(<SkipLink />);

    const link = screen.getByRole("link", { name: "Saltar al contenido principal" });
    expect(link).toHaveAttribute("href", "#contenido-principal");
  });
});

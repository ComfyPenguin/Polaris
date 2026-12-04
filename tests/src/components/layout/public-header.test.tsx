import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PublicHeader } from "@/components/layout/public-header";

describe("PublicHeader", () => {
  it("renders a Spanish observatory header with brand link and primary navigation", () => {
    render(<PublicHeader />);

    expect(screen.getByRole("banner")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Navegación principal" });
    expect(nav).toBeInTheDocument();

    const homeLink = screen.getByRole("link", { name: /Polaris/i });
    expect(homeLink).toHaveAttribute("href", "/");

    expect(screen.getByRole("link", { name: "Explorador" })).toHaveAttribute("href", "#explorador");
    expect(screen.getByRole("link", { name: "Telemetría" })).toHaveAttribute("href", "#telemetria");
    expect(screen.getByRole("link", { name: "Equipo" })).toHaveAttribute("href", "#equipo");
  });
});

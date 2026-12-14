import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LiveAnnouncerProvider, useLiveAnnouncer } from "@/components/a11y/live-announcer";

function TestTrigger() {
  const { announce } = useLiveAnnouncer();
  return (
    <button type="button" onClick={() => announce("Categoría activa: Nebulosas")}>
      Anunciar cambio
    </button>
  );
}

describe("LiveAnnouncerProvider", () => {
  it("mounts a polite status region and updates announcements when triggered", () => {
    render(
      <LiveAnnouncerProvider>
        <TestTrigger />
      </LiveAnnouncerProvider>,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Anunciar cambio" }));
    expect(status).toHaveTextContent("Categoría activa: Nebulosas");
  });

  it("recreates the DOM node for repeated identical announcements", () => {
    render(
      <LiveAnnouncerProvider>
        <TestTrigger />
      </LiveAnnouncerProvider>,
    );

    const status = screen.getByRole("status");
    const button = screen.getByRole("button", { name: "Anunciar cambio" });

    fireEvent.click(button);
    const firstNode = status.firstElementChild;
    expect(firstNode).not.toBeNull();
    expect(status).toHaveTextContent("Categoría activa: Nebulosas");

    fireEvent.click(button);
    expect(status.firstElementChild).not.toBeNull();
    expect(status.firstElementChild).not.toBe(firstNode);
    expect(status).toHaveTextContent("Categoría activa: Nebulosas");
  });
});

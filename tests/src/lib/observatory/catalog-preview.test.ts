import { describe, expect, it } from "vitest";
import {
  DEFAULT_CATEGORY_ID,
  OBSERVATORY_CATEGORIES,
  OBSERVATORY_EQUIPMENT_SPECS,
  formatSiderealAngle,
  formatUtcObservatoryClock,
  getAdjacentCategories,
  getCategoryById,
  wrapCategoryIndex,
} from "@/lib/observatory/catalog-preview";

describe("observatory catalog preview", () => {
  it("defines the four agreed categories in Spanish with Planetaria including planets and Moon", () => {
    expect(OBSERVATORY_CATEGORIES.map((c) => c.id)).toEqual([
      "planetaria",
      "galaxias",
      "nebulosas",
      "cumulos",
    ]);
    expect(OBSERVATORY_CATEGORIES.map((c) => c.title)).toEqual([
      "Planetaria",
      "Galaxias",
      "Nebulosas",
      "Cúmulos",
    ]);

    const planetaria = OBSERVATORY_CATEGORIES[0];
    expect(planetaria?.description).toMatch(/Luna/i);

    for (const category of OBSERVATORY_CATEGORIES) {
      expect(category.subtitle.length).toBeGreaterThan(5);
      expect(category.description.length).toBeGreaterThan(20);
      expect(category.ra).toMatch(/\d+h\s+\d+m/);
      expect(category.dec).toMatch(/[+-]\d+°/);
      expect(category.fov.length).toBeGreaterThan(2);
      expect(category.optics.length).toBeGreaterThan(3);
      expect(category.featuredObjectCount).toBeGreaterThan(0);
    }
  });

  it("wraps orbital category indices across negative and overflowing bounds", () => {
    expect(wrapCategoryIndex(0, 4)).toBe(0);
    expect(wrapCategoryIndex(4, 4)).toBe(0);
    expect(wrapCategoryIndex(-1, 4)).toBe(3);
    expect(wrapCategoryIndex(-5, 4)).toBe(3);
    expect(wrapCategoryIndex(7, 4)).toBe(3);
    expect(wrapCategoryIndex(1, 0)).toBe(0);
  });

  it("resolves adjacent categories around the orbital loop", () => {
    const startLoop = getAdjacentCategories("planetaria");
    expect(startLoop.previous.id).toBe("cumulos");
    expect(startLoop.current.id).toBe("planetaria");
    expect(startLoop.next.id).toBe("galaxias");
    expect(startLoop.currentIndex).toBe(0);

    const endLoop = getAdjacentCategories("cumulos");
    expect(endLoop.previous.id).toBe("nebulosas");
    expect(endLoop.current.id).toBe("cumulos");
    expect(endLoop.next.id).toBe("planetaria");
    expect(endLoop.currentIndex).toBe(3);
  });

  it("falls back safely to the default category when given an unknown id", () => {
    expect(DEFAULT_CATEGORY_ID).toBe("galaxias");
    expect(getCategoryById("desconocida").id).toBe(DEFAULT_CATEGORY_ID);
    expect(getCategoryById("nebulosas").id).toBe("nebulosas");
  });

  it("exposes structured reference observatory equipment telemetry", () => {
    expect(OBSERVATORY_EQUIPMENT_SPECS.length).toBeGreaterThanOrEqual(4);
    for (const item of OBSERVATORY_EQUIPMENT_SPECS) {
      expect(item.id.length).toBeGreaterThan(0);
      expect(item.role.length).toBeGreaterThan(0);
      expect(item.instrument.length).toBeGreaterThan(0);
      expect(item.spec.length).toBeGreaterThan(0);
    }
  });

  it("formats deterministic UTC observatory clock and local sidereal time", () => {
    const sampleDate = new Date("2026-12-04T21:05:09Z");
    expect(formatUtcObservatoryClock(sampleDate)).toBe("2026-12-04 · 21:05:09 UTC");
    expect(formatSiderealAngle(sampleDate)).toMatch(/^LST \d{2}h \d{2}m$/);
    expect(formatSiderealAngle(sampleDate)).toBe(
      formatSiderealAngle(new Date("2026-12-04T21:05:09Z")),
    );
  });
});

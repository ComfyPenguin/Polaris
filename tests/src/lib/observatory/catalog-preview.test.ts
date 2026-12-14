import { describe, expect, it } from "vitest";
import {
  DEFAULT_CATEGORY_ID,
  OBSERVATORY_CATEGORIES,
  OBSERVATORY_EQUIPMENT_SPECS,
  formatSiderealAngle,
  formatUtcObservatoryClock,
  getAdjacentCategories,
  getCategoryById,
  normalizeWheelDelta,
  wrapCategoryIndex,
} from "@/lib/observatory/catalog-preview";

describe("observatory catalog preview", () => {
  it("defines the two focused Spanish categories (Planetario and Cielo profundo) mapped to 3D scenes", () => {
    expect(OBSERVATORY_CATEGORIES.map((c) => c.id)).toEqual(["planetaria", "cielo-profundo"]);
    expect(OBSERVATORY_CATEGORIES.map((c) => c.title)).toEqual(["Planetario", "Cielo profundo"]);
    expect(OBSERVATORY_CATEGORIES.map((c) => c.scene)).toEqual(["planetaria", "black-hole"]);

    const planetaria = OBSERVATORY_CATEGORIES[0];
    expect(planetaria?.description).toMatch(/Luna/i);
    expect(planetaria?.description).toMatch(/eclipses/i);

    const deepSky = OBSERVATORY_CATEGORIES[1];
    expect(deepSky?.description).toMatch(/agujeros negros/i);
    expect(deepSky?.description).toMatch(/galaxias/i);
    expect(deepSky?.description).toMatch(/nebulosas/i);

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

  it("resolves adjacent categories around the 2-category orbital loop", () => {
    const startLoop = getAdjacentCategories("planetaria");
    expect(startLoop.previous.id).toBe("cielo-profundo");
    expect(startLoop.current.id).toBe("planetaria");
    expect(startLoop.next.id).toBe("cielo-profundo");
    expect(startLoop.currentIndex).toBe(0);

    const endLoop = getAdjacentCategories("cielo-profundo");
    expect(endLoop.previous.id).toBe("planetaria");
    expect(endLoop.current.id).toBe("cielo-profundo");
    expect(endLoop.next.id).toBe("planetaria");
    expect(endLoop.currentIndex).toBe(1);
  });

  it("falls back safely to the default category Planetaria when given an unknown id", () => {
    expect(DEFAULT_CATEGORY_ID).toBe("planetaria");
    expect(getCategoryById("desconocida").id).toBe(DEFAULT_CATEGORY_ID);
    expect(getCategoryById("cielo-profundo").id).toBe("cielo-profundo");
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

  it("normalizes wheel deltas across axes and DOM_DELTA modes", () => {
    expect(normalizeWheelDelta(0, 120, 0)).toBe(120);
    expect(normalizeWheelDelta(90, 15, 0)).toBe(90);
    expect(normalizeWheelDelta(0, 3, 1)).toBe(96);
    expect(normalizeWheelDelta(0, -1, 2)).toBe(-400);
    expect(normalizeWheelDelta(0, 0, 0)).toBe(0);
  });
});

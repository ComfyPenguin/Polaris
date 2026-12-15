import { describe, expect, it } from "vitest";
import {
  formatDeclination,
  formatExposureDuration,
  formatFieldOfView,
  formatFocalRatio,
  formatOrientation,
  formatPixelScale,
  formatRightAscension,
  formatSubframes,
  getCategoryLabelEs,
  getConstellationNameEs,
  getObjectTypeLabelEs,
  getObjectTypesForCategory,
  mapObjectTypeToCategory,
} from "@/lib/astro/coordinates";

describe("astronomical coordinate formatters and catalog mappings", () => {
  it("formats Right Ascension degrees to sexagesimal HMS with safe rollover", () => {
    expect(formatRightAscension(0)).toBe("00h 00m 00.00s");
    expect(formatRightAscension(10.68479)).toBe("00h 42m 44.35s");
    expect(formatRightAscension(359.99999)).toBe("00h 00m 00.00s");
    expect(formatRightAscension(null)).toBeNull();
    expect(formatRightAscension(undefined)).toBeNull();
    expect(formatRightAscension(-1)).toBeNull();
    expect(formatRightAscension(360)).toBeNull();
  });

  it("formats Declination degrees to DMS preserving negative signs near zero", () => {
    expect(formatDeclination(41.268889)).toBe("+41° 16′ 08″");
    expect(formatDeclination(-0.415222)).toBe("-00° 24′ 55″");
    expect(formatDeclination(0)).toBe("+00° 00′ 00″");
    expect(formatDeclination(-90)).toBe("-90° 00′ 00″");
    expect(formatDeclination(90)).toBe("+90° 00′ 00″");
    expect(formatDeclination(-90.1)).toBeNull();
    expect(formatDeclination(91)).toBeNull();
    expect(formatDeclination(null)).toBeNull();
  });

  it("formats FOV, pixel scale, orientation, exposure, subframes, and focal ratio", () => {
    expect(formatFieldOfView(2.4, 1.6)).toBe("2.4° × 1.6°");
    expect(formatFieldOfView(0.7, 0.467)).toBe("42′ × 28′");
    expect(formatFieldOfView(null, null)).toBeNull();

    expect(formatPixelScale(1.98)).toBe("1.98″/px");
    expect(formatPixelScale(0)).toBeNull();

    expect(formatOrientation(142.5)).toBe("142.5° E de N");
    expect(formatOrientation(null)).toBeNull();

    expect(formatExposureDuration(24300)).toBe("6h 45m");
    expect(formatExposureDuration(2550)).toBe("42m 30s");
    expect(formatExposureDuration(180)).toBe("180 s");
    expect(formatExposureDuration(null)).toBeNull();

    expect(formatSubframes(81, 300)).toBe("81 × 300 s");
    expect(formatSubframes(81, null)).toBe("81 tomas");
    expect(formatSubframes(null, 300)).toBeNull();

    expect(formatFocalRatio(400, 80)).toBe("f/5.0");
    expect(formatFocalRatio(480, 100)).toBe("f/4.8");
    expect(formatFocalRatio(null, 80)).toBeNull();
  });

  it("maps categories, OpenNGC object types, and IAU constellations to Spanish labels", () => {
    expect(getObjectTypesForCategory("galaxias")).toContain("G");
    expect(getObjectTypesForCategory("nebulosas")).toContain("HII");
    expect(getObjectTypesForCategory("cumulos")).toContain("OCl");
    expect(getObjectTypesForCategory("planetaria")).toContain("Planet");
    expect(getObjectTypesForCategory("cielo-profundo")).toEqual(
      expect.arrayContaining(["G", "HII", "OCl"]),
    );

    expect(mapObjectTypeToCategory("G")).toBe("galaxias");
    expect(mapObjectTypeToCategory("HII")).toBe("nebulosas");
    expect(mapObjectTypeToCategory("GCl")).toBe("cumulos");
    expect(mapObjectTypeToCategory("Planet")).toBe("planetaria");
    expect(mapObjectTypeToCategory("Unknown")).toBeNull();

    expect(getCategoryLabelEs("cielo-profundo")).toBe("Cielo profundo");
    expect(getCategoryLabelEs("planetaria")).toBe("Planetaria");

    expect(getObjectTypeLabelEs("G")).toBe("Galaxia");
    expect(getObjectTypeLabelEs("HII")).toBe("Nebulosa de emisión");
    expect(getObjectTypeLabelEs("PN")).toBe("Nebulosa planetaria");
    expect(getObjectTypeLabelEs("OCl")).toBe("Cúmulo abierto");

    expect(getConstellationNameEs("And")).toBe("Andrómeda");
    expect(getConstellationNameEs("Ori")).toBe("Orión");
    expect(getConstellationNameEs("Cyg")).toBe("Cisne");
    expect(getConstellationNameEs("XYZ")).toBe("XYZ");
  });
});

import { describe, expect, it } from "vitest";
import {
  buildCdnPurgePrefix,
  buildPrivateStagingKey,
  buildPublicCdnUrl,
  buildPublicPhotoKey,
  derivePublicKeyFromStagingKey,
  getCanonicalVariantFilename,
  getPrivateStagingPrefix,
  getPublicPhotoPrefix,
} from "@/lib/cdn";

describe("CDN keys and URL utilities", () => {
  describe("getCanonicalVariantFilename", () => {
    it("maps allowed variant and MIME pairs to canonical filenames", () => {
      expect(getCanonicalVariantFilename("thumb", "image/webp")).toBe("thumb.webp");
      expect(getCanonicalVariantFilename("web", "image/webp")).toBe("web.webp");
      expect(getCanonicalVariantFilename("solve", "image/jpeg")).toBe("solve.jpg");
      expect(getCanonicalVariantFilename("full", "image/jpeg")).toBe("full.jpg");
      expect(getCanonicalVariantFilename("full", "image/png")).toBe("full.png");
      expect(getCanonicalVariantFilename("full", "image/webp")).toBe("full.webp");
      expect(getCanonicalVariantFilename("full", "image/tiff")).toBe("full.tif");
    });

    it("throws on incompatible variant and MIME pairs", () => {
      expect(() => getCanonicalVariantFilename("thumb", "image/jpeg")).toThrow();
      expect(() => getCanonicalVariantFilename("web", "image/png")).toThrow();
      expect(() => getCanonicalVariantFilename("solve", "image/webp")).toThrow();
      expect(() =>
        getCanonicalVariantFilename("full", "application/fits" as unknown as "image/jpeg"),
      ).toThrow();
    });
  });

  describe("prefix and key builders", () => {
    it("builds safe staging and public prefixes and rejects invalid photo IDs", () => {
      expect(getPrivateStagingPrefix("photo-1")).toBe("private/staging/photo-1/");
      expect(getPublicPhotoPrefix("photo-1")).toBe("public/photos/photo-1/");

      expect(() => getPrivateStagingPrefix("../secret")).toThrow();
      expect(() => getPrivateStagingPrefix("photo/1")).toThrow();
      expect(() => getPublicPhotoPrefix("")).toThrow();
      expect(() => getPublicPhotoPrefix("-bad")).toThrow();
    });

    it("builds canonical private staging keys", () => {
      expect(buildPrivateStagingKey("photo-1", "thumb", "image/webp")).toBe(
        "private/staging/photo-1/thumb.webp",
      );
      expect(buildPrivateStagingKey("photo-1", "solve", "image/jpeg")).toBe(
        "private/staging/photo-1/solve.jpg",
      );
      expect(buildPrivateStagingKey("photo-1", "full", "image/tiff")).toBe(
        "private/staging/photo-1/full.tif",
      );
    });

    it("builds canonical public photo keys and rejects solve variant", () => {
      expect(buildPublicPhotoKey("photo-1", "thumb", "image/webp")).toBe(
        "public/photos/photo-1/thumb.webp",
      );
      expect(buildPublicPhotoKey("photo-1", "web", "image/webp")).toBe(
        "public/photos/photo-1/web.webp",
      );
      expect(buildPublicPhotoKey("photo-1", "full", "image/jpeg")).toBe(
        "public/photos/photo-1/full.jpg",
      );

      expect(() =>
        buildPublicPhotoKey("photo-1", "solve" as unknown as "web", "image/jpeg"),
      ).toThrow();
    });
  });

  describe("derivePublicKeyFromStagingKey", () => {
    it("promotes thumb, web, and full variants from private/staging to public/photos", () => {
      expect(derivePublicKeyFromStagingKey("private/staging/photo-1/thumb.webp")).toBe(
        "public/photos/photo-1/thumb.webp",
      );
      expect(derivePublicKeyFromStagingKey("private/staging/photo-1/web.webp")).toBe(
        "public/photos/photo-1/web.webp",
      );
      expect(derivePublicKeyFromStagingKey("private/staging/photo-1/full.png")).toBe(
        "public/photos/photo-1/full.png",
      );
    });

    it("rejects solve.jpg, already-public keys, traversal, and arbitrary paths", () => {
      expect(() => derivePublicKeyFromStagingKey("private/staging/photo-1/solve.jpg")).toThrow();
      expect(() => derivePublicKeyFromStagingKey("public/photos/photo-1/web.webp")).toThrow();
      expect(() => derivePublicKeyFromStagingKey("private/staging/../photo-1/web.webp")).toThrow();
      expect(() => derivePublicKeyFromStagingKey("arbitrary/photo-1/web.webp")).toThrow();
    });
  });

  describe("buildPublicCdnUrl", () => {
    it("normalizes trailing slashes and builds public CDN URLs", () => {
      expect(
        buildPublicCdnUrl("https://cdn-dev.polaris.andypr.dev", "public/photos/photo-1/web.webp"),
      ).toBe("https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/web.webp");

      expect(
        buildPublicCdnUrl("https://cdn.polaris.andypr.dev/", "public/photos/photo-1/full.jpg"),
      ).toBe("https://cdn.polaris.andypr.dev/public/photos/photo-1/full.jpg");
    });

    it("rejects private staging keys, r2.dev hosts, and non-https schemes", () => {
      expect(() =>
        buildPublicCdnUrl("https://cdn-dev.polaris.andypr.dev", "private/staging/photo-1/web.webp"),
      ).toThrow();
      expect(() =>
        buildPublicCdnUrl("https://pub-12345.r2.dev", "public/photos/photo-1/web.webp"),
      ).toThrow();
      expect(() =>
        buildPublicCdnUrl("http://cdn-dev.polaris.andypr.dev", "public/photos/photo-1/web.webp"),
      ).toThrow();
    });
  });

  describe("buildCdnPurgePrefix", () => {
    it("builds scheme-less prefix with trailing slash to isolate sibling photo IDs", () => {
      const prefix = buildCdnPurgePrefix("https://cdn-dev.polaris.andypr.dev/", "photo-1");
      expect(prefix).toBe("cdn-dev.polaris.andypr.dev/public/photos/photo-1/");
      expect("cdn-dev.polaris.andypr.dev/public/photos/photo-1/web.webp".startsWith(prefix)).toBe(
        true,
      );
      expect("cdn-dev.polaris.andypr.dev/public/photos/photo-10/web.webp".startsWith(prefix)).toBe(
        false,
      );

      expect(buildCdnPurgePrefix("https://cdn.polaris.andypr.dev", "m42-orion")).toBe(
        "cdn.polaris.andypr.dev/public/photos/m42-orion/",
      );
    });

    it("rejects r2.dev hosts, non-https schemes, and invalid photo IDs", () => {
      expect(() => buildCdnPurgePrefix("https://pub-abc.r2.dev", "photo-1")).toThrow();
      expect(() => buildCdnPurgePrefix("http://cdn-dev.polaris.andypr.dev", "photo-1")).toThrow();
      expect(() => buildCdnPurgePrefix("https://cdn-dev.polaris.andypr.dev", "../bad")).toThrow();
    });
  });
});

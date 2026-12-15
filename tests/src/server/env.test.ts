import { describe, expect, it } from "vitest";
import { InMemoryR2Bucket } from "@tests/mocks/r2-bucket";
import { AppError } from "@/server/errors";
import {
  resolveCdnPurgeConfig,
  resolvePublicCdnBaseUrl,
  resolveR2BucketBinding,
  resolveR2S3Config,
} from "@/server/env";

describe("server environment resolution", () => {
  describe("resolveR2BucketBinding", () => {
    it("returns the R2_BUCKET binding when configured", () => {
      const bucket = new InMemoryR2Bucket();
      expect(resolveR2BucketBinding({ R2_BUCKET: bucket })).toBe(bucket);
    });

    it("throws CONFIGURATION_ERROR when R2_BUCKET binding is missing", () => {
      expect(() => resolveR2BucketBinding({})).toThrowError(AppError);
      try {
        resolveR2BucketBinding({});
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe("CONFIGURATION_ERROR");
      }
    });
  });

  describe("resolveR2S3Config", () => {
    it("accepts valid dev and prod bucket + CDN base URL combinations", () => {
      const devConfig = resolveR2S3Config({
        R2_ACCOUNT_ID: "testr2account1234",
        R2_ACCESS_KEY_ID: "test-r2-access-key",
        R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
        R2_BUCKET_NAME: "polaris-dev",
        R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev/",
      });

      expect(devConfig).toEqual({
        accountId: "testr2account1234",
        accessKeyId: "test-r2-access-key",
        secretAccessKey: "test-r2-secret-key",
        bucketName: "polaris-dev",
        publicBaseUrl: "https://cdn-dev.polaris.andypr.dev",
      });

      const prodConfig = resolveR2S3Config({
        R2_ACCOUNT_ID: "testr2account1234",
        R2_ACCESS_KEY_ID: "test-r2-access-key",
        R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
        R2_BUCKET_NAME: "polaris-prod",
        R2_PUBLIC_BASE_URL: "https://cdn.polaris.andypr.dev",
      });

      expect(prodConfig.bucketName).toBe("polaris-prod");
      expect(prodConfig.publicBaseUrl).toBe("https://cdn.polaris.andypr.dev");
    });

    it("rejects *.r2.dev, non-https URLs, unknown buckets, and dev/prod mismatches", () => {
      const base = {
        R2_ACCOUNT_ID: "testr2account1234",
        R2_ACCESS_KEY_ID: "test-r2-access-key",
        R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
      };

      expect(() =>
        resolveR2S3Config({
          ...base,
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "https://pub-abc.r2.dev",
        }),
      ).toThrowError(AppError);

      expect(() =>
        resolveR2S3Config({
          ...base,
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "http://cdn-dev.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);

      expect(() =>
        resolveR2S3Config({
          ...base,
          R2_BUCKET_NAME: "arbitrary-bucket",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);

      // Dev bucket paired with prod CDN URL
      expect(() =>
        resolveR2S3Config({
          ...base,
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "https://cdn.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);

      // Prod bucket paired with dev CDN URL
      expect(() =>
        resolveR2S3Config({
          ...base,
          R2_BUCKET_NAME: "polaris-prod",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);
    });

    it("rejects missing credentials without leaking secret values in error messages", () => {
      expect(() =>
        resolveR2S3Config({
          R2_ACCOUNT_ID: "testr2account1234",
          R2_ACCESS_KEY_ID: "test-r2-access-key",
          R2_SECRET_ACCESS_KEY: "",
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);

      try {
        resolveR2S3Config({
          R2_ACCOUNT_ID: "",
          R2_ACCESS_KEY_ID: "test-r2-access-key",
          R2_SECRET_ACCESS_KEY: "super-sensitive-secret-value",
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        });
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe("CONFIGURATION_ERROR");
        expect((error as AppError).message).not.toContain("super-sensitive-secret-value");
      }
    });

    it("rejects R2_ACCOUNT_ID containing invalid hostname characters", () => {
      for (const badAccountId of ["bad.host/evil", "acct@evil.com", "short", "a".repeat(65)]) {
        expect(() =>
          resolveR2S3Config({
            R2_ACCOUNT_ID: badAccountId,
            R2_ACCESS_KEY_ID: "test-r2-access-key",
            R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
            R2_BUCKET_NAME: "polaris-dev",
            R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
          }),
        ).toThrowError(AppError);
      }
    });
  });

  describe("resolveCdnPurgeConfig", () => {
    it("accepts valid zone ID, purge token, and HTTPS custom domain", () => {
      expect(
        resolveCdnPurgeConfig({
          CF_ZONE_ID: "test-zone-id",
          CF_CACHE_PURGE_API_TOKEN: "test-purge-token",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev/",
        }),
      ).toEqual({
        zoneId: "test-zone-id",
        apiToken: "test-purge-token",
        publicBaseUrl: "https://cdn-dev.polaris.andypr.dev",
      });
    });

    it("rejects missing values, r2.dev URLs, and non-https URLs without leaking secrets", () => {
      expect(() =>
        resolveCdnPurgeConfig({
          CF_ZONE_ID: "test-zone-id",
          CF_CACHE_PURGE_API_TOKEN: "test-purge-token",
          R2_PUBLIC_BASE_URL: "https://pub-123.r2.dev",
        }),
      ).toThrowError(AppError);

      try {
        resolveCdnPurgeConfig({
          CF_ZONE_ID: "",
          CF_CACHE_PURGE_API_TOKEN: "super-secret-purge-token",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        });
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe("CONFIGURATION_ERROR");
        expect((error as AppError).message).not.toContain("super-secret-purge-token");
      }
    });

    it("rejects mismatched R2_BUCKET_NAME and R2_PUBLIC_BASE_URL when R2_BUCKET_NAME is provided", () => {
      expect(() =>
        resolveCdnPurgeConfig({
          CF_ZONE_ID: "test-zone-id",
          CF_CACHE_PURGE_API_TOKEN: "test-purge-token",
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "https://cdn.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);

      expect(() =>
        resolveCdnPurgeConfig({
          CF_ZONE_ID: "test-zone-id",
          CF_CACHE_PURGE_API_TOKEN: "test-purge-token",
          R2_BUCKET_NAME: "polaris-prod",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);

      expect(
        resolveCdnPurgeConfig({
          CF_ZONE_ID: "test-zone-id",
          CF_CACHE_PURGE_API_TOKEN: "test-purge-token",
          R2_BUCKET_NAME: "polaris-dev",
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev",
        }),
      ).toEqual({
        zoneId: "test-zone-id",
        apiToken: "test-purge-token",
        publicBaseUrl: "https://cdn-dev.polaris.andypr.dev",
      });
    });
  });

  describe("resolvePublicCdnBaseUrl", () => {
    it("normalizes explicit R2_PUBLIC_BASE_URL and falls back to default CDN origin", () => {
      expect(
        resolvePublicCdnBaseUrl({
          R2_PUBLIC_BASE_URL: "https://cdn-dev.polaris.andypr.dev/",
        }),
      ).toBe("https://cdn-dev.polaris.andypr.dev");

      expect(resolvePublicCdnBaseUrl({})).toBe("https://cdn.polaris.andypr.dev");
    });

    it("throws CONFIGURATION_ERROR on *.r2.dev or non-https URLs", () => {
      expect(() =>
        resolvePublicCdnBaseUrl({
          R2_PUBLIC_BASE_URL: "https://pub-123.r2.dev",
        }),
      ).toThrowError(AppError);

      expect(() =>
        resolvePublicCdnBaseUrl({
          R2_PUBLIC_BASE_URL: "http://cdn.polaris.andypr.dev",
        }),
      ).toThrowError(AppError);
    });
  });
});

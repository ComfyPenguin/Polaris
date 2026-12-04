import { describe, expect, it, vi } from "vitest";
import type { CdnPurgeConfig } from "@/server/env";
import { AppError } from "@/server/errors";
import { purgeCdnUrls, purgePhotoCdnCache } from "@/server/r2/cdn-purge";

const TEST_PURGE_CONFIG: CdnPurgeConfig = {
  zoneId: "test-zone-123",
  apiToken: "test-secret-purge-token",
  publicBaseUrl: "https://cdn-dev.polaris.andypr.dev",
};

describe("Cloudflare CDN cache purge client", () => {
  describe("purgePhotoCdnCache", () => {
    it("purges by scheme-less URL prefix via Cloudflare Zone Purge API", async () => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json(
          {
            success: true,
            errors: [],
            messages: [],
            result: { id: "purge-op-999" },
          },
          { status: 200 },
        ),
      );

      const result = await purgePhotoCdnCache("photo-m42", TEST_PURGE_CONFIG, {
        fetchImpl: fetchMock,
      });

      expect(result).toEqual({
        purged: true,
        prefixes: ["cdn-dev.polaris.andypr.dev/public/photos/photo-m42/"],
        cloudflareResultId: "purge-op-999",
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("https://api.cloudflare.com/client/v4/zones/test-zone-123/purge_cache");
      expect(init?.method).toBe("POST");
      expect(init?.headers).toMatchObject({
        Authorization: "Bearer test-secret-purge-token",
        "Content-Type": "application/json",
      });
      expect(JSON.parse(String(init?.body))).toEqual({
        prefixes: ["cdn-dev.polaris.andypr.dev/public/photos/photo-m42/"],
      });
    });

    it("rejects invalid photo IDs with VALIDATION_ERROR without making network calls", async () => {
      const fetchMock = vi.fn<typeof fetch>();

      await expect(
        purgePhotoCdnCache("../evil", TEST_PURGE_CONFIG, { fetchImpl: fetchMock }),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        status: 400,
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("throws EXTERNAL_SERVICE_ERROR on HTTP failure, success=false, invalid JSON, or network error without leaking apiToken", async () => {
      const failureResponses = [
        new Response("Forbidden", { status: 403 }),
        Response.json({ success: false, errors: [{ message: "Auth error" }] }, { status: 200 }),
        new Response("not-json", { status: 200, headers: { "Content-Type": "application/json" } }),
      ];

      for (const response of failureResponses) {
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
        try {
          await purgePhotoCdnCache("photo-1", TEST_PURGE_CONFIG, { fetchImpl: fetchMock });
          expect.unreachable("Expected purgePhotoCdnCache to throw");
        } catch (error) {
          expect(error).toBeInstanceOf(AppError);
          expect((error as AppError).code).toBe("EXTERNAL_SERVICE_ERROR");
          expect((error as AppError).status).toBe(502);
          expect((error as AppError).message).not.toContain(TEST_PURGE_CONFIG.apiToken);
        }
      }

      const rejectedFetch = vi
        .fn<typeof fetch>()
        .mockRejectedValue(new Error(`Request failed with ${TEST_PURGE_CONFIG.apiToken}`));
      try {
        await purgePhotoCdnCache("photo-1", TEST_PURGE_CONFIG, { fetchImpl: rejectedFetch });
        expect.unreachable("Expected purgePhotoCdnCache to throw on network rejection");
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).code).toBe("EXTERNAL_SERVICE_ERROR");
        expect((error as AppError).message).not.toContain(TEST_PURGE_CONFIG.apiToken);
      }
    });
  });

  describe("purgeCdnUrls", () => {
    it("batches file purges in groups of 30 URLs", async () => {
      const urls = Array.from(
        { length: 35 },
        (_, index) => `https://cdn-dev.polaris.andypr.dev/public/photos/p-${index}/web.webp`,
      );

      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json({ success: true, result: { id: "batch-1" } }, { status: 200 }),
        )
        .mockResolvedValueOnce(
          Response.json({ success: true, result: { id: "batch-2" } }, { status: 200 }),
        );

      const result = await purgeCdnUrls(urls, TEST_PURGE_CONFIG, { fetchImpl: fetchMock });

      expect(result).toEqual({
        purged: true,
        files: urls,
        batches: 2,
        cloudflareResultIds: ["batch-1", "batch-2"],
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const firstBody = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)) as {
        files: string[];
      };
      const secondBody = JSON.parse(String(fetchMock.mock.calls[1]![1]?.body)) as {
        files: string[];
      };
      expect(firstBody.files).toHaveLength(30);
      expect(secondBody.files).toHaveLength(5);
    });

    it("performs zero HTTP requests when given an empty URL list", async () => {
      const fetchMock = vi.fn<typeof fetch>();
      const result = await purgeCdnUrls([], TEST_PURGE_CONFIG, { fetchImpl: fetchMock });

      expect(result).toEqual({
        purged: false,
        files: [],
        batches: 0,
        cloudflareResultIds: [],
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects mismatched hosts, r2.dev URLs, and URLs outside public/photos/", async () => {
      const fetchMock = vi.fn<typeof fetch>();
      const badUrls = [
        "https://cdn.polaris.andypr.dev/public/photos/photo-1/web.webp",
        "https://pub-123.r2.dev/public/photos/photo-1/web.webp",
        "http://cdn-dev.polaris.andypr.dev/public/photos/photo-1/web.webp",
        "https://cdn-dev.polaris.andypr.dev/private/staging/photo-1/web.webp",
        "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/solve.jpg",
      ];

      for (const badUrl of badUrls) {
        await expect(
          purgeCdnUrls([badUrl], TEST_PURGE_CONFIG, { fetchImpl: fetchMock }),
        ).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          status: 400,
        });
      }

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("preserves query strings when building URL purge payloads", async () => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          Response.json({ success: true, result: { id: "query-purge-1" } }, { status: 200 }),
        );

      const urlWithQuery = "https://cdn-dev.polaris.andypr.dev/public/photos/photo-1/web.webp?v=2";
      const result = await purgeCdnUrls([urlWithQuery], TEST_PURGE_CONFIG, {
        fetchImpl: fetchMock,
      });

      expect(result.files).toEqual([urlWithQuery]);
      expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({
        files: [urlWithQuery],
      });
    });
  });
});

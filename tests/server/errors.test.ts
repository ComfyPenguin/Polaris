import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AppError,
  configurationError,
  conflictError,
  externalServiceError,
  forbiddenError,
  fromZodError,
  notFoundError,
  storageError,
  toErrorResponse,
  unauthorizedError,
  validationError,
} from "@/server/errors";

describe("server domain errors", () => {
  it("constructs AppError instances with expected codes, HTTP statuses, and expose flags", () => {
    const valErr = validationError("Invalid upload payload", { field: "mimeType" });
    expect(valErr).toBeInstanceOf(AppError);
    expect(valErr.code).toBe("VALIDATION_ERROR");
    expect(valErr.status).toBe(400);
    expect(valErr.expose).toBe(true);
    expect(valErr.details).toEqual({ field: "mimeType" });

    expect(unauthorizedError().status).toBe(401);
    expect(forbiddenError().status).toBe(403);
    expect(notFoundError("Missing photo").status).toBe(404);
    expect(conflictError("Already published").status).toBe(409);

    const cfgErr = configurationError("Missing R2_SECRET_ACCESS_KEY");
    expect(cfgErr.code).toBe("CONFIGURATION_ERROR");
    expect(cfgErr.status).toBe(500);
    expect(cfgErr.expose).toBe(false);

    const stErr = storageError("R2 put failed for secret-bucket");
    expect(stErr.code).toBe("STORAGE_ERROR");
    expect(stErr.status).toBe(500);
    expect(stErr.expose).toBe(false);

    const extErr = externalServiceError("Cloudflare purge failed with token xyz");
    expect(extErr.code).toBe("EXTERNAL_SERVICE_ERROR");
    expect(extErr.status).toBe(502);
    expect(extErr.expose).toBe(false);
  });

  it("maps ZodError into a validation AppError with structured issue details", () => {
    const schema = z.object({
      photoId: z.string().min(3),
      sizeBytes: z.number().int().positive(),
    });
    const parsed = schema.safeParse({ photoId: "a", sizeBytes: -5 });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const appErr = fromZodError(parsed.error);
    expect(appErr.code).toBe("VALIDATION_ERROR");
    expect(appErr.status).toBe(400);
    expect(appErr.expose).toBe(true);
    expect(appErr.details).toMatchObject({
      issues: expect.arrayContaining([
        expect.objectContaining({ path: "photoId" }),
        expect.objectContaining({ path: "sizeBytes" }),
      ]),
    });
  });

  it("serializes exposed errors and masks internal messages for non-exposed or unknown errors", async () => {
    const publicResp = toErrorResponse(validationError("MIME not allowed", { field: "mimeType" }));
    expect(publicResp.status).toBe(400);
    await expect(publicResp.json()).resolves.toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "MIME not allowed",
        details: { field: "mimeType" },
      },
    });

    const hiddenCfgResp = toErrorResponse(
      configurationError("Missing internal secret XYZ", { secretName: "R2_SECRET_ACCESS_KEY" }),
    );
    expect(hiddenCfgResp.status).toBe(500);
    const hiddenCfgJson = (await hiddenCfgResp.json()) as {
      error: { code: string; message: string; details?: unknown };
    };
    expect(hiddenCfgJson.error.code).toBe("CONFIGURATION_ERROR");
    expect(hiddenCfgJson.error.message).not.toContain("XYZ");
    expect(hiddenCfgJson.error.details).toBeUndefined();

    const hiddenExtResp = toErrorResponse(
      externalServiceError("Upstream rejected Bearer super-secret"),
    );
    expect(hiddenExtResp.status).toBe(502);
    const hiddenExtJson = (await hiddenExtResp.json()) as {
      error: { code: string; message: string };
    };
    expect(hiddenExtJson.error.code).toBe("EXTERNAL_SERVICE_ERROR");
    expect(hiddenExtJson.error.message).not.toContain("super-secret");

    const unknownResp = toErrorResponse(new Error("SQLite database locked at /tmp/secret.db"));
    expect(unknownResp.status).toBe(500);
    await expect(unknownResp.json()).resolves.toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "Internal server error",
      },
    });
  });
});

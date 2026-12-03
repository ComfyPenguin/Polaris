import "server-only";
import type { z } from "zod";

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "CONFIGURATION_ERROR"
  | "STORAGE_ERROR"
  | "EXTERNAL_SERVICE_ERROR"
  | "INTERNAL_ERROR";

export interface AppErrorOptions {
  code: AppErrorCode;
  status: number;
  expose?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

const DEFAULT_PUBLIC_MESSAGES: Readonly<Record<AppErrorCode, string>> = {
  VALIDATION_ERROR: "Invalid request parameters",
  UNAUTHORIZED: "Authentication required",
  FORBIDDEN: "Access denied",
  NOT_FOUND: "Resource not found",
  CONFLICT: "Resource state conflict",
  CONFIGURATION_ERROR: "Server configuration error",
  STORAGE_ERROR: "Storage operation failed",
  EXTERNAL_SERVICE_ERROR: "Upstream service error",
  INTERNAL_ERROR: "Internal server error",
};

/**
 * Structured domain error mapped cleanly to HTTP responses at API boundaries.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly expose: boolean;
  readonly details?: Record<string, unknown>;

  constructor(message: string, options: AppErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.code = options.code;
    this.status = options.status;
    this.expose = options.expose ?? options.status < 500;
    this.details = options.details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function validationError(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(message, {
    code: "VALIDATION_ERROR",
    status: 400,
    expose: true,
    details,
  });
}

export function unauthorizedError(message = DEFAULT_PUBLIC_MESSAGES.UNAUTHORIZED): AppError {
  return new AppError(message, {
    code: "UNAUTHORIZED",
    status: 401,
    expose: true,
  });
}

export function forbiddenError(message = DEFAULT_PUBLIC_MESSAGES.FORBIDDEN): AppError {
  return new AppError(message, {
    code: "FORBIDDEN",
    status: 403,
    expose: true,
  });
}

export function notFoundError(
  message = DEFAULT_PUBLIC_MESSAGES.NOT_FOUND,
  details?: Record<string, unknown>,
): AppError {
  return new AppError(message, {
    code: "NOT_FOUND",
    status: 404,
    expose: true,
    details,
  });
}

export function conflictError(
  message = DEFAULT_PUBLIC_MESSAGES.CONFLICT,
  details?: Record<string, unknown>,
): AppError {
  return new AppError(message, {
    code: "CONFLICT",
    status: 409,
    expose: true,
    details,
  });
}

export function configurationError(message: string, details?: Record<string, unknown>): AppError {
  return new AppError(message, {
    code: "CONFIGURATION_ERROR",
    status: 500,
    expose: false,
    details,
  });
}

export function storageError(
  message: string,
  options?: { details?: Record<string, unknown>; cause?: unknown },
): AppError {
  return new AppError(message, {
    code: "STORAGE_ERROR",
    status: 500,
    expose: false,
    details: options?.details,
    cause: options?.cause,
  });
}

export function externalServiceError(
  message: string,
  options?: { details?: Record<string, unknown>; cause?: unknown },
): AppError {
  return new AppError(message, {
    code: "EXTERNAL_SERVICE_ERROR",
    status: 502,
    expose: false,
    details: options?.details,
    cause: options?.cause,
  });
}

export function fromZodError(
  zodError: z.ZodError,
  message = DEFAULT_PUBLIC_MESSAGES.VALIDATION_ERROR,
): AppError {
  return validationError(message, {
    issues: zodError.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
      code: issue.code,
    })),
  });
}

/**
 * Serializes any thrown error into a safe JSON HTTP response without leaking internal state.
 */
export function toErrorResponse(error: unknown): Response {
  if (isAppError(error)) {
    const payload = error.expose
      ? {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details ? { details: error.details } : {}),
          },
        }
      : {
          error: {
            code: error.code,
            message: DEFAULT_PUBLIC_MESSAGES[error.code],
          },
        };

    return Response.json(payload, { status: error.status });
  }

  return Response.json(
    {
      error: {
        code: "INTERNAL_ERROR" satisfies AppErrorCode,
        message: DEFAULT_PUBLIC_MESSAGES.INTERNAL_ERROR,
      },
    },
    { status: 500 },
  );
}

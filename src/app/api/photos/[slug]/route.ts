import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { slugSchema } from "@/lib/schemas/photos";
import { fetchPublishedPhotoDetail } from "@/server/data/photos";
import { getPublicCdnBaseUrl } from "@/server/env";
import { fromZodError, notFoundError, toErrorResponse } from "@/server/errors";

const PUBLIC_PHOTO_DETAIL_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";

/**
 * Loads a single strictly `published` capture with full HUD telemetry, equipment, and detected objects.
 */
export async function GET(_request: NextRequest, context: RouteContext<"/api/photos/[slug]">) {
  try {
    const { slug } = await context.params;
    const parsedSlug = slugSchema.safeParse(slug);
    if (!parsedSlug.success) {
      throw fromZodError(parsedSlug.error, "Invalid photo slug");
    }

    const [db, cdnBaseUrl] = await Promise.all([getDb(), getPublicCdnBaseUrl()]);
    const photo = await fetchPublishedPhotoDetail(db, cdnBaseUrl, parsedSlug.data);
    if (!photo) {
      throw notFoundError("Photo not found");
    }

    return NextResponse.json(
      { photo },
      {
        headers: {
          "Cache-Control": PUBLIC_PHOTO_DETAIL_CACHE_CONTROL,
        },
      },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { parsePublishedPhotosSearchParams } from "@/lib/schemas/photos";
import { fetchPublishedPhotoFacets, fetchPublishedPhotosPage } from "@/server/data/photos";
import { getPublicCdnBaseUrl } from "@/server/env";
import { fromZodError, toErrorResponse } from "@/server/errors";

const PUBLIC_PHOTOS_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";

/**
 * Lists strictly `published` astrophotography captures with filters, cursor pagination, and facets.
 */
export async function GET(request: NextRequest) {
  try {
    const parsedQuery = parsePublishedPhotosSearchParams(request.nextUrl.searchParams);
    if (!parsedQuery.success) {
      throw fromZodError(parsedQuery.error, "Invalid gallery query parameters");
    }

    const [db, cdnBaseUrl] = await Promise.all([getDb(), getPublicCdnBaseUrl()]);
    const [page, facets] = await Promise.all([
      fetchPublishedPhotosPage(db, cdnBaseUrl, parsedQuery.data),
      fetchPublishedPhotoFacets(db),
    ]);

    return NextResponse.json(
      {
        items: page.items,
        nextCursor: page.nextCursor,
        facets,
      },
      {
        headers: {
          "Cache-Control": PUBLIC_PHOTOS_CACHE_CONTROL,
        },
      },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

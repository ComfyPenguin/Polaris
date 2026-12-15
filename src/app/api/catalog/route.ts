import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { parseCatalogSearchParams } from "@/lib/schemas/catalog";
import { fetchCatalogSearch } from "@/server/data/catalog";
import { fromZodError, toErrorResponse } from "@/server/errors";

const PUBLIC_CATALOG_CACHE_CONTROL = "public, s-maxage=3600, stale-while-revalidate=86400";

/**
 * Searches OpenNGC catalog entries for gallery autocomplete and catalog filtering.
 */
export async function GET(request: NextRequest) {
  try {
    const parsedQuery = parseCatalogSearchParams(request.nextUrl.searchParams);
    if (!parsedQuery.success) {
      throw fromZodError(parsedQuery.error, "Invalid catalog search parameters");
    }

    const db = await getDb();
    const items = await fetchCatalogSearch(db, parsedQuery.data);

    return NextResponse.json(
      { items },
      {
        headers: {
          "Cache-Control": PUBLIC_CATALOG_CACHE_CONTROL,
        },
      },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

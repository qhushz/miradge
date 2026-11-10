import { createFileRoute } from "@tanstack/react-router";
import { fetchWikimediaThumbnail, normalizeWikimediaThumbnailUrl } from "@/lib/miradge/image-proxy.server";

export const Route = createFileRoute("/api/image-proxy")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const rawUrl = new URL(request.url).searchParams.get("url") ?? "";
        const safeUrl = normalizeWikimediaThumbnailUrl(rawUrl);
        if (!safeUrl) return new Response("Invalid image source.", {
          status: 400, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
        });
        const image = await fetchWikimediaThumbnail(safeUrl);
        if (!image) return new Response("Image source is temporarily unavailable.", {
          status: 502, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
        });
        return new Response(image.body, {
          status: 200,
          headers: {
            "Content-Type": image.contentType,
            "Content-Length": String(image.body.byteLength),
            "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
          },
        });
      },
    },
  },
});

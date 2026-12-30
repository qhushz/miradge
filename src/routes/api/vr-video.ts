import { createFileRoute } from "@tanstack/react-router";
import { consumeQuota, quotaResponse } from "@/lib/miradge/quota.server";

// Finds YouTube videos for the VR player. Returns only video ids + titles (never raw HTML),
// and the VR page plays them through YouTube's own embed player.
export const Route = createFileRoute("/api/vr-video")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const quota = await consumeQuota(request, { failClosed: true });
        if (!quota.allowed) return quotaResponse(quota);
        const q = (new URL(request.url).searchParams.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 120);
        if (!q) return Response.json({ results: [] });
        try {
          const res = await fetch(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en`, {
            headers: { "User-Agent": "Mozilla/5.0 (compatible; MIRADGE-VR)", "Accept-Language": "en" },
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) return Response.json({ results: [], error: "Video search is unavailable right now." }, { status: 502 });
          const html = await res.text();
          const seen = new Set<string>();
          const results: { id: string; title: string }[] = [];
          const re = /"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,1500}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.){1,160})"/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(html)) && results.length < 8) {
            if (seen.has(m[1])) continue;
            seen.add(m[1]);
            let title = m[2];
            try { title = JSON.parse(`"${m[2]}"`); } catch { /* keep raw */ }
            results.push({ id: m[1], title: String(title).slice(0, 120) });
          }
          return Response.json({ results });
        } catch {
          return Response.json({ results: [], error: "Video search is unavailable right now." }, { status: 502 });
        }
      },
    },
  },
});

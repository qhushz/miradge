import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Navigation, Search, MapPin, LocateFixed, X } from "lucide-react";
import type * as LeafletNS from "leaflet";
import "leaflet/dist/leaflet.css";
import { BrandMark } from "@/components/miradge/BrandMark";

// Keyless stack: OpenStreetMap tiles + Nominatim (search) + OSRM (routing).
// Both services are free public endpoints with fair-use limits, so requests
// are only sent on explicit user action (never on every keystroke).

type Place = { name: string; address: string; lat: number; lng: number; id: string };
type RouteInfo = { km: number; minutes: number; steps: { text: string; meters: number }[] };
type Mode = "driving" | "walking" | "cycling";

export const Route = createFileRoute("/maps")({
  ssr: false,
  component: MapsWorkspace,
});

const MODE_PROFILE: Record<Mode, string> = { driving: "driving", walking: "foot", cycling: "bike" };

async function geocode(query: string, signal?: AbortSignal): Promise<Place[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&addressdetails=0&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  const rows = (await res.json()) as Array<{ place_id: number; display_name: string; name?: string; lat: string; lon: string }>;
  return rows.map((r) => {
    const [first, ...rest] = r.display_name.split(", ");
    return { id: String(r.place_id), name: r.name || first, address: rest.join(", "), lat: Number(r.lat), lng: Number(r.lon) };
  });
}

function describeStep(step: { maneuver?: { type?: string; modifier?: string }; name?: string; distance: number }) {
  const m = step.maneuver ?? {};
  const road = step.name ? ` on ${step.name}` : "";
  const dir = m.modifier ? m.modifier.replace("sharp ", "sharp ").replace("slight ", "slight ") : "";
  switch (m.type) {
    case "depart": return `Head${dir ? " " + dir : ""}${road}`;
    case "arrive": return "Arrive at destination";
    case "roundabout": case "rotary": return `Take the roundabout${road}`;
    case "turn": return `Turn ${dir}${road}`;
    case "merge": return `Merge${road}`;
    case "fork": return `Keep ${dir || "straight"}${road}`;
    default: return `Continue${road}`;
  }
}

async function fetchRoute(from: Place, to: Place, mode: Mode, signal?: AbortSignal) {
  const profile = MODE_PROFILE[mode];
  const url = `https://router.project-osrm.org/route/v1/${profile}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Routing failed (${res.status})`);
  const data = await res.json();
  const r = data?.routes?.[0];
  if (data?.code !== "Ok" || !r) throw new Error("No route found between these places.");
  const steps = (r.legs?.[0]?.steps ?? []).map((s: { maneuver?: { type?: string; modifier?: string }; name?: string; distance: number }) => ({
    text: describeStep(s),
    meters: s.distance,
  }));
  return {
    line: (r.geometry.coordinates as [number, number][]).map(([lng, lat]) => [lat, lng] as [number, number]),
    route: { km: r.distance / 1000, minutes: r.duration / 60, steps } satisfies RouteInfo,
  };
}

function fmtDuration(min: number) {
  if (min < 60) return `${Math.max(1, Math.round(min))} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${Math.round(min % 60)} min`;
}

function MapsWorkspace() {
  const mapEl = useRef<HTMLDivElement | null>(null);
  const L = useRef<typeof LeafletNS | null>(null);
  const map = useRef<LeafletNS.Map | null>(null);
  const markers = useRef<LeafletNS.LayerGroup | null>(null);
  const routeLayer = useRef<LeafletNS.Polyline | null>(null);

  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [selected, setSelected] = useState<Place | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [mode, setMode] = useState<Mode>("driving");
  const [fromText, setFromText] = useState("");
  const [toText, setToText] = useState("");
  const [route, setRoute] = useState<RouteInfo | null>(null);

  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      if (cancelled || !mapEl.current) return;
      const leaflet = (mod as unknown as { default?: typeof LeafletNS }).default ?? mod;
      L.current = leaflet as typeof LeafletNS;
      const m = leaflet.map(mapEl.current, { zoomControl: true }).setView([26.9124, 75.7873], 12);
      leaflet.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
      }).addTo(m);
      markers.current = leaflet.layerGroup().addTo(m);
      map.current = m;
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  function pin(place: Place) {
    const leaflet = L.current;
    const m = map.current;
    if (!leaflet || !m || !markers.current) return;
    markers.current.clearLayers();
    leaflet.circleMarker([place.lat, place.lng], { radius: 9, weight: 3, color: "#ffffff", fillColor: "#e11d48", fillOpacity: 1 })
      .bindTooltip(place.name, { direction: "top", offset: [0, -8] })
      .addTo(markers.current);
    m.setView([place.lat, place.lng], 16);
  }

  function choose(place: Place) {
    setSelected(place);
    pin(place);
  }

  async function search() {
    const q = query.trim();
    if (!q || busy) return;
    setBusy(true);
    setError("");
    try {
      const found = await geocode(q);
      if (!found.length) {
        setPlaces([]);
        setSelected(null);
        setError("No places found. Try a more specific search.");
        return;
      }
      setPlaces(found);
      choose(found[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function getRoute() {
    const a = fromText.trim();
    const b = toText.trim();
    if (!a || !b || busy || !map.current || !L.current) return;
    setBusy(true);
    setError("");
    setRoute(null);
    try {
      const [fromHits, toHits] = await Promise.all([geocode(a), geocode(b)]);
      if (!fromHits[0] || !toHits[0]) throw new Error("Couldn't find one of the two places.");
      const { line, route: r } = await fetchRoute(fromHits[0], toHits[0], mode);
      routeLayer.current?.remove();
      markers.current?.clearLayers();
      const leaflet = L.current;
      for (const p of [fromHits[0], toHits[0]]) {
        leaflet.circleMarker([p.lat, p.lng], { radius: 8, weight: 3, color: "#ffffff", fillColor: "#e11d48", fillOpacity: 1 })
          .bindTooltip(p.name).addTo(markers.current!);
      }
      routeLayer.current = leaflet.polyline(line, { color: "#e11d48", weight: 5, opacity: 0.85 }).addTo(map.current);
      map.current.fitBounds(routeLayer.current.getBounds(), { padding: [40, 40] });
      setRoute(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Routing failed.");
    } finally {
      setBusy(false);
    }
  }

  function clearRoute() {
    routeLayer.current?.remove();
    routeLayer.current = null;
    setRoute(null);
  }

  function locateMe() {
    if (!navigator.geolocation) return setError("Location isn't available in this browser.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p: Place = { id: "me", name: "My location", address: "", lat: pos.coords.latitude, lng: pos.coords.longitude };
        setFromText(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
        choose(p);
      },
      () => setError("Couldn't get your location. Allow location access and try again."),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/60";

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <Link to="/" className="flex items-center gap-2.5">
          <BrandMark size={26} tile />
          <span className="text-sm font-semibold">Maps</span>
        </Link>
        <Link to="/" className="text-xs text-muted-foreground hover:text-foreground">Back to chat</Link>
      </header>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[340px_1fr]">
        <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto border-b border-border p-4 lg:border-b-0 lg:border-r">
          <div className="flex gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void search(); }}
              placeholder="Search a place or address"
              aria-label="Search places"
              className={inputCls}
            />
            <button type="button" onClick={() => void search()} disabled={!query.trim() || busy || !ready} aria-label="Search" className="rounded-lg bg-primary px-3 text-primary-foreground disabled:opacity-40">
              <Search className="h-4 w-4" />
            </button>
            <button type="button" onClick={locateMe} aria-label="Use my location" title="Use my location" className="rounded-lg border border-border px-3 text-muted-foreground hover:text-foreground">
              <LocateFixed className="h-4 w-4" />
            </button>
          </div>

          {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">{error}</div>}

          {places.length > 0 && (
            <ul className="space-y-1">
              {places.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => choose(p)} className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${selected?.id === p.id ? "bg-primary/10" : "hover:bg-secondary/60"}`}>
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span className="min-w-0">
                      <span className="line-clamp-1 text-sm font-medium">{p.name}</span>
                      <span className="line-clamp-2 text-[11px] text-muted-foreground">{p.address}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-border pt-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-sm font-medium"><Navigation className="h-4 w-4 text-primary" /> Directions</span>
              {route && <button type="button" onClick={clearRoute} aria-label="Clear route" className="text-muted-foreground hover:text-foreground"><X className="h-4 w-4" /></button>}
            </div>
            <div className="space-y-2">
              <input value={fromText} onChange={(e) => setFromText(e.target.value)} placeholder="From" aria-label="From" className={inputCls} />
              <input value={toText} onChange={(e) => setToText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void getRoute(); }} placeholder="To" aria-label="To" className={inputCls} />
              <div className="flex items-center gap-1 rounded-lg bg-secondary/50 p-0.5 text-xs">
                {(["driving", "walking", "cycling"] as Mode[]).map((m) => (
                  <button key={m} type="button" onClick={() => setMode(m)} className={`flex-1 rounded-md py-1.5 capitalize ${mode === m ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}>{m}</button>
                ))}
              </div>
              <button type="button" onClick={() => void getRoute()} disabled={!fromText.trim() || !toText.trim() || busy || !ready} className="w-full rounded-lg bg-primary py-2 text-sm font-medium text-primary-foreground disabled:opacity-40">
                {busy ? "Working…" : "Get route"}
              </button>
            </div>

            {route && (
              <div className="mt-3">
                <div className="text-sm font-semibold">{fmtDuration(route.minutes)} <span className="font-normal text-muted-foreground">· {route.km.toFixed(1)} km</span></div>
                <ol className="mt-2 space-y-1.5 text-xs text-muted-foreground">
                  {route.steps.map((s, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>{s.text}</span>
                      <span className="shrink-0">{s.meters >= 1000 ? `${(s.meters / 1000).toFixed(1)} km` : `${Math.round(s.meters)} m`}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </aside>

        <section className="relative min-h-[360px]">
          <div ref={mapEl} className="absolute inset-0 z-0" />
          {!ready && <div className="absolute inset-0 z-10 flex items-center justify-center bg-background/70 text-sm text-muted-foreground">Loading map…</div>}
        </section>
      </div>
    </div>
  );
}

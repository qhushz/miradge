import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ExternalLink, LocateFixed, Map, Navigation, Search, Star } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/miradge/BrandMark";

type Place = { display_name: string; lat: string; lon: string; type?: string };

export const Route = createFileRoute("/maps")({
  ssr: false,
  component: MapsWorkspace,
});

function googleSearch(query: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function googleDirections(origin: string, destination: string) {
  const params = new URLSearchParams({ api: "1", origin, destination });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function osmEmbed(place: Place | null) {
  if (!place) return "";
  const lat = Number(place.lat);
  const lon = Number(place.lon);
  const delta = 0.035;
  const bbox = [lon - delta, lat - delta, lon + delta, lat + delta].join("%2C");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat}%2C${lon}`;
}

function MapsWorkspace() {
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [selected, setSelected] = useState<Place | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");

  async function searchPlaces() {
    const value = query.trim();
    if (!value || searching) return;
    setSearching(true);
    setError("");
    try {
      const params = new URLSearchParams({ q: value, format: "jsonv2", limit: "8", addressdetails: "1" });
      const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error("search failed");
      const data = (await res.json()) as Place[];
      setPlaces(data);
      setSelected(data[0] ?? null);
      if (!data.length) setError("No places found. Try a more specific search.");
    } catch {
      setError("Maps search is temporarily unavailable. Try again.");
    } finally {
      setSearching(false);
    }
  }

  const selectedMap = osmEmbed(selected);
  const directionsUrl = origin.trim() && destination.trim()
    ? googleDirections(origin.trim(), destination.trim())
    : "";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <Link to="/" className="flex items-center gap-3">
          <BrandMark size={34} tile />
          <div>
            <div className="text-sm font-bold tracking-[0.22em]">MIRADGE MAPS</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Search · places · routes</div>
          </div>
        </Link>
        <Link to="/" className="text-xs text-muted-foreground hover:text-foreground">Back to Chat</Link>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6">
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="grid min-h-[680px] lg:grid-cols-[390px_1fr]">
            <aside className="border-b border-border p-4 lg:border-b-0 lg:border-r">
              <div className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Search places</div>
              <div className="mt-3 flex gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void searchPlaces(); }}
                  placeholder="cafes in Jaipur"
                  className="min-w-0 flex-1 rounded-xl border border-border bg-background/60 px-4 py-3 text-sm outline-none focus:border-primary/60"
                />
                <button
                  type="button"
                  onClick={() => void searchPlaces()}
                  disabled={!query.trim() || searching}
                  className="rounded-xl bg-primary px-4 text-primary-foreground disabled:opacity-40"
                  aria-label="Search places"
                >
                  <Search className="h-4 w-4" />
                </button>
              </div>

              {error && <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{error}</div>}

              <div className="mt-4 space-y-2">
                {places.map((place, index) => (
                  <button
                    key={`${place.lat}-${place.lon}-${index}`}
                    type="button"
                    onClick={() => setSelected(place)}
                    className={`w-full rounded-xl border p-3 text-left transition ${selected === place ? "border-primary/60 bg-primary/5" : "border-border hover:bg-secondary/50"}`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <Map className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="line-clamp-2 text-sm font-medium">{place.display_name.split(",").slice(0, 2).join(",")}</div>
                        <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{place.display_name}</div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              <div className="mt-6 border-t border-border pt-5">
                <div className="flex items-center gap-2 text-sm font-semibold"><Navigation className="h-4 w-4 text-primary" /> Directions</div>
                <div className="mt-3 space-y-2">
                  <input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="From" className="w-full rounded-xl border border-border bg-background/60 px-3 py-2.5 text-sm outline-none focus:border-primary/60" />
                  <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="To" className="w-full rounded-xl border border-border bg-background/60 px-3 py-2.5 text-sm outline-none focus:border-primary/60" />
                </div>
                <a
                  href={directionsUrl || "#"}
                  target="_blank"
                  rel="noreferrer"
                  className={`mt-2 flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-2.5 text-xs font-semibold ${directionsUrl ? "" : "pointer-events-none opacity-40"}`}
                >
                  Open route in Google Maps <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </aside>

            <section className="relative min-h-[680px] bg-secondary/20">
              {selectedMap ? (
                <>
                  <iframe
                    title={`Map for ${selected?.display_name ?? "selected place"}`}
                    src={selectedMap}
                    className="absolute inset-0 h-full w-full border-0"
                    loading="lazy"
                  />
                  <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/90 p-3 shadow-xl backdrop-blur">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold"><Star className="h-3.5 w-3.5 text-primary" /> Selected place</div>
                      <div className="mt-1 truncate text-sm">{selected?.display_name}</div>
                    </div>
                    <a href={googleSearch(selected?.display_name ?? "")} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg bg-primary px-3 py-2 text-[11px] font-semibold text-primary-foreground">
                      Google Maps
                    </a>
                  </div>
                </>
              ) : (
                <div className="flex h-full min-h-[680px] items-center justify-center p-8 text-center">
                  <div>
                    <LocateFixed className="mx-auto h-12 w-12 text-primary/60" />
                    <div className="mt-4 text-lg font-semibold">Search anywhere</div>
                    <p className="mx-auto mt-2 max-w-sm text-xs leading-5 text-muted-foreground">
                      Search results now render inside MIRADGE. Select a place to see its live map here.
                    </p>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

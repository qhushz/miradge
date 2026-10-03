import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, LocateFixed, Map, Navigation, Search, Star } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/miradge/BrandMark";

type GoogleLocation = { lat(): number; lng(): number };
type GoogleMap = {
  panTo(position: { lat: number; lng: number }): void;
  setZoom(zoom: number): void;
};
type GoogleMarker = { setMap(map: GoogleMap | null): void };
type GooglePlace = {
  id?: string;
  displayName?: string;
  formattedAddress?: string;
  location?: GoogleLocation;
};
type GooglePlacesLibrary = {
  Place: {
    searchByText(request: {
      textQuery: string;
      fields: string[];
      maxResultCount?: number;
    }): Promise<{ places?: GooglePlace[] }>;
  };
};
type GoogleMapsApi = {
  maps: {
    Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMap;
    Marker: new (options: { map: GoogleMap; position: { lat: number; lng: number }; title?: string }) => GoogleMarker;
    importLibrary(library: "places"): Promise<GooglePlacesLibrary>;
  };
};

declare global {
  interface Window {
    google?: GoogleMapsApi;
  }
}

type Place = {
  name: string;
  address: string;
  lat: number;
  lng: number;
  placeId?: string;
};

let googleMapsLoader: Promise<typeof google> | null = null;

function loadGoogleMaps(): Promise<GoogleMapsApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("Maps only runs in a browser."));
  if (window.google?.maps) return Promise.resolve(window.google);
  if (googleMapsLoader) return googleMapsLoader;

  const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!key) {
    return Promise.reject(new Error("Google Maps API key is not configured."));
  }

  googleMapsLoader = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-miradge-google-maps]");
    if (existing) {
      existing.addEventListener("load", () => window.google?.maps ? resolve(window.google) : reject(new Error("Google Maps failed to initialize.")));
      existing.addEventListener("error", () => reject(new Error("Google Maps failed to load.")));
      return;
    }

    const script = document.createElement("script");
    script.dataset.miradgeGoogleMaps = "true";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = () => window.google?.maps ? resolve(window.google) : reject(new Error("Google Maps failed to initialize."));
    script.onerror = () => reject(new Error("Google Maps failed to load."));
    document.head.appendChild(script);
  });

  return googleMapsLoader;
}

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

function MapsWorkspace() {
  const mapElement = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMap | null>(null);
  const markerRef = useRef<GoogleMarker | null>(null);
  const placesSearchRef = useRef<GooglePlacesLibrary["Place"] | null>(null);
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [selected, setSelected] = useState<Place | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingMap, setLoadingMap] = useState(true);
  const [error, setError] = useState("");

  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");

  useEffect(() => {
    let cancelled = false;
    void loadGoogleMaps()
      .then(async (g) => {
        if (cancelled || !mapElement.current) return;
        const map = new g.maps.Map(mapElement.current, {
          center: { lat: 26.9124, lng: 75.7873 },
          zoom: 12,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
          clickableIcons: true,
        });
        mapRef.current = map;
        const placesLibrary = await g.maps.importLibrary("places");
        if (cancelled) return;
        placesSearchRef.current = placesLibrary.Place;
        setLoadingMap(false);
      })
      .catch((err) => {
        if (!cancelled) {
          setError((err as Error).message || "Google Maps is unavailable.");
          setLoadingMap(false);
        }
      });

    return () => {
      cancelled = true;
      if (markerRef.current) {
        markerRef.current.setMap(null);
      }
      markerRef.current = null;
    };
  }, []);

  function selectPlace(place: Place) {
    setSelected(place);
    const map = mapRef.current;
    if (!map) return;
    const position = { lat: place.lat, lng: place.lng };
    map.panTo(position);
    map.setZoom(16);

    if (markerRef.current) {
      markerRef.current.setMap(null);
    }

    const g = window.google;
    if (!g) return;
    markerRef.current = new g.maps.Marker({
      map,
      position,
      title: place.name,
    });
  }

  async function searchPlaces() {
    const value = query.trim();
    const search = placesSearchRef.current;
    if (!value || !search || searching) return;

    setSearching(true);
    setError("");

    try {
      const response = await search.searchByText({
        textQuery: value,
        fields: ["displayName", "formattedAddress", "location", "id"],
        maxResultCount: 8,
        language: "en",
        region: "in",
      });

      const next: Place[] = (response.places ?? []).flatMap((result) => {
        const location = result.location;
        if (!location) return [];
        return [{
          name: result.displayName ?? "Unnamed place",
          address: result.formattedAddress ?? "",
          lat: location.lat(),
          lng: location.lng(),
          placeId: result.id,
        }];
      });

      if (!next.length) {
        setPlaces([]);
        setSelected(null);
        setError("No places found. Try a more specific search.");
        return;
      }

      setPlaces(next);
      selectPlace(next[0]);
    } catch (err) {
      console.error("MIRADGE MAPS place search failed:", err);
      setPlaces([]);
      setSelected(null);
      const message = err instanceof Error ? err.message : String(err ?? "Unknown Google Places error");
      setError(
        message.includes("REQUEST_DENIED") || message.includes("PERMISSION_DENIED")
          ? "Google rejected this API key for Places. Enable Places API (New), keep Maps JavaScript API enabled, and make sure the key allows both APIs."
          : "Google Places search failed: " + message,
      );
    } finally {
      setSearching(false);
    }
  }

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
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Google Maps · places · routes</div>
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
                  onKeyDown={(e) => { if (e.key === "Enter") searchPlaces(); }}
                  placeholder="cafes in Jaipur"
                  className="min-w-0 flex-1 rounded-xl border border-border bg-background/60 px-4 py-3 text-sm outline-none focus:border-primary/60"
                />
                <button
                  type="button"
                  onClick={searchPlaces}
                  disabled={!query.trim() || searching || loadingMap}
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
                    key={`${place.placeId ?? place.lat}-${place.lng}-${index}`}
                    type="button"
                    onClick={() => selectPlace(place)}
                    className={`w-full rounded-xl border p-3 text-left transition ${selected === place ? "border-primary/60 bg-primary/5" : "border-border hover:bg-secondary/50"}`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                        <Map className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="line-clamp-2 text-sm font-medium">{place.name}</div>
                        <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{place.address}</div>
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
              <div ref={mapElement} className="absolute inset-0 h-full w-full" />
              {loadingMap && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/70 backdrop-blur-sm">
                  <div className="text-center">
                    <LocateFixed className="mx-auto h-10 w-10 text-primary/60" />
                    <div className="mt-3 text-sm font-semibold">Loading Google Maps…</div>
                  </div>
                </div>
              )}

              {!loadingMap && selected && (
                <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background/90 p-3 shadow-xl backdrop-blur">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold"><Star className="h-3.5 w-3.5 text-primary" /> Selected place</div>
                    <div className="mt-1 truncate text-sm">{selected.name}</div>
                    <div className="truncate text-[11px] text-muted-foreground">{selected.address}</div>
                  </div>
                  <a href={googleSearch(selected.name)} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg bg-primary px-3 py-2 text-[11px] font-semibold text-primary-foreground">
                    Open Google Maps
                  </a>
                </div>
              )}
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

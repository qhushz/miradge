import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ArrowRight, ExternalLink, Map, Navigation, Search } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { BrandMark } from "@/components/miradge/BrandMark";

export const Route = createFileRoute("/maps")({
  ssr: false,
  component: MapsWorkspace,
});

function mapsSearch(query: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function mapsDirections(origin: string, destination: string) {
  const params = new URLSearchParams({
    api: "1",
    origin,
    destination,
  });
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function MapsWorkspace() {
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const searchUrl = useMemo(() => query.trim() ? mapsSearch(query.trim()) : "", [query]);
  const directionsUrl = useMemo(
    () => origin.trim() && destination.trim() ? mapsDirections(origin.trim(), destination.trim()) : "",
    [origin, destination],
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-5 py-4">
        <Link to="/" className="flex items-center gap-3">
          <BrandMark size={34} tile />
          <div>
            <div className="text-sm font-bold tracking-[0.22em]">MIRADGE MAPS</div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Places · routes · navigation</div>
          </div>
        </Link>
        <Link to="/" className="text-xs text-muted-foreground hover:text-foreground">Back to Chat</Link>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">
        <div className="grid gap-5 lg:grid-cols-[1.05fr_.95fr]">
          <section className="overflow-hidden rounded-2xl border border-border bg-card">
            <div className="flex min-h-[420px] items-center justify-center bg-[radial-gradient(circle_at_30%_30%,color-mix(in_srgb,var(--primary)_10%,transparent),transparent_40%),linear-gradient(135deg,color-mix(in_srgb,var(--secondary)_70%,transparent),transparent)] p-8">
              <div className="text-center">
                <Map className="mx-auto h-12 w-12 text-primary/70" />
                <div className="mt-4 text-lg font-semibold">MIRADGE Maps workspace</div>
                <p className="mx-auto mt-2 max-w-md text-xs leading-5 text-muted-foreground">
                  Search places, build directions, and hand navigation to Google Maps. The native map surface can be upgraded later with Places and Routes APIs.
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-4">
            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center gap-2 text-sm font-semibold"><Search className="h-4 w-4 text-primary" /> Find a place</div>
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="cafes in Jaipur" className="mt-4 w-full rounded-xl border border-border bg-background/60 px-4 py-3 text-sm outline-none focus:border-primary/60" />
              <a href={searchUrl || "#"} target="_blank" rel="noreferrer" className={`mt-3 flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground ${searchUrl ? "" : "pointer-events-none opacity-40"}`}>
                Search Maps <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>

            <div className="rounded-2xl border border-border bg-card p-5">
              <div className="flex items-center gap-2 text-sm font-semibold"><Navigation className="h-4 w-4 text-primary" /> Directions</div>
              <div className="mt-4 space-y-2">
                <input value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="From" className="w-full rounded-xl border border-border bg-background/60 px-4 py-3 text-sm outline-none focus:border-primary/60" />
                <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="To" className="w-full rounded-xl border border-border bg-background/60 px-4 py-3 text-sm outline-none focus:border-primary/60" />
              </div>
              <a href={directionsUrl || "#"} target="_blank" rel="noreferrer" className={`mt-3 flex items-center justify-center gap-2 rounded-xl border border-border px-4 py-2.5 text-xs font-semibold text-foreground ${directionsUrl ? "" : "pointer-events-none opacity-40"}`}>
                Build route <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";

// Turnstile site keys are public by design. The matching secret stays in
// Supabase Auth settings and must never be placed in frontend code.
const SITE_KEY = "0x4AAAAAAF5-VsphtNxEWGgn";
const SCRIPT_ID = "miradge-cloudflare-turnstile";
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_TIMEOUT_MS = 12_000;

type TurnstileOptions = {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  theme?: "auto" | "light" | "dark";
};

declare global {
  interface Window {
    turnstile?: {
      ready: (callback: () => void) => void;
      render: (container: HTMLElement, options: TurnstileOptions) => string;
      remove: (widgetId: string) => void;
    };
  }
}

type Props = { onTokenChange: (token: string) => void };

export function TurnstileWidget({ onTokenChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tokenChangeRef = useRef(onTokenChange);
  const widgetIdRef = useRef<string | null>(null);
  const [status, setStatus] = useState("Loading Cloudflare verification…");

  useEffect(() => {
    tokenChangeRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;

    // Never leave signup showing an endless spinner if the external script is
    // blocked, stalled, or loads without exposing the Turnstile API.
    const loadTimeout = window.setTimeout(() => {
      if (cancelled || widgetIdRef.current) return;
      setStatus("Cloudflare verification is taking too long to load. Check your connection or browser extensions/content blockers, then reload.");
      tokenChangeRef.current("");
    }, LOAD_TIMEOUT_MS);

    const onScriptError = () => {
      if (cancelled) return;
      window.clearTimeout(loadTimeout);
      setStatus("Cloudflare verification could not load. Check your connection or browser content blockers, then reload.");
      tokenChangeRef.current("");
    };

    const renderWidget = () => {
      const turnstile = window.turnstile;
      if (cancelled || !turnstile || widgetIdRef.current) return;
      turnstile.ready(() => {
        if (cancelled || widgetIdRef.current || !container.isConnected) return;
        try {
          widgetIdRef.current = turnstile.render(container, {
            sitekey: SITE_KEY,
            theme: "dark",
            callback: (token) => {
              setStatus("");
              tokenChangeRef.current(token);
            },
            "expired-callback": () => {
              setStatus("Verification expired. Please complete it again.");
              tokenChangeRef.current("");
            },
            "error-callback": () => {
              setStatus("Cloudflare could not verify this browser. Check the widget's allowed domains and site key in Cloudflare.");
              tokenChangeRef.current("");
            },
          });
          window.clearTimeout(loadTimeout);
          setStatus("");
        } catch {
          window.clearTimeout(loadTimeout);
          setStatus("Cloudflare verification failed to initialize. Check the site key and allowed domains in Cloudflare.");
          tokenChangeRef.current("");
        }
      });
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const shouldAppend = !script;
      if (!script) {
        script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src = SCRIPT_URL;
        // Turnstile rejects turnstile.ready() when its API script is loaded
        // with async/defer. Keep execution ordered and remove both attributes.
        script.async = false;
        script.defer = false;
        script.removeAttribute("async");
        script.removeAttribute("defer");
      }
      script.addEventListener("load", renderWidget);
      script.addEventListener("error", onScriptError);
      if (shouldAppend) document.head.appendChild(script);
      if (window.turnstile) renderWidget();
    }

    return () => {
      cancelled = true;
      window.clearTimeout(loadTimeout);
      script?.removeEventListener("load", renderWidget);
      script?.removeEventListener("error", onScriptError);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  return (
    <div className="flex min-h-[90px] flex-col items-center justify-center gap-2 py-2" aria-label="Cloudflare security verification">
      <div ref={containerRef} className="min-h-[65px]" />
      {status && <p className="max-w-full text-center text-[11px] text-muted-foreground" role="status">{status}</p>}
    </div>
  );
}

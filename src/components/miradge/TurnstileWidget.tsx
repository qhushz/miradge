import { useEffect, useRef, useState } from "react";

// Turnstile site keys are public by design. The matching secret stays in
// Supabase Auth settings and must never be placed in frontend code.
const SITE_KEY = "0x4AAAAAAF5-VsphtNxEWGgn";
const SCRIPT_ID = "miradge-cloudflare-turnstile";
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_TIMEOUT_MS = 15_000;

type TurnstileOptions = {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: (errorCode?: string | number) => boolean;
  "timeout-callback"?: () => void;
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

function describeTurnstileError(errorCode: string | number | undefined): string {
  const code = String(errorCode ?? "unknown");
  const numericCode = Number(code);
  if (numericCode === 110100 || numericCode === 110110 || numericCode === 400020) {
    return `Cloudflare rejected the configured site key (code ${code}). Check that the frontend site key matches the Turnstile widget.`;
  }
  if (numericCode === 110200) {
    return `Cloudflare rejected this hostname (code ${code}). Check the widget's hostname allowlist for miradge.in and www.miradge.in.`;
  }
  if (numericCode === 400070) {
    return `The Cloudflare Turnstile widget is disabled (code ${code}). Enable it in Cloudflare.`;
  }
  if (numericCode === 200500) {
    return `The Cloudflare challenge frame could not load (code ${code}). A network, browser, or content filter may be blocking challenges.cloudflare.com.`;
  }
  if (numericCode === 110600 || numericCode === 110620) {
    return `Cloudflare verification timed out (code ${code}). Refresh the challenge and try again.`;
  }
  if (code.startsWith("300") || code.startsWith("600")) {
    return `Cloudflare could not complete its browser challenge (code ${code}). Try without a VPN or proxy, or switch networks.`;
  }
  return `Cloudflare verification failed (code ${code}). This diagnostic code will help identify the exact cause.`;
}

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
    let loadTimeout = 0;

    const clearLoadTimeout = () => {
      if (loadTimeout) window.clearTimeout(loadTimeout);
      loadTimeout = 0;
    };

    // Bound only the API-script load. The interactive challenge has its own
    // timeout callback and must not be mistaken for a script-load failure.
    loadTimeout = window.setTimeout(() => {
      if (cancelled || widgetIdRef.current) return;
      setStatus("Cloudflare's verification script did not initialize within 15 seconds. Check whether challenges.cloudflare.com is blocked on this network.");
      tokenChangeRef.current("");
    }, LOAD_TIMEOUT_MS);

    const onScriptError = () => {
      if (cancelled) return;
      clearLoadTimeout();
      setStatus("Cloudflare's verification script could not load. Your network or browser may be blocking challenges.cloudflare.com.");
      tokenChangeRef.current("");
    };

    const renderWidget = () => {
      const turnstile = window.turnstile;
      if (cancelled || !turnstile || widgetIdRef.current) return;
      try {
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
                setStatus("Verification expired. Please complete the security check again.");
                tokenChangeRef.current("");
              },
              "timeout-callback": () => {
                setStatus("Cloudflare's security challenge timed out. Please try the verification again.");
                tokenChangeRef.current("");
              },
              "error-callback": (errorCode) => {
                setStatus(describeTurnstileError(errorCode));
                tokenChangeRef.current("");
                // We have displayed the exact diagnostic; suppress duplicate
                // generic console errors while Turnstile performs its retry.
                return true;
              },
            });
            clearLoadTimeout();
            setStatus("");
          } catch (error) {
            clearLoadTimeout();
            const detail = error instanceof Error ? error.message : String(error);
            setStatus(`Cloudflare verification could not initialize: ${detail.slice(0, 180)}`);
            tokenChangeRef.current("");
          }
        });
      } catch (error) {
        clearLoadTimeout();
        const detail = error instanceof Error ? error.message : String(error);
        setStatus(`Cloudflare API initialization failed: ${detail.slice(0, 180)}`);
        tokenChangeRef.current("");
      }
    };

    if (window.turnstile) {
      renderWidget();
    } else {
      const shouldAppend = !script;
      if (!script) {
        script = document.createElement("script");
        script.id = SCRIPT_ID;
        script.src = SCRIPT_URL;
        // The explicit-render API's ready() call must not be paired with
        // async/defer attributes in this dynamic loader.
        script.async = false;
        script.defer = false;
        script.removeAttribute("async");
        script.removeAttribute("defer");
      }
      script.addEventListener("load", renderWidget);
      script.addEventListener("error", onScriptError);
      if (shouldAppend) document.head.appendChild(script);
      // Handle a script that completed loading before this component attached
      // its listener (for example after an SPA route transition).
      if (window.turnstile) renderWidget();
      else if (script.readyState === "complete") {
        window.setTimeout(renderWidget, 0);
      }
    }

    return () => {
      cancelled = true;
      clearLoadTimeout();
      script?.removeEventListener("load", renderWidget);
      script?.removeEventListener("error", onScriptError);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  return (
    <div className="flex min-h-[90px] w-full flex-col items-center justify-center gap-2 py-2" aria-label="Cloudflare security verification">
      <div ref={containerRef} className="flex min-h-[65px] w-full justify-center" />
      {status && <p className="max-w-full text-center text-[11px] text-muted-foreground" role="status" aria-live="polite">{status}</p>}
    </div>
  );
}

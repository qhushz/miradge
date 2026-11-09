import { useEffect, useRef } from "react";

// Turnstile site keys are public by design. The matching secret stays in
// Supabase Auth settings and must never be placed in frontend code.
const SITE_KEY = "0x4AAAAAAF5-VsphtNxEWGgn";
const SCRIPT_ID = "miradge-cloudflare-turnstile";
const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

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
      render: (container: HTMLElement, options: TurnstileOptions) => string;
      remove: (widgetId: string) => void;
    };
  }
}

type Props = {
  onTokenChange: (token: string) => void;
};

export function TurnstileWidget({ onTokenChange }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tokenChangeRef = useRef(onTokenChange);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    tokenChangeRef.current = onTokenChange;
  }, [onTokenChange]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;

    const onScriptError = () => tokenChangeRef.current("");

    const renderWidget = () => {
      if (cancelled || !window.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(container, {
        sitekey: SITE_KEY,
        theme: "dark",
        callback: (token) => tokenChangeRef.current(token),
        "expired-callback": () => tokenChangeRef.current(""),
        "error-callback": () => tokenChangeRef.current(""),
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
        script.async = true;
        script.defer = true;
      }
      script.addEventListener("load", renderWidget);
      script.addEventListener("error", onScriptError);
      if (shouldAppend) document.head.appendChild(script);
    }

    return () => {
      cancelled = true;
      script?.removeEventListener("load", renderWidget);
      script?.removeEventListener("error", onScriptError);
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, []);

  return (
    <div className="flex min-h-[66px] justify-center" aria-label="Cloudflare security verification">
      <div ref={containerRef} />
    </div>
  );
}

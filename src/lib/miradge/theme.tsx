import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemeMode = "dark" | "light";
export type AccentColor = "gold" | "violet" | "teal" | "blue";

const ACCENT_VALUES: Record<AccentColor, string> = {
  gold: "#C5A85A",
  violet: "#A78BFA",
  teal: "#2DD4BF",
  blue: "#60A5FA",
};

type ThemeContextValue = {
  theme: ThemeMode;
  toggleTheme: () => void;
  accentColor: AccentColor;
  setAccentColor: (value: AccentColor) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

const STORAGE_KEY = "miradge-theme";
const ACCENT_STORAGE_KEY = "miradge-accent-color";

function getInitialAccentColor(): AccentColor {
  if (typeof window === "undefined") return "gold";
  const stored = window.localStorage.getItem(ACCENT_STORAGE_KEY);
  return stored === "violet" || stored === "teal" || stored === "blue" || stored === "gold" ? stored : "gold";
}

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === "light" || stored === "dark") return stored;
  return "dark";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [accentColor, setAccentColor] = useState<AccentColor>(getInitialAccentColor);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
    root.style.colorScheme = theme;
    window.localStorage.setItem(STORAGE_KEY, theme);

    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) {
      favicon.href = "/miradge.svg?v=" + theme;
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    const accent = ACCENT_VALUES[accentColor];
    root.style.setProperty("--primary", accent);
    root.style.setProperty("--primary-foreground", "#050505");
    root.style.setProperty("--ring", accent);
    root.style.setProperty("--glow", accent);
    window.localStorage.setItem(ACCENT_STORAGE_KEY, accentColor);
  }, [accentColor]);

  function toggleTheme() {
    setTheme((current) => (current === "dark" ? "light" : "dark"));
  }

  return <ThemeContext.Provider value={{ theme, toggleTheme, accentColor, setAccentColor }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider");
  return value;
}

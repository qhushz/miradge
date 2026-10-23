import { useEffect, useState } from "react";
import { useTheme } from "@/lib/miradge/theme";

type ChatBackgroundChoice = "default" | "aurora";

function readChoice(): ChatBackgroundChoice {
  if (typeof window === "undefined") return "default";
  return window.localStorage.getItem("miradge-chat-background") === "aurora" ? "aurora" : "default";
}

export function ChatBackground() {
  const { theme } = useTheme();
  const [choice, setChoice] = useState<ChatBackgroundChoice>(readChoice);

  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setChoice(detail === "aurora" ? "aurora" : "default");
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === "miradge-chat-background") setChoice(readChoice());
    };
    window.addEventListener("miradge-chat-background-change", onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("miradge-chat-background-change", onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  if (choice !== "aurora") return null;

  const artwork = theme === "dark" ? "/chat-backgrounds/aurora-dark.webp" : "/chat-backgrounds/aurora-light.webp";
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-0"
      style={{
        backgroundImage: `url("${artwork}")`,
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
        backgroundSize: "cover",
      }}
    />
  );
}

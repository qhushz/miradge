import { useEffect, useState } from "react";
import { useTheme } from "@/lib/miradge/theme";

type ChatBackgroundChoice = "default" | "ember" | "forest" | "crimson" | "aurora" | "redcream" | "incognito";

function readChoice(): ChatBackgroundChoice {
  if (typeof window === "undefined") return "default";
  const stored = window.localStorage.getItem("miradge-chat-background");
  return stored === "ember" || stored === "forest" || stored === "crimson" || stored === "aurora" || stored === "redcream" || stored === "incognito" ? stored : "default";
}

export function ChatBackground() {
  const { theme } = useTheme();
  const [choice, setChoice] = useState<ChatBackgroundChoice>(readChoice);

  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      setChoice(detail === "ember" || detail === "forest" || detail === "crimson" || detail === "aurora" || detail === "redcream" || detail === "incognito" ? detail : "default");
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

  if (choice === "default") return null;

  const artwork = `/chat-backgrounds/${choice}-${theme}.svg`;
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

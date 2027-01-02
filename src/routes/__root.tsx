import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  type ErrorComponentProps,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { ThemeProvider } from "@/lib/miradge/theme";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <details className="mx-auto mt-4 max-w-lg rounded border border-border p-3 text-left">
          <summary className="cursor-pointer text-xs text-muted-foreground">Technical error details</summary>
          <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-destructive">
            {error instanceof Error ? `${error.name}: ${error.message}` : String(error)}
          </pre>
        </details>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "MIRADGE: AI agent for your phone, PC and VR" },
      {
        name: "description",
        content:
          "MIRADGE is an AI agent from India that does things for you: it controls your phone and Windows PC by voice, and includes a 360° VR workspace, AI chat, image creation and research.",
      },
      { name: "author", content: "MIRADGE" },
      { property: "og:title", content: "Miradge" },
      {
        property: "og:description",
        content:
          "MIRADGE is an AI agent from India that does things for you: it controls your phone and Windows PC by voice, and includes a 360° VR workspace, AI chat, image creation and research.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "theme-color", content: "#0A0E17" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "MIRADGE" },
      { name: "twitter:title", content: "Miradge" },
      { name: "description", content: "MIRADGE is an AI agent from India that does things for you: it controls your phone and Windows PC by voice, and includes a 360° VR workspace, AI chat, image creation and research." },
      { property: "og:description", content: "MIRADGE is an AI agent from India that does things for you: it controls your phone and Windows PC by voice, and includes a 360° VR workspace, AI chat, image creation and research." },
      { name: "twitter:description", content: "MIRADGE is an AI agent from India that does things for you: it controls your phone and Windows PC by voice, and includes a 360° VR workspace, AI chat, image creation and research." },
      { property: "og:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/5229677a-274c-4cff-a39b-c744433a3d1c/id-preview-41da7833--dbd68820-cc2a-4890-bd70-8b1aa27a2134.lovable.app-1783330124518.png" },
      { name: "twitter:image", content: "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/5229677a-274c-4cff-a39b-c744433a3d1c/id-preview-41da7833--dbd68820-cc2a-4890-bd70-8b1aa27a2134.lovable.app-1783330124518.png" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      {
        rel: "icon",
        href: "/miradge.svg",
        type: "image/svg+xml",
      },
      {
        rel: "apple-touch-icon",
        href: "/miradge.svg",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
    </QueryClientProvider>
  );
}

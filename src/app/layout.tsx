import type { Metadata, Viewport } from "next";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import "./app.css";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
import { BUILD } from "@/lib/build-info";

export const metadata: Metadata = {
  title: "signal. — See beyond the signal",
  description: "Explore recorded cellular infrastructure in the Kattankulathur study area (Chengalpattu, Tamil Nadu) and telecom structures across Chennai–Chengalpattu.",
  applicationName: "Signal",
  icons: { icon: "/icon.svg" },
  other: { "signal-version": BUILD.version, "signal-commit": BUILD.commit },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F6F7F9" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1017" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

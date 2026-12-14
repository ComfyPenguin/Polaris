import type { Metadata } from "next";
import { Cinzel, JetBrains_Mono, Manrope } from "next/font/google";
import { normalizeCdnBaseUrl } from "@/lib/cdn";
import "./globals.css";

const cinzel = Cinzel({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-display",
  display: "swap",
});

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

function resolveMetadataBase(): URL {
  const raw = process.env.PUBLIC_SITE_URL ?? "https://polaris.andypr.dev";
  try {
    return new URL(raw);
  } catch {
    return new URL("https://polaris.andypr.dev");
  }
}

function resolveCdnOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_CDN_BASE_URL ?? "https://cdn.polaris.andypr.dev";
  try {
    return normalizeCdnBaseUrl(raw).origin;
  } catch {
    return "https://cdn.polaris.andypr.dev";
  }
}

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: {
    default: "Polaris — Observatorio de Astrofotografía",
    template: "%s · Polaris",
  },
  description:
    "Observatorio digital de astrofotografía de cielo profundo con exploración orbital en 3D WebGL, telemetría HUD y resolución astrométrica.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cdnOrigin = resolveCdnOrigin();

  return (
    <html
      lang="es"
      className={`dark ${cinzel.variable} ${manrope.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <link rel="preconnect" href={cdnOrigin} crossOrigin="" />
      </head>
      <body className="bg-background text-foreground min-h-screen antialiased">{children}</body>
    </html>
  );
}

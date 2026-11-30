import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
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

export const metadata: Metadata = {
  metadataBase: resolveMetadataBase(),
  title: {
    default: "Polaris — Observatorio de Astrofotografía",
    template: "%s · Polaris",
  },
  description:
    "Observatorio digital de astrofotografía de cielo profundo con telemetría HUD y resolución astrométrica automática.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`dark ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-background text-foreground min-h-screen antialiased">{children}</body>
    </html>
  );
}

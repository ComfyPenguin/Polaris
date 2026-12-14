import type { ReactNode } from "react";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";
import { SkipLink } from "@/components/a11y/skip-link";
import { PublicHeader } from "@/components/layout/public-header";

export default function PublicLayout({ children }: { readonly children: ReactNode }) {
  return (
    <LiveAnnouncerProvider>
      <div className="min-h-dvh">
        <SkipLink />
        <PublicHeader />
        {children}
      </div>
    </LiveAnnouncerProvider>
  );
}

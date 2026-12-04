import type { ReactNode } from "react";
import { LiveAnnouncerProvider } from "@/components/a11y/live-announcer";
import { SkipLink } from "@/components/a11y/skip-link";
import { PublicFooter } from "@/components/layout/public-footer";
import { PublicHeader } from "@/components/layout/public-header";

export default function PublicLayout({ children }: { readonly children: ReactNode }) {
  return (
    <LiveAnnouncerProvider>
      <div className="flex min-h-screen flex-col">
        <SkipLink />
        <PublicHeader />
        <div className="flex-1">{children}</div>
        <PublicFooter />
      </div>
    </LiveAnnouncerProvider>
  );
}

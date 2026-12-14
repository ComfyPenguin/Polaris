"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

interface LiveAnnouncerContextValue {
  readonly announce: (message: string) => void;
}

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>({
  announce: () => {},
});

/**
 * Provides an accessible polite live region to announce observatory state and category updates.
 */
export function LiveAnnouncerProvider({ children }: { readonly children: ReactNode }) {
  const [announcement, setAnnouncement] = useState<{ text: string; seq: number }>({
    text: "",
    seq: 0,
  });

  const announce = useCallback((nextMessage: string) => {
    setAnnouncement((prev) => ({ text: nextMessage, seq: prev.seq + 1 }));
  }, []);

  return (
    <LiveAnnouncerContext.Provider value={{ announce }}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement.text ? <span key={announcement.seq}>{announcement.text}</span> : null}
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

/**
 * Returns the polite screen-reader announcement callback inside `LiveAnnouncerProvider`.
 */
export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}

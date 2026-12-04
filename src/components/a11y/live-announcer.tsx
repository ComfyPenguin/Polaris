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
  const [message, setMessage] = useState("");

  const announce = useCallback((nextMessage: string) => {
    setMessage(nextMessage);
  }, []);

  return (
    <LiveAnnouncerContext.Provider value={{ announce }}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {message}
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

"use client";

import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { readPreference, resolveTheme, savePreference, type ResolvedTheme, type ThemePreference } from "@/lib/theme";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => { const m = matchMedia(query); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => matchMedia(query).matches,
    () => false,
  );
}

/** Theme preference (system/light/dark), persisted. The resolved theme is applied to <html> synchronously
 *  so components reading CSS tokens (the map) always see the new palette. */
export function useTheme() {
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
  const [preference, setPref] = useState<ThemePreference>("system");
  useEffect(() => { setPref(readPreference()); }, []); // eslint-disable-line react-hooks/set-state-in-effect -- hydrate from storage after mount
  const resolved: ResolvedTheme = resolveTheme(preference, systemDark);
  // Layout effect: runs before any passive effect (e.g. the map reading tokens on theme change).
  useLayoutEffect(() => { document.documentElement.dataset.theme = resolved; }, [resolved]);
  const setPreference = useCallback((p: ThemePreference) => {
    savePreference(p);
    document.documentElement.dataset.theme = resolveTheme(p, matchMedia("(prefers-color-scheme: dark)").matches);
    setPref(p);
  }, []);
  return { preference, resolved, setPreference };
}

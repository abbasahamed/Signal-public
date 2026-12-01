export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "signal-theme";

export function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return v === "light" || v === "dark" || v === "system" ? v : "system";
  } catch {
    return "system";
  }
}

export function savePreference(p: ThemePreference): void {
  try { localStorage.setItem(THEME_STORAGE_KEY, p); } catch { /* storage unavailable: preference lasts for this session only */ }
}

export function resolveTheme(p: ThemePreference, systemDark: boolean): ResolvedTheme {
  return p === "system" ? (systemDark ? "dark" : "light") : p;
}

/** Runs before first paint (inlined in <head>) so the page never flashes the wrong theme. */
export const THEME_BOOT_SCRIPT = `(()=>{try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");}catch(e){}if(p!=="light"&&p!=="dark")p=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=p;})()`;

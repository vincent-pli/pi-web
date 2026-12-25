"use client";

import { createContext, useContext } from "react";

/**
 * The UI surface a deployment shows. "simple" is the default: it hides the
 * technical settings (Models / Skills / Sub-agents / Plugins / MCP, the model
 * picker, the tool preset, and the developer toolbar views) so a non-technical
 * audience only sees chat, appearance and language. Everything stays reachable
 * for an operator through a one-time `?ui=full` in the address bar, which is
 * remembered in this browser. This is display-only — it changes what the page
 * shows, never what pi does.
 */
export type UiProfile = "simple" | "full";

export const UI_PROFILE_STORAGE_KEY = "pi-web:ui-profile";

/**
 * A `?ui=` in the URL wins, then the remembered value, then the default. Pure,
 * so it can be tested without a window.
 */
export function resolveUiProfile(search: string, stored: string | null): UiProfile {
  const param = new URLSearchParams(search).get("ui");
  if (param === "full" || param === "simple") return param;
  if (stored === "full" || stored === "simple") return stored;
  return "simple";
}

/**
 * Read the profile from the URL and this browser's memory. The server has no
 * window and gets the default; a browser renders what the operator chose with
 * `?ui=` (remembered in localStorage). The value is stable for the page load —
 * the only way to change it is to reload with a different `?ui=`.
 */
export function readUiProfile(): UiProfile {
  if (typeof window === "undefined") return "simple";
  try {
    const search = window.location.search;
    const param = new URLSearchParams(search).get("ui");
    if (param === "full" || param === "simple") {
      try { localStorage.setItem(UI_PROFILE_STORAGE_KEY, param); } catch { /* private mode */ }
      return param;
    }
    return resolveUiProfile(search, localStorage.getItem(UI_PROFILE_STORAGE_KEY));
  } catch {
    // Storage unavailable (private mode): stay on the default.
    return "simple";
  }
}

/**
 * The active profile, provided once at the app root (AppShell reads it with
 * `readUiProfile` and sets this). Defaults to "simple" so a component rendered
 * outside the tree — and the server's first paint — hides the technical UI.
 */
export const UiProfileContext = createContext<UiProfile>("simple");

export function useUiProfile(): UiProfile {
  return useContext(UiProfileContext);
}

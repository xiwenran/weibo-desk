import { invoke } from "@tauri-apps/api/core";

function hasTauriInternals(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Opens Weibo post/short links inside an isolated in-app WebView window when running
 * in the Tauri desktop app, instead of jumping out to the system browser.
 */
export async function openInAppPreview(url: string): Promise<void> {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  if (hasTauriInternals()) {
    try {
      await invoke("open_weibo_preview", { url: trimmed });
      return;
    } catch {
      // Fallback below only if desktop IPC is unavailable.
    }
  }
  if (typeof window !== "undefined") {
    window.open(trimmed, "_blank", "noopener,noreferrer");
  }
}

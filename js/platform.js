// Cross-browser capability layer.
//
// Safari ships a real WebExtensions runtime but not the whole Chrome surface:
// chrome.history and chrome.notifications are the two this extension leans on
// that Safari has historically not implemented. Rather than fork the codebase,
// everything routes through here and degrades feature by feature.
//
// Safari exposes both `browser` and `chrome`; prefer `browser` when present.

export const api = globalThis.browser ?? globalThis.chrome;

export const HAS = {
  history: typeof api?.history?.search === "function",
  notifications: typeof api?.notifications?.create === "function",
  // Notification action buttons are a separate capability from notifications.
  notificationButtons: typeof api?.notifications?.onButtonClicked?.addListener === "function",
};
// Partitioned cookies aren't feature-detectable up front — getAllCookies()
// already probes by calling getAll({partitionKey:{}}) and falling back.

export const platform = (() => {
  const ua = globalThis.navigator?.userAgent ?? "";
  if (!HAS.history && /Safari/.test(ua) && !/Chrome|Chromium/.test(ua)) return "safari";
  return /Chrome|Chromium|Edg/.test(ua) ? "chromium" : "unknown";
})();

/**
 * Browsing history keyed by host. Returns an empty Map where the API is
 * missing, so callers get "0 visits" rather than a thrown error — the cookie
 * side of the product works fine without it.
 */
export async function historyByHost() {
  const byHost = new Map();
  if (!HAS.history) return byHost;
  const items = await api.history.search({ text: "", maxResults: 100000, startTime: 0 });
  for (const it of items) {
    let host;
    // Full hostname on purpose — attributeHistory() walks the label chain.
    try { host = new URL(it.url).hostname; } catch { continue; }
    if (!host) continue;
    const h = byHost.get(host) ?? { visits: 0, lastVisit: 0 };
    h.visits += it.visitCount ?? 1;
    h.lastVisit = Math.max(h.lastVisit, it.lastVisitTime ?? 0);
    byHost.set(host, h);
  }
  return byHost;
}

/**
 * Fire a desktop notification when the platform has them. Returns false when
 * it could not notify, so the caller still records the alert in its log —
 * on Safari the Rules tab's "Recent alerts" list becomes the delivery channel.
 */
export function notify(id, options) {
  if (!HAS.notifications) return false;
  const opts = { ...options };
  if (!HAS.notificationButtons) delete opts.buttons;
  try { api.notifications.create(id, opts); return true; }
  catch { return false; }
}

export function clearNotification(id) {
  if (!HAS.notifications) return;
  try { api.notifications.clear(id); } catch {}
}

/** Register a notification listener only where the capability exists. */
export function onNotification({ clicked, buttonClicked }) {
  if (!HAS.notifications) return;
  if (clicked) api.notifications.onClicked.addListener(clicked);
  if (buttonClicked && HAS.notificationButtons) {
    api.notifications.onButtonClicked.addListener(buttonClicked);
  }
}

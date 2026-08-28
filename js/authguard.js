// Auth-cookie guard. The one place that decides whether a cookie may be deleted.
//
// Why this exists: a block rule on google.com used to kill Google's session
// cookies the instant they were written, which wedges sign-in permanently —
// the account chooser dies with "Something went wrong / Restart" and even
// "Remove an account" fails, because that flow needs to write cookies too.
//
// Protection is per cookie NAME, not per domain, so blocking google.com still
// kills NID (ad personalisation) while leaving SID/HSID (your session) alone.
//
// Pure module: no chrome.* calls, so it runs under `node --test`.

// domain suffix -> session/auth cookie names on it.
// "*" inside a name is a single wildcard run (e.g. __Secure-*PSID).
export const AUTH_COOKIES = {
  "google.com": [
    "SID", "HSID", "SSID", "APISID", "SAPISID", "SIDCC", "LSID", "OSID",
    "ACCOUNT_CHOOSER", "LSOLH", "GMAIL_AT", "COMPASS", "SMSV",
    "__Secure-*PSID", "__Secure-*PAPISID", "__Secure-*PSIDCC", "__Secure-*PSIDTS",
    "__Secure-OSID", "__Host-*PLSID", "__Host-GAPS",
  ],
  "youtube.com": ["SID", "HSID", "SSID", "APISID", "SAPISID", "LOGIN_INFO", "__Secure-*PSID"],
  "microsoftonline.com": ["ESTSAUTH", "ESTSAUTHPERSISTENT", "ESTSAUTHLIGHT", "SignInStateCookie", "buid"],
  "microsoft.com": ["MSCC", "ESTSAUTH", "ESTSAUTHPERSISTENT"],
  "live.com": ["MSPAuth", "MSPProf", "RPSTAuth", "__Host-MSAAUTH"],
  "apple.com": ["myacinfo", "DES*", "aidsp", "acn01"],
  "github.com": ["user_session", "__Host-user_session_same_site", "logged_in", "dotcom_user"],
  "okta.com": ["sid", "idx", "DT", "JSESSIONID"],
  "auth0.com": ["auth0", "did", "appSession"],
  "duosecurity.com": ["sid", "akaas_duo"],
  "amazon.com": ["session-id", "session-token", "at-main", "sess-at-main", "x-main", "ubid-main"],
  "slack.com": ["d", "d-s", "x"],
};

const bare = (d) => (d.startsWith(".") ? d.slice(1) : d);

function domainMatches(host, suffix) {
  const h = bare(host).toLowerCase();
  return h === suffix || h.endsWith("." + suffix);
}

// "__Secure-*PSID" -> matches __Secure-1PSID, __Secure-3PSID
function nameMatches(name, pattern) {
  if (!pattern.includes("*")) return name === pattern;
  const [head, tail] = pattern.split("*");
  return name.startsWith(head) && name.endsWith(tail) && name.length > head.length + tail.length - 1;
}

/** True when this cookie is a login/session cookie for a known auth provider. */
export function isAuthCookie(cookie) {
  const host = bare(cookie.domain ?? "");
  for (const [suffix, names] of Object.entries(AUTH_COOKIES)) {
    if (!domainMatches(host, suffix)) continue;
    if (names.some((n) => nameMatches(cookie.name, n))) return true;
  }
  return false;
}

/** Every auth cookie in `cookies` belonging to the given provider suffix. */
export function authCookiesFor(cookies, suffix) {
  const names = AUTH_COOKIES[suffix] ?? [];
  return cookies.filter(
    (c) => domainMatches(c.domain ?? "", suffix) && names.some((n) => nameMatches(c.name, n)),
  );
}

/** Providers we know how to repair, for the Rules-tab dropdown. */
export function authProviders() {
  return Object.keys(AUTH_COOKIES);
}

/**
 * The single gate in front of every deletion.
 * Returns { ok, reason } — reason is user-facing when ok is false.
 *
 * opts.override is set ONLY by the sign-in repair flow, which exists
 * precisely to delete the cookies this guard otherwise refuses.
 */
export function canDelete(cookie, rules = {}, opts = {}) {
  const host = bare(cookie.domain ?? "");
  const protectedList = rules.protected ?? [];

  if (protectedList.some((r) => host === r || host.endsWith("." + r))) {
    if (opts.override) return { ok: true, reason: "protected domain, explicit override" };
    return { ok: false, reason: `${host} is on your protected list` };
  }

  if ((rules.protectAuth ?? true) && isAuthCookie(cookie)) {
    if (opts.override) return { ok: true, reason: "auth cookie, explicit override" };
    return {
      ok: false,
      reason: `${cookie.name} on ${host} is a sign-in cookie — deleting it breaks login`,
    };
  }

  return { ok: true, reason: "" };
}

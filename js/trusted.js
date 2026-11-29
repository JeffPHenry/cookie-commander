// Trusted companies. Trusting a company whitelists every domain it owns in one
// switch: no block rule, auto-purge, preset or bulk delete touches their cookies.
// Everything outside the list is still fair game.
//
// Rules shape: rules.trusted = { google: "all" | "services" }
//   "all"      the company's services and its ad/analytics network
//   "services" the services only; its ad network can still be blocked
// A missing key means not trusted.
//
// Pure module: no chrome.* calls, so it runs under `node --test`.

export const COMPANIES = {
  google: {
    name: "Google",
    blurb: "Search, Gmail, YouTube, Maps, Drive, Android and the rest",
    adsBlurb: "DoubleClick, AdSense, Google Ads, Analytics, Tag Manager",
    // google.com plus its country sites: google.de, google.co.uk, google.com.au
    family: /(^|\.)google\.(com?\.)?[a-z]{2,3}$/,
    services: [
      "google.com", "google.org", "google.dev", "googleapis.com", "googleusercontent.com",
      "gstatic.com", "ggpht.com", "gvt1.com", "gvt2.com", "1e100.net", "g.co", "goo.gl",
      "gmail.com", "googlemail.com", "withgoogle.com", "googleblog.com", "googlesource.com",
      "googlehosted.com", "recaptcha.net",
      "youtube.com", "youtu.be", "yt.be", "ytimg.com", "googlevideo.com",
      "youtube-nocookie.com", "youtubekids.com", "youtubeeducation.com",
      "android.com", "chrome.com", "chromium.org", "blogger.com", "blogspot.com",
      "waze.com", "fitbit.com", "nest.com", "kaggle.com",
    ],
    ads: [
      "doubleclick.net", "googleadservices.com", "googlesyndication.com",
      "google-analytics.com", "googletagmanager.com", "googletagservices.com",
      "googleoptimize.com", "2mdn.net", "admob.com", "app-measurement.com",
    ],
  },
};

const clean = (d) => String(d ?? "").toLowerCase().replace(/^\./, "");
const under = (host, suffix) => host === suffix || host.endsWith("." + suffix);

/** Which company owns this domain, and which part of it: { company, part } or null. */
export function ownerOf(domain) {
  const host = clean(domain);
  if (!host) return null;
  for (const [company, c] of Object.entries(COMPANIES)) {
    // Ads first: adservice.google.com is Google's ad network even though it sits under google.com.
    if (c.ads.some((s) => under(host, s)) || /(^|\.)adservice\.google\./.test(host)) return { company, part: "ads" };
    if (c.services.some((s) => under(host, s)) || c.family.test(host)) return { company, part: "services" };
  }
  return null;
}

/** The trusted company covering this domain under these rules, or null. */
export function trustedOwner(domain, rules = {}) {
  const o = ownerOf(domain);
  if (!o) return null;
  const level = (rules.trusted ?? {})[o.company];
  if (level === "all" || (level === "services" && o.part === "services")) return o;
  return null;
}

export const isTrusted = (domain, rules) => !!trustedOwner(domain, rules);

/** Display name of the company trusting this domain, for messages. */
export function trustedName(domain, rules) {
  const o = trustedOwner(domain, rules);
  return o ? COMPANIES[o.company].name : "";
}

/**
 * Turn trust on ("all" or "services") or off (null) for a company. Returns new
 * rules; block and auto-purge entries the trust now covers are dropped from the
 * copy, because a rule that can never fire is a lie on the screen. `removed`
 * lists what was dropped so the caller can say so.
 */
export function setTrust(rules, company, level) {
  if (!COMPANIES[company]) throw new Error(`unknown company: ${company}`);
  if (level !== null && level !== "all" && level !== "services") throw new Error(`unknown trust level: ${level}`);
  const next = { ...rules, trusted: { ...(rules.trusted ?? {}) } };
  if (level === null) delete next.trusted[company];
  else next.trusted[company] = level;
  const removed = [];
  for (const key of ["block", "autoPurge"]) {
    next[key] = (rules[key] ?? []).filter((d) => {
      const o = trustedOwner(d, next);
      if (o && o.company === company) { removed.push({ list: key, domain: d }); return false; }
      return true;
    });
  }
  return { rules: next, removed };
}

/** Split a list of domains into those a rule may target and those a trusted company owns. */
export function splitTrusted(domains, rules) {
  const allowed = [], trusted = [];
  for (const d of domains) (isTrusted(d, rules) ? trusted : allowed).push(d);
  return { allowed, trusted };
}

// ---- the whitelist: single sites the user names (stored as rules.protected) ----

/** "https://www.Chase.com/login" -> "www.chase.com"; "" when it is not a domain. */
export function cleanDomain(input) {
  const d = String(input ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0].replace(/^\./, "").replace(/:\d+$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : "";
}

/** True when a site is on the whitelist by name, or belongs to a trusted company. */
export function isWhitelisted(domain, rules = {}) {
  const host = clean(domain);
  return (rules.protected ?? []).some((r) => under(host, r)) || isTrusted(host, rules);
}

/**
 * Add a site to the whitelist. Returns new rules; block and auto-purge entries for
 * that site or anything under it are dropped, and `removed` lists them.
 */
export function whitelistSite(rules, domain) {
  // "www.chase.com" means the site chase.com: its cookies are set on the parent
  // domain, so whitelisting only the www host would leave them exposed.
  const d = cleanDomain(domain).replace(/^www\./, "");
  if (!d.includes(".")) throw new Error("not a domain");
  const next = { ...rules, protected: [...(rules.protected ?? [])] };
  if (!next.protected.includes(d)) next.protected.push(d);
  const removed = [];
  for (const key of ["block", "autoPurge"]) {
    next[key] = (rules[key] ?? []).filter((r) => {
      if (under(clean(r), d)) { removed.push({ list: key, domain: r }); return false; }
      return true;
    });
  }
  return { rules: next, removed };
}

/**
 * Sites worth offering for the whitelist: the ones the user actually visits,
 * most-visited first, leaving out trackers, ad servers and anything already
 * whitelisted or blocked. `rows` are the per-domain stats from data.js.
 */
export function whitelistSuggestions(rows, rules = {}, limit = 8) {
  const blocked = (d) => (rules.block ?? []).some((r) => under(clean(d), r));
  return rows
    // Domains a listed company owns are offered through its switch, not one by one.
    .filter((r) => r.visits > 0 && r.tier !== "tracker" && !r.adServing && !ownerOf(r.domain) && !isWhitelisted(r.domain, rules) && !blocked(r.domain))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, limit)
    .map((r) => r.domain);
}

// ---- undoing: the same buttons that add also take away ----

/**
 * Take a site off the whitelist. Removes the entry that covers it (the site
 * itself or a parent). `via` says what happened: "site" removed, "company" when
 * a trusted company covers it (that is switched off under Rules, not here),
 * or "none" when it was not whitelisted.
 */
export function unwhitelistSite(rules, domain) {
  const host = clean(domain);
  const list = rules.protected ?? [];
  const hit = list.filter((r) => under(host, r));
  if (hit.length) return { rules: { ...rules, protected: list.filter((r) => !hit.includes(r)) }, via: "site", removed: hit };
  if (isTrusted(host, rules)) return { rules, via: "company", removed: [] };
  return { rules, via: "none", removed: [] };
}

/** Lift every block rule that covers this domain (itself or a parent). */
export function unblockSite(rules, domain) {
  const host = clean(domain);
  const list = rules.block ?? [];
  const hit = list.filter((r) => under(host, r));
  return { rules: hit.length ? { ...rules, block: list.filter((r) => !hit.includes(r)) } : rules, removed: hit };
}

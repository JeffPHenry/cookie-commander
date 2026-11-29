// Who is behind a cookie. The data lives in js/orgs.js (organizations, their domains,
// their cookie names); this file is the lookups over it. No network lookups, ever:
// unknown domains get a generic explanation based on how widely they were seen.

import { ORGS, FIRST_PARTY_SIGNATURES } from "./orgs.js";

// domain -> { name, cat, desc, cookies }
const DB = {};
for (const [name, cat, desc, domains, cookies] of ORGS) {
  for (const d of domains) DB[d] = { name, cat, desc, cookies: cookies ?? [] };
}

const GENERIC = {
  tracker: (r) => `No profile in the bundled database, but the footprint speaks for itself: this domain planted cookies inside ${r.reach} different sites you visited. You almost certainly never went to it directly — that pattern is the signature of an ad network, tracker, or identity service riding along on other people's pages.`,
  shared: (r) => `Present inside ${r.reach} sites — could be a CDN, an embedded widget, a payment or login provider, or a small ad service. Not enough spread to call it a tracker outright.`,
  "first-party": () => `Only seen on its own site — these are ordinary cookies from somewhere you actually visited: logins, preferences, shopping carts, and the site's own analytics.`,
};

// "Ad-serving" = known domains whose business is serving/buying/selling ads.
// Deliberately excludes platforms people log into (google.com, facebook.com),
// analytics, consent tools, and DMP/identity services.
const AD_CATS = /ad exchange|ad platform|ad serving|ad conversion|dsp|retargeting|rtb routing|content recommendation|video ads|contextual ads|ad verification/i;
// Companies whose whole business is knowing who you are across sites.
const TRACKING_CATS = /identity|dmp|data broker|measurement|intent data/i;
// Services that set cookies inside other sites without following you: consent banners,
// bot checks, payments, monitoring.
const BENIGN_CATS = /consent management|bot protection|payments|error monitoring|performance monitoring|tag loader/i;

// Walk a hostname up its labels to the entry that covers it: prebid.a-mo.net -> a-mo.net.
function find(domain) {
  let probe = String(domain ?? "").toLowerCase().replace(/^\./, "");
  while (probe.includes(".")) {
    if (DB[probe]) return { entry: DB[probe], matched: probe };
    probe = probe.slice(probe.indexOf(".") + 1);
  }
  return null;
}

export function isAdServing(domain) {
  const hit = find(domain);
  return hit ? AD_CATS.test(hit.entry.cat) : false;
}

/**
 * What kind of company owns this domain:
 *  "ads"       serves, buys or sells ads: always counts as following you
 *  "tracking"  identity, data broker, measurement: always counts as following you
 *  "benign"    consent, bot checks, payments, monitoring: never counts
 *  "platform"  a site people also visit on purpose (Google, Facebook, Reddit)
 *  "site-tool" analytics, session recording, chat: a tool one site installed
 *  null        not in the database
 */
export function kindOf(domain) {
  const hit = find(domain);
  if (!hit) return null;
  const cat = hit.entry.cat;
  if (BENIGN_CATS.test(cat)) return "benign";
  if (/^platform/i.test(cat)) return "platform";
  if (AD_CATS.test(cat)) return "ads";
  if (TRACKING_CATS.test(cat)) return "tracking";
  return "site-tool";
}

export function lookup(row) {
  const hit = find(row.domain);
  if (hit) return { ...hit.entry, known: true, matched: hit.matched };
  return {
    name: row.domain,
    cat: row.tier === "tracker" ? "Unknown — tracker-shaped" : row.tier === "shared" ? "Unknown — shared" : "First-party site",
    desc: GENERIC[row.tier](row),
    cookies: [],
    known: false,
  };
}

// ---- cookie signatures ----

// "_ga_*" matches _ga_ABC123; "mp_*_mixpanel" matches mp_1a2b_mixpanel. One wildcard run.
function nameMatches(name, pattern) {
  if (!pattern.includes("*")) return name === pattern;
  const [head, tail] = pattern.split("*");
  // the wildcard must stand for at least one character: "_ga_" alone is not "_ga_*"
  return name.length > head.length + tail.length && name.startsWith(head) && name.endsWith(tail);
}

/** Is this cookie name one of the names this domain's owner is known to use? */
export function isKnownCookie(domain, cookieName) {
  const hit = find(domain);
  return !!hit && hit.entry.cookies.some((p) => nameMatches(cookieName, p));
}

/**
 * A tracker's cookie set on a site's own domain (so it never shows under the
 * tracker's name): { org, what } or null. _ga on any site is Google Analytics.
 */
export function cookieSignature(cookieName) {
  const name = String(cookieName ?? "");
  for (const [pattern, org, what] of FIRST_PARTY_SIGNATURES) {
    if (nameMatches(name, pattern)) return { org, what };
  }
  return null;
}

/**
 * The trackers whose cookies a site is carrying, from its cookie names:
 * [{ org, names: ["_ga", "_gid"] }], most cookies first.
 */
export function carriedBy(cookieNames = []) {
  const byOrg = new Map();
  for (const n of new Set(cookieNames)) {
    const sig = cookieSignature(n);
    if (!sig) continue;
    if (!byOrg.has(sig.org)) byOrg.set(sig.org, []);
    byOrg.get(sig.org).push(n);
  }
  return [...byOrg].map(([org, names]) => ({ org, names: names.sort() })).sort((a, b) => b.names.length - a.names.length || a.org.localeCompare(b.org));
}

/** How big the bundled database is, for the About line. */
export function dbSize() {
  return { organizations: ORGS.length, domains: Object.keys(DB).length, signatures: FIRST_PARTY_SIGNATURES.length };
}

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

// Google's country sites, as the part after "google." (google.de, google.co.uk, google.com.au).
// An explicit list on purpose: a pattern like google.<any 2-3 letters> would also trust
// google.xyz or google.vip, which anyone can register, and a trusted domain cannot be blocked.
// A country site missing from here is simply treated like any other site.
const GOOGLE_COUNTRY = new Set(("ad ae com.af com.ag al am co.ao com.ar as at com.au az ba com.bd be bf bg com.bh bi bj com.bn com.bo " +
  "com.br bs bt co.bw by com.bz ca cat cd cf cg ch ci co.ck cl cm cn com.co co.cr com.cu cv com.cy cz de dj dk dm com.do dz com.ec ee " +
  "com.eg es com.et fi com.fj fm fr ga ge gg com.gh com.gi gl gm gr com.gt gy com.hk hn hr ht hu co.id ie co.il im co.in iq is it je " +
  "com.jm jo co.jp co.ke com.kh ki kg co.kr com.kw kz la com.lb li lk co.ls lt lu lv com.ly co.ma md me mg mk ml com.mm mn com.mt mu " +
  "mv mw com.mx com.my co.mz com.na com.ng com.ni ne nl no com.np nr nu co.nz com.om com.pa com.pe com.pg com.ph com.pk pl pn com.pr " +
  "ps pt com.py com.qa ro rs ru rw com.sa com.sb sc se com.sg sh si sk com.sl sm sn so sr st com.sv td tg co.th com.tj tl tm tn to " +
  "com.tr tt com.tw co.tz com.ua co.ug co.uk com.uy co.uz com.vc co.ve co.vi com.vn vu ws co.za co.zm co.zw").split(" "));

/**
 * If host is a Google country site or sits under one, the labels in front of
 * "google.<country>" ("" for the site itself, "www", "adservice"); otherwise null.
 * google.com is handled by the services list, not here.
 */
function googleCountryPrefix(host) {
  const labels = host.split(".");
  for (let i = labels.length - 2; i >= 0; i--) {
    if (labels[i] !== "google") continue;
    if (GOOGLE_COUNTRY.has(labels.slice(i + 1).join("."))) return labels.slice(0, i).join(".");
  }
  return null;
}

export const COMPANIES = {
  google: {
    name: "Google",
    blurb: "Search, Gmail, YouTube, Maps, Drive, Android and the rest",
    adsBlurb: "DoubleClick, AdSense, Google Ads, Analytics, Tag Manager",
    // google.com is in `services`; its country sites (google.de, google.co.uk) are matched
    // against an explicit list by googleCountryPrefix().
    family: (host) => googleCountryPrefix(host) !== null,
    // adservice.google.com and adservice.google.<country> are the ad network, wherever they sit.
    adHost: (host) => {
      if (host === "adservice.google.com" || host.endsWith(".adservice.google.com")) return true;
      const pre = googleCountryPrefix(host);
      return pre !== null && (pre === "adservice" || pre.endsWith(".adservice"));
    },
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
    if (c.ads.some((s) => under(host, s)) || c.adHost?.(host)) return { company, part: "ads" };
    if (c.services.some((s) => under(host, s)) || c.family?.(host)) return { company, part: "services" };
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

// ---- many at once ----

/**
 * Block several domains in one go. Whitelisted ones are left out and reported, so a
 * "select all" can never lock the user out of a site they rely on.
 * Returns { rules, added, already, skipped }; the input is not modified.
 */
export function blockMany(rules, domains) {
  const block = [...(rules.block ?? [])];
  const added = [], already = [], skipped = [];
  for (const raw of new Set(domains)) {
    const d = clean(raw);
    if (!d) continue;
    if (isWhitelisted(d, rules)) { skipped.push(d); continue; }
    if (block.some((r) => under(d, r))) { already.push(d); continue; }
    block.push(d);
    added.push(d);
  }
  return { rules: { ...rules, block }, added, already, skipped };
}

/** Lift the block on several domains. Returns { rules, removed } with the rules that went. */
export function unblockMany(rules, domains) {
  let next = rules;
  const removed = [];
  for (const d of new Set(domains)) {
    const r = unblockSite(next, d);
    next = r.rules;
    removed.push(...r.removed);
  }
  return { rules: next, removed: [...new Set(removed)] };
}

// The roster: every company the Home list has ever shown, so a row never vanishes.
//
// The list is built from cookies, and blocking a company deletes its cookies. Without
// a memory, a company you block and then unblock has no cookies and no rule, so it
// would drop off the list and could not be switched again. The roster remembers each
// tracker's domain and the reach it last had.
//
// Shape: { "criteo.com": { reach: 26, t: 1764400000000 } }
// Pure module: no chrome.* calls, so it runs under `node --test`.

const DAY = 86_400_000;
export const KEEP_DAYS = 180; // a remembered company with no cookies and no rule is dropped after this

/** Note the trackers seen now. Returns { roster, changed }; the input is not modified. */
export function remember(roster = {}, trackers = [], now = Date.now()) {
  const next = { ...roster };
  let changed = false;
  for (const x of trackers) {
    const prev = next[x.domain];
    if (!prev || prev.reach !== x.reach || now - prev.t > DAY) {
      next[x.domain] = { reach: x.reach, t: now };
      changed = true;
    }
  }
  return { roster: next, changed };
}

/** Drop companies not seen for KEEP_DAYS that have no cookies and are not blocked. */
export function prune(roster = {}, rows = [], rules = {}, now = Date.now()) {
  const have = new Set(rows.map((r) => r.domain));
  const blocked = new Set(rules.block ?? []);
  const next = {};
  let changed = false;
  for (const [d, v] of Object.entries(roster)) {
    if (!have.has(d) && !blocked.has(d) && now - (v?.t ?? 0) > KEEP_DAYS * DAY) { changed = true; continue; }
    next[d] = v;
  }
  return { roster: next, changed };
}

/**
 * The rows for the Home list: current trackers, everything on the block list, and
 * every remembered company. One with no cookies left comes back as a `cleared`
 * stand-in carrying its remembered reach.
 */
export function rosterList(rows = [], trackers = [], rules = {}, roster = {}) {
  const byDomain = new Map(rows.map((r) => [r.domain, r]));
  const domains = new Set([...trackers.map((x) => x.domain), ...(rules.block ?? []), ...Object.keys(roster)]);
  return [...domains].map((d) => byDomain.get(d)
    ?? { domain: d, reach: roster[d]?.reach ?? 0, cookies: 0, tier: "tracker", cleared: true });
}

/**
 * Order for the list that does not jump about. `order` is the last order shown
 * (domains). Rows keep that order; anything new goes on the end, sorted by `cmp`.
 * Pass an empty `order` to sort everything afresh (the user clicked a column).
 */
export function stableOrder(list, order = [], cmp) {
  if (!order.length) return [...list].sort(cmp);
  const pos = new Map(order.map((d, i) => [d, i]));
  const known = list.filter((x) => pos.has(x.domain)).sort((a, b) => pos.get(a.domain) - pos.get(b.domain));
  const fresh = list.filter((x) => !pos.has(x.domain)).sort(cmp);
  return [...known, ...fresh];
}

/**
 * Is this domain following the user from site to site?
 * The old rule was reach of 5 sites or more, which shows nothing in a young browser
 * profile where even Criteo has only reached 3. A domain counts when it:
 *  - has been seen inside 5 or more sites, or
 *  - is a known ad company, identity service or data broker (kind "ads" or "tracking"), or
 *  - has been seen inside 2 or more sites that the user never visited it from
 *    (a site you actually go to, like a video site embedded elsewhere, is not a follower).
 */
export function isFollower(r) {
  if (!r) return false;
  // Consent banners, bot checks, payments and monitoring sit inside many sites
  // without following anyone. They are never listed, however wide their reach.
  if (r.kind === "benign") return false;
  // Ad companies and identity/data brokers count on sight: following you is the business.
  if (r.kind === "ads" || r.kind === "tracking" || r.adServing) return true;
  if (r.tier === "tracker") return true;
  return (r.reach ?? 0) >= 2 && !(r.visits > 0);
}

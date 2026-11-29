// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { remember, prune, rosterList, stableOrder, KEEP_DAYS } from "../js/roster.js";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const tracker = (domain, reach) => ({ domain, reach, cookies: reach * 2, tier: "tracker" });

test("trackers seen now are remembered with their reach", () => {
  const { roster, changed } = remember({}, [tracker("criteo.com", 26)], NOW);
  assert.deepEqual(roster, { "criteo.com": { reach: 26, t: NOW } });
  assert.equal(changed, true);
});

test("nothing is rewritten when nothing changed today", () => {
  const before = { "criteo.com": { reach: 26, t: NOW - 1000 } };
  const { roster, changed } = remember(before, [tracker("criteo.com", 26)], NOW);
  assert.equal(changed, false);
  assert.deepEqual(roster, before);
});

test("a new reach, or a day passing, updates the memory", () => {
  assert.equal(remember({ "a.com": { reach: 5, t: NOW } }, [tracker("a.com", 9)], NOW).roster["a.com"].reach, 9);
  assert.equal(remember({ "a.com": { reach: 5, t: NOW - 2 * DAY } }, [tracker("a.com", 5)], NOW).changed, true);
});

test("a company blocked and then unblocked stays on the list", () => {
  // blocked: cookies deleted, so it is in no row. Then unblocked: no rule either.
  const roster = { "criteo.com": { reach: 26, t: NOW } };
  const list = rosterList([], [], { block: [] }, roster);
  assert.deepEqual(list, [{ domain: "criteo.com", reach: 26, cookies: 0, tier: "tracker", cleared: true }]);
});

test("the list is current trackers, blocked domains and remembered ones, each once", () => {
  const rows = [tracker("adnxs.com", 19), { domain: "nytimes.com", reach: 1, cookies: 4, tier: "first-party" }];
  const list = rosterList(rows, [rows[0]], { block: ["taboola.com", "adnxs.com"] }, { "criteo.com": { reach: 26, t: NOW }, "adnxs.com": { reach: 19, t: NOW } });
  assert.deepEqual(list.map((x) => x.domain).sort(), ["adnxs.com", "criteo.com", "taboola.com"]);
  assert.equal(list.find((x) => x.domain === "adnxs.com"), rows[0], "a domain with cookies keeps its real row");
  assert.equal(list.find((x) => x.domain === "taboola.com").reach, 0);
});

test("a remembered company that still has cookies but fell below tracker reach keeps its real row", () => {
  const row = { domain: "hotjar.com", reach: 3, cookies: 6, tier: "shared" };
  const list = rosterList([row], [], {}, { "hotjar.com": { reach: 7, t: NOW } });
  assert.equal(list[0], row);
});

test("old, empty, unblocked entries are forgotten; blocked or present ones are kept", () => {
  const old = NOW - (KEEP_DAYS + 1) * DAY;
  const roster = { "gone.com": { reach: 9, t: old }, "blocked.com": { reach: 9, t: old }, "here.com": { reach: 9, t: old }, "recent.com": { reach: 9, t: NOW - DAY } };
  const { roster: next, changed } = prune(roster, [{ domain: "here.com" }], { block: ["blocked.com"] }, NOW);
  assert.deepEqual(Object.keys(next).sort(), ["blocked.com", "here.com", "recent.com"]);
  assert.equal(changed, true);
  assert.equal(prune(next, [{ domain: "here.com" }], { block: ["blocked.com"] }, NOW).changed, false);
});

test("rows keep the order they were shown in, whatever their state becomes", () => {
  const byReach = (a, b) => b.reach - a.reach;
  const list = [tracker("b.com", 5), tracker("a.com", 9), tracker("c.com", 1)];
  assert.deepEqual(stableOrder(list, [], byReach).map((x) => x.domain), ["a.com", "b.com", "c.com"]);
  // a.com was blocked and lost its reach: with the remembered order it does not move
  const after = [tracker("b.com", 5), { ...tracker("a.com", 0), cleared: true }, tracker("c.com", 1)];
  assert.deepEqual(stableOrder(after, ["a.com", "b.com", "c.com"], byReach).map((x) => x.domain), ["a.com", "b.com", "c.com"]);
});

test("a company that appears later is added at the end, and a vanished one leaves no gap", () => {
  const byReach = (a, b) => b.reach - a.reach;
  const list = [tracker("b.com", 5), tracker("new2.com", 2), tracker("new1.com", 30)];
  assert.deepEqual(stableOrder(list, ["a.com", "b.com"], byReach).map((x) => x.domain), ["b.com", "new1.com", "new2.com"]);
});

// ---- who counts as following you ----
import { isFollower } from "../js/roster.js";

test("a young browser still shows its followers: known ad companies count at any reach", () => {
  assert.equal(isFollower({ domain: "criteo.com", tier: "shared", reach: 3, adServing: true, visits: 0 }), true);
  assert.equal(isFollower({ domain: "www.googleadservices.com", tier: "first-party", reach: 1, adServing: true, visits: 0 }), true);
});

test("seen inside two or more sites you never visited it from counts", () => {
  assert.equal(isFollower({ domain: "scorecardresearch.com", tier: "shared", reach: 3, adServing: false, visits: 0 }), true);
  assert.equal(isFollower({ domain: "unknown-widget.example", tier: "shared", reach: 2, adServing: false, visits: 0 }), true);
});

test("a site you actually visit is not a follower just for being embedded elsewhere", () => {
  assert.equal(isFollower({ domain: "claude.ai", tier: "shared", reach: 2, adServing: false, visits: 5 }), false);
  assert.equal(isFollower({ domain: "youtube.com", tier: "shared", reach: 2, adServing: false, visits: 248 }), false);
});

test("wide reach always counts, and an ordinary first-party site never does", () => {
  assert.equal(isFollower({ domain: "big.com", tier: "tracker", reach: 9, adServing: false, visits: 40 }), true);
  assert.equal(isFollower({ domain: "nytimes.com", tier: "first-party", reach: 1, adServing: false, visits: 12 }), false);
  assert.equal(isFollower(undefined), false);
});

test("bot checks, consent banners and payments never count, however widely they are seen", () => {
  assert.equal(isFollower({ domain: "api.hcaptcha.com", tier: "shared", reach: 2, kind: "benign", visits: 0 }), false);
  assert.equal(isFollower({ domain: "cookielaw.org", tier: "tracker", reach: 40, kind: "benign", visits: 0 }), false);
});

test("an identity service or data broker counts even when seen on one site", () => {
  assert.equal(isFollower({ domain: "rlcdn.com", tier: "first-party", reach: 1, kind: "tracking", adServing: false, visits: 0 }), true);
  assert.equal(isFollower({ domain: "3lift.com", tier: "first-party", reach: 1, kind: "ads", adServing: true, visits: 0 }), true);
});

test("a tool one site installed is judged by reach, like any unknown", () => {
  assert.equal(isFollower({ domain: "hotjar.com", tier: "first-party", reach: 1, kind: "site-tool", visits: 0 }), false);
  assert.equal(isFollower({ domain: "hotjar.com", tier: "shared", reach: 3, kind: "site-tool", visits: 0 }), true);
});

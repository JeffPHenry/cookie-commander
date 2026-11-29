// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerOf, trustedOwner, isTrusted, trustedName, setTrust, splitTrusted } from "../js/trusted.js";
import { canDelete } from "../js/authguard.js";

const cookie = (domain, name = "x") => ({ domain, name, path: "/", secure: true });
const ALL = { block: [], autoPurge: [], protected: [], trusted: { google: "all" } };
const SERVICES = { ...ALL, trusted: { google: "services" } };
const NONE = { ...ALL, trusted: {} };

test("Google's services are recognised, subdomains and leading dots included", () => {
  for (const d of ["google.com", ".google.com", "mail.google.com", "youtube.com", "www.youtube.com", "i.ytimg.com",
    "rr3---sn-abc.googlevideo.com", "fonts.gstatic.com", "lh3.googleusercontent.com", "youtu.be", "gmail.com"]) {
    assert.deepEqual(ownerOf(d), { company: "google", part: "services" }, d);
  }
});

test("Google's country sites count as Google", () => {
  for (const d of ["google.de", "www.google.co.uk", "google.com.au", "google.co.jp"]) {
    assert.equal(ownerOf(d)?.part, "services", d);
  }
});

test("Google's ad network is a separate part, even under google.com", () => {
  for (const d of ["doubleclick.net", "ad.doubleclick.net", "googleadservices.com", "googlesyndication.com",
    "google-analytics.com", "www.googletagmanager.com", "adservice.google.com", "adservice.google.de"]) {
    assert.deepEqual(ownerOf(d), { company: "google", part: "ads" }, d);
  }
});

test("a google.<something> that is not a real Google country site is not Google", () => {
  // anyone can register these; trusting them would make a stranger's cookies unblockable
  for (const d of ["google.xyz", "google.vip", "google.cam", "www.google.xyz", "google.co.xx", "google.com.zz",
    "google.dev.evil.com", "google.de.evil.com", "google.co.uk.evil.example"]) {
    assert.equal(ownerOf(d), null, d);
  }
});

test("adservice only counts as Google's ad network on a real Google site", () => {
  for (const d of ["adservice.google.evil.com", "adservice.google.xyz", "adservice.google.", "x.adservice.google.evil.com",
    "adservice.google.com.evil.com", "notadservice.google.de.evil.com"]) {
    assert.equal(ownerOf(d), null, d);
  }
  assert.deepEqual(ownerOf("adservice.google.co.uk"), { company: "google", part: "ads" });
  assert.deepEqual(ownerOf("pagead.adservice.google.com"), { company: "google", part: "ads" });
  // a host merely beginning with "adservice" is still an ordinary Google subdomain
  assert.deepEqual(ownerOf("notadservice.google.de"), { company: "google", part: "services" });
});

test("lookalikes and other companies are not Google", () => {
  for (const d of ["notgoogle.com", "google.com.evil.example", "googleevil.com", "mygoogle.co.uk.example.com",
    "criteo.com", "facebook.com", "youtube.com.example.org", "", null, undefined]) {
    assert.equal(ownerOf(d), null, String(d));
  }
});

test("trust set to all covers services and ads", () => {
  assert.equal(isTrusted("youtube.com", ALL), true);
  assert.equal(isTrusted("doubleclick.net", ALL), true);
  assert.equal(trustedName("mail.google.com", ALL), "Google");
});

test("trust set to services leaves the ad network open to blocking", () => {
  assert.equal(isTrusted("youtube.com", SERVICES), true);
  assert.equal(isTrusted("doubleclick.net", SERVICES), false);
  assert.equal(isTrusted("adservice.google.com", SERVICES), false);
});

test("with no trust, or old rules that have no trusted key, nothing is trusted", () => {
  assert.equal(isTrusted("google.com", NONE), false);
  assert.equal(isTrusted("google.com", { block: [], protected: [] }), false);
  assert.equal(trustedOwner("google.com", undefined), null);
});

test("the rest of the web is never trusted", () => {
  for (const d of ["criteo.com", "taboola.com", "facebook.com", "nytimes.com"]) assert.equal(isTrusted(d, ALL), false, d);
});

test("the deletion gate refuses a trusted company's cookies, including ad cookies a block rule targets", () => {
  const rules = { ...ALL, block: ["google.com", "doubleclick.net"] };
  assert.equal(canDelete(cookie(".google.com", "NID"), rules).ok, false);
  assert.equal(canDelete(cookie(".doubleclick.net", "IDE"), rules).ok, false);
  assert.match(canDelete(cookie(".youtube.com", "PREF"), rules).reason, /Google/);
});

test("the deletion gate still lets everything else go", () => {
  const rules = { ...ALL, block: ["criteo.com"] };
  assert.equal(canDelete(cookie(".criteo.com", "uid"), rules).ok, true);
  assert.equal(canDelete(cookie(".doubleclick.net", "IDE"), { ...SERVICES, block: ["doubleclick.net"] }).ok, true);
});

test("an explicit override (sign-in repair) still works on a trusted company", () => {
  assert.equal(canDelete(cookie(".google.com", "SID"), ALL, { override: true }).ok, true);
});

test("turning trust on drops block and auto-purge rules it now covers, and says which", () => {
  const before = { block: ["google.com", "doubleclick.net", "criteo.com"], autoPurge: ["youtube.com", "taboola.com"], protected: ["chase.com"] };
  const { rules, removed } = setTrust(before, "google", "all");
  assert.deepEqual(rules.block, ["criteo.com"]);
  assert.deepEqual(rules.autoPurge, ["taboola.com"]);
  assert.deepEqual(rules.protected, ["chase.com"]);
  assert.deepEqual(rules.trusted, { google: "all" });
  assert.deepEqual(removed.map((r) => r.domain).sort(), ["doubleclick.net", "google.com", "youtube.com"]);
  assert.deepEqual(before.block, ["google.com", "doubleclick.net", "criteo.com"], "the original rules are not changed");
});

test("services-only trust keeps a block on the ad network", () => {
  const { rules, removed } = setTrust({ block: ["google.com", "doubleclick.net"], autoPurge: [], protected: [] }, "google", "services");
  assert.deepEqual(rules.block, ["doubleclick.net"]);
  assert.deepEqual(removed, [{ list: "block", domain: "google.com" }]);
});

test("turning trust off removes the key and touches no rules", () => {
  const { rules, removed } = setTrust({ ...ALL, block: ["criteo.com"] }, "google", null);
  assert.deepEqual(rules.trusted, {});
  assert.deepEqual(rules.block, ["criteo.com"]);
  assert.deepEqual(removed, []);
});

test("unknown companies and levels are refused", () => {
  assert.throws(() => setTrust(NONE, "acme", "all"));
  assert.throws(() => setTrust(NONE, "google", "everything"));
});

test("presets split what they may block from what a trusted company owns", () => {
  const { allowed, trusted } = splitTrusted(["doubleclick.net", "criteo.com", "googlesyndication.com", "taboola.com"], ALL);
  assert.deepEqual(allowed, ["criteo.com", "taboola.com"]);
  assert.deepEqual(trusted, ["doubleclick.net", "googlesyndication.com"]);
});

// ---- the whitelist ----
import { cleanDomain, isWhitelisted, whitelistSite, whitelistSuggestions } from "../js/trusted.js";

test("typed sites are cleaned to a bare domain", () => {
  assert.equal(cleanDomain("https://www.Chase.com/login?x=1"), "www.chase.com");
  assert.equal(cleanDomain(" .chase.com "), "chase.com");
  assert.equal(cleanDomain("localhost:3000"), "");
  assert.equal(cleanDomain("not a domain"), "");
  assert.equal(cleanDomain(""), "");
});

test("a whitelisted site covers its subdomains, and trusted companies count", () => {
  const rules = { protected: ["chase.com"], trusted: { google: "services" } };
  assert.equal(isWhitelisted("secure.chase.com", rules), true);
  assert.equal(isWhitelisted(".chase.com", rules), true);
  assert.equal(isWhitelisted("youtube.com", rules), true);
  assert.equal(isWhitelisted("notchase.com", rules), false);
  assert.equal(isWhitelisted("doubleclick.net", rules), false);
});

test("whitelisting a site drops rules that would have blocked or purged it", () => {
  const before = { block: ["chase.com", "ads.chase.com", "criteo.com"], autoPurge: ["chase.com"], protected: [] };
  const { rules, removed } = whitelistSite(before, "https://Chase.com/");
  assert.deepEqual(rules.protected, ["chase.com"]);
  assert.deepEqual(rules.block, ["criteo.com"]);
  assert.deepEqual(rules.autoPurge, []);
  assert.equal(removed.length, 3);
  assert.deepEqual(before.protected, [], "the original rules are not changed");
});

test("whitelisting twice does not duplicate, and junk is refused", () => {
  const once = whitelistSite({ protected: ["chase.com"] }, "chase.com").rules;
  assert.deepEqual(once.protected, ["chase.com"]);
  assert.throws(() => whitelistSite({ protected: [] }, "nope"));
});

test("a whitelisted site's cookies pass the deletion gate as untouchable", () => {
  const { rules } = whitelistSite({ block: ["chase.com"], autoPurge: [], protected: [] }, "chase.com");
  assert.equal(canDelete(cookie("secure.chase.com", "sid"), rules).ok, false);
});

test("suggestions are the sites you visit, most visited first, minus trackers and what is already handled", () => {
  const rows = [
    { domain: "netflix.com", visits: 400, tier: "first-party", adServing: false },
    { domain: "chase.com", visits: 390, tier: "first-party", adServing: false },
    { domain: "criteo.com", visits: 0, tier: "tracker", adServing: true },
    { domain: "youtube.com", visits: 900, tier: "shared", adServing: false },
    { domain: "taboola.com", visits: 5, tier: "tracker", adServing: true },
    { domain: "yelp.com", visits: 50, tier: "first-party", adServing: false },
    { domain: "blockedsite.com", visits: 70, tier: "first-party", adServing: false },
    { domain: "never.com", visits: 0, tier: "first-party", adServing: false },
  ];
  const rules = { protected: ["chase.com"], block: ["blockedsite.com"], trusted: { google: "all" } };
  assert.deepEqual(whitelistSuggestions(rows, rules), ["netflix.com", "yelp.com"]);
  // Google's own domains are offered through its switch, never as single suggestions.
  assert.deepEqual(whitelistSuggestions(rows, { protected: [], block: [] }, 2), ["netflix.com", "chase.com"]);
});

test("typing the www address whitelists the whole site and lifts a block on it", () => {
  const { rules, removed } = whitelistSite({ block: ["taboola.com"], autoPurge: [], protected: [] }, "https://www.taboola.com/");
  assert.deepEqual(rules.protected, ["taboola.com"]);
  assert.deepEqual(rules.block, []);
  assert.deepEqual(removed, [{ list: "block", domain: "taboola.com" }]);
});

// ---- undo ----
import { unwhitelistSite, unblockSite } from "../js/trusted.js";

test("taking a site off the whitelist removes the entry that covers it", () => {
  const r = unwhitelistSite({ protected: ["chase.com", "github.com"] }, "secure.chase.com");
  assert.equal(r.via, "site");
  assert.deepEqual(r.rules.protected, ["github.com"]);
  assert.deepEqual(r.removed, ["chase.com"]);
});

test("a site covered by a trusted company is not removed here", () => {
  const rules = { protected: ["chase.com"], trusted: { google: "all" } };
  const r = unwhitelistSite(rules, "youtube.com");
  assert.equal(r.via, "company");
  assert.deepEqual(r.rules, rules);
  assert.equal(unwhitelistSite(rules, "criteo.com").via, "none");
});

test("unblocking lifts the rule on the domain or its parent, and nothing else", () => {
  const r = unblockSite({ block: ["doubleclick.net", "criteo.com"] }, "ad.doubleclick.net");
  assert.deepEqual(r.rules.block, ["criteo.com"]);
  assert.deepEqual(r.removed, ["doubleclick.net"]);
  const same = { block: ["criteo.com"] };
  assert.equal(unblockSite(same, "taboola.com").rules, same);
});

// ---- many at once ----
import { blockMany, unblockMany } from "../js/trusted.js";

test("blocking a selection adds the new ones and leaves the whitelist alone", () => {
  const before = { block: ["taboola.com"], protected: ["chase.com"], trusted: { google: "services" } };
  const r = blockMany(before, ["criteo.com", "chase.com", "youtube.com", "taboola.com", "ads.taboola.com", "criteo.com", "doubleclick.net"]);
  assert.deepEqual(r.added, ["criteo.com", "doubleclick.net"]);
  assert.deepEqual(r.skipped, ["chase.com", "youtube.com"]);
  assert.deepEqual(r.already, ["taboola.com", "ads.taboola.com"]);
  assert.deepEqual(r.rules.block, ["taboola.com", "criteo.com", "doubleclick.net"]);
  assert.deepEqual(before.block, ["taboola.com"], "the original rules are not changed");
});

test("selecting everything can never block a whitelisted site", () => {
  const rules = { block: [], protected: ["chase.com", "github.com"], trusted: { google: "all" } };
  const r = blockMany(rules, ["chase.com", "secure.chase.com", "github.com", "google.com", "doubleclick.net"]);
  assert.deepEqual(r.added, []);
  assert.equal(r.skipped.length, 5);
  assert.deepEqual(r.rules.block, []);
});

test("unblocking a selection lifts each rule once", () => {
  const r = unblockMany({ block: ["criteo.com", "taboola.com", "adnxs.com"] }, ["criteo.com", "ads.taboola.com", "nothing.com", "criteo.com"]);
  assert.deepEqual(r.rules.block, ["adnxs.com"]);
  assert.deepEqual(r.removed.sort(), ["criteo.com", "taboola.com"]);
});

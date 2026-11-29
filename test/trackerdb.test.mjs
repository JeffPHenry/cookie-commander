// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { lookup, kindOf, isAdServing, cookieSignature, carriedBy, isKnownCookie, dbSize } from "../js/trackerdb.js";
import { ORGS, FIRST_PARTY_SIGNATURES } from "../js/orgs.js";

const row = (domain, tier = "shared") => ({ domain, tier, reach: 2 });

test("the obvious ad companies are named, on their own domains and their odd ones", () => {
  const want = { "3lift.com": "TripleLift", "tlx.3lift.com": "TripleLift", "prebid.a-mo.net": "AMX RTB (AdaptMX)",
    "a-mx.com": "AMX RTB (AdaptMX)", "contextweb.com": "PulsePoint", "casalemedia.com": "Index Exchange",
    "adsrvr.org": "The Trade Desk", "creativecdn.com": "RTB House", "bidr.io": "Beeswax (FreeWheel)", "360yield.com": "Improve Digital" };
  for (const [d, name] of Object.entries(want)) {
    assert.equal(lookup(row(d)).name, name, d);
    assert.equal(isAdServing(d), true, d);
    assert.equal(kindOf(d), "ads", d);
  }
});

test("identity services and data brokers are tracking, not ad-serving", () => {
  for (const d of ["rlcdn.com", "id5-sync.com", "crwdcntrl.net", "scorecardresearch.com", "ml314.com", "tapad.com"]) {
    assert.equal(kindOf(d), "tracking", d);
    assert.equal(isAdServing(d), false, d);
  }
});

test("consent banners, bot checks and payments are benign", () => {
  for (const d of ["api.hcaptcha.com", "cookielaw.org", "challenges.cloudflare.com", "js.stripe.com", "consensu.org"]) {
    assert.equal(kindOf(d), "benign", d);
  }
});

test("sites people also visit on purpose are platforms, and their ad arms are ads", () => {
  assert.equal(kindOf("google.com"), "platform");
  assert.equal(kindOf("www.facebook.com"), "platform");
  assert.equal(kindOf("bing.com"), "platform");
  assert.equal(kindOf("bat.bing.com"), "ads", "the more specific host wins");
  assert.equal(kindOf("doubleclick.net"), "ads");
});

test("an unknown domain is unknown, and a lookalike does not inherit a profile", () => {
  assert.equal(kindOf("claude.ai"), null);
  assert.equal(lookup(row("claude.ai")).known, false);
  assert.equal(lookup(row("not3lift.com")).known, false);
  assert.equal(lookup(row("3lift.com.evil.example")).known, false);
  assert.equal(kindOf(""), null);
  assert.equal(kindOf(undefined), null);
});

test("first-party tracker cookies are recognised by name, wildcards included", () => {
  assert.equal(cookieSignature("_ga").org, "Google Analytics");
  assert.equal(cookieSignature("_ga_ABC123XYZ").org, "Google Analytics");
  assert.equal(cookieSignature("_fbp").org, "Meta (Facebook)");
  assert.equal(cookieSignature("_hjSessionUser_1234567").org, "Hotjar");
  assert.equal(cookieSignature("mp_0a1b2c_mixpanel").org, "Mixpanel");
  assert.equal(cookieSignature("AMCV_1234%40AdobeOrg").org, "Adobe Analytics");
  assert.equal(cookieSignature("_pk_id.3.1fff").org, "Matomo");
});

test("ordinary cookie names are not mistaken for trackers", () => {
  // "_ga_" and "mp__mixpanel" have nothing where the wildcard goes, so they are not matches
  for (const n of ["session", "csrf", "_gat_", "_ga_", "ga", "_g", "theme", "mp__mixpanel", "", null, undefined]) {
    assert.equal(cookieSignature(n), null, String(n));
  }
  assert.equal(cookieSignature("session"), null);
  assert.equal(cookieSignature("_ga_"), null);
  assert.equal(cookieSignature("mp__mixpanel"), null);
});

test("a site's cookie names say which trackers it carries", () => {
  const got = carriedBy(["_ga", "_gid", "_ga_X1", "_fbp", "session", "hubspotutk", "__hstc", "_ga"]);
  assert.deepEqual(got, [
    { org: "Google Analytics", names: ["_ga", "_ga_X1", "_gid"] },
    { org: "HubSpot", names: ["__hstc", "hubspotutk"] },
    { org: "Meta (Facebook)", names: ["_fbp"] },
  ]);
  assert.deepEqual(carriedBy(["session", "theme"]), []);
  assert.deepEqual(carriedBy(), []);
});

test("a company's own cookie names are recognised on its domains", () => {
  assert.equal(isKnownCookie("tlx.3lift.com", "tluid"), true);
  assert.equal(isKnownCookie("ib.adnxs.com", "uuid2"), true);
  assert.equal(isKnownCookie("doubleclick.net", "IDE"), true);
  assert.equal(isKnownCookie("doubleclick.net", "something_else"), false);
  assert.equal(isKnownCookie("unknown.example", "IDE"), false);
});

test("the data file is well formed: no domain listed twice, every entry complete", () => {
  const seen = new Map();
  for (const [name, cat, desc, domains, cookies] of ORGS) {
    assert.ok(name && cat && desc && desc.length >= 12, `incomplete: ${name}`);
    assert.ok(Array.isArray(domains) && domains.length, `no domains: ${name}`);
    assert.ok(Array.isArray(cookies), `cookies must be a list: ${name}`);
    for (const d of domains) {
      assert.match(d, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, `bad domain ${d}`);
      assert.equal(seen.has(d), false, `${d} is under both ${name} and ${seen.get(d)}`);
      seen.set(d, name);
    }
    for (const c of cookies) assert.ok((c.match(/\*/g) ?? []).length <= 1, `one wildcard at most: ${c}`);
  }
  for (const [pattern, org, what] of FIRST_PARTY_SIGNATURES) {
    assert.ok(pattern && org && what, `incomplete signature: ${pattern}`);
    assert.ok((pattern.match(/\*/g) ?? []).length <= 1, `one wildcard at most: ${pattern}`);
  }
  const size = dbSize();
  assert.ok(size.organizations >= 150 && size.domains >= 300 && size.signatures >= 90);
});

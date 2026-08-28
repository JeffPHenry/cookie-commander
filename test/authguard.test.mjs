// Run with: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { canDelete, isAuthCookie, authCookiesFor, authProviders } from "../js/authguard.js";

const RULES = {
  block: ["google.com"],
  protected: ["chase.com"],
};
const cookie = (domain, name) => ({ domain, name, path: "/", secure: true });

test("session cookies survive a block rule on their own domain", () => {
  for (const name of ["SID", "HSID", "SSID", "APISID", "SAPISID", "LSID"]) {
    const r = canDelete(cookie(".google.com", name), RULES);
    assert.equal(r.ok, false, `${name} should be protected`);
  }
});

test("tracking cookies on the same domain stay killable", () => {
  assert.equal(canDelete(cookie(".google.com", "NID"), RULES).ok, true);
  assert.equal(canDelete(cookie(".google.com", "AEC"), RULES).ok, true);
  assert.equal(canDelete(cookie(".doubleclick.net", "IDE"), RULES).ok, true);
});

test("wildcard names match Chrome's __Secure-/__Host- prefixes", () => {
  for (const name of ["__Secure-1PSID", "__Secure-3PSID", "__Secure-1PSIDTS", "__Host-1PLSID"]) {
    assert.equal(isAuthCookie(cookie(".google.com", name)), true, name);
  }
  // the wildcard must not swallow unrelated __Secure- cookies
  assert.equal(isAuthCookie(cookie(".google.com", "__Secure-BUCKET")), false);
  assert.equal(isAuthCookie(cookie(".google.com", "__Secure-STRP")), false);
});

test("auth names are scoped to their provider's domain", () => {
  // "SID" is a Google session cookie, but means nothing on a random tracker
  assert.equal(isAuthCookie(cookie(".adnxs.com", "SID")), false);
  assert.equal(canDelete(cookie(".adnxs.com", "SID"), RULES).ok, true);
});

test("subdomains inherit provider protection", () => {
  assert.equal(isAuthCookie(cookie("accounts.google.com", "ACCOUNT_CHOOSER")), true);
  assert.equal(isAuthCookie(cookie("mail.google.com", "OSID")), true);
});

test("protected-list domains are refused wholesale", () => {
  assert.equal(canDelete(cookie(".chase.com", "anything"), RULES).ok, false);
  assert.equal(canDelete(cookie("secure.chase.com", "JSESSIONID"), RULES).ok, false);
});

test("override reverses both protections — repair's only privilege", () => {
  assert.equal(canDelete(cookie(".google.com", "SID"), RULES, { override: true }).ok, true);
  assert.equal(canDelete(cookie(".chase.com", "x"), RULES, { override: true }).ok, true);
});

test("protectAuth:false opts out, protected list still holds", () => {
  const off = { ...RULES, protectAuth: false };
  assert.equal(canDelete(cookie(".google.com", "SID"), off).ok, true);
  assert.equal(canDelete(cookie(".chase.com", "x"), off).ok, false);
});

test("refusals carry a user-facing reason", () => {
  const r = canDelete(cookie(".google.com", "SID"), RULES);
  assert.match(r.reason, /sign-in cookie/);
});

test("authCookiesFor selects only that provider's session cookies", () => {
  const jar = [
    cookie(".google.com", "SID"),
    cookie(".google.com", "NID"),
    cookie("accounts.google.com", "ACCOUNT_CHOOSER"),
    cookie(".github.com", "user_session"),
  ];
  const picked = authCookiesFor(jar, "google.com").map((c) => c.name).sort();
  assert.deepEqual(picked, ["ACCOUNT_CHOOSER", "SID"]);
});

test("every provider key is usable by the repair dropdown", () => {
  const providers = authProviders();
  assert.ok(providers.includes("google.com"));
  for (const p of providers) {
    assert.ok(p.includes("."), `${p} should be a domain suffix`);
  }
});

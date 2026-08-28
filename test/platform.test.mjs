// Run with: node --test
// Verifies the Safari degradation path: with no history/notifications APIs the
// extension must return empty data and skip listeners instead of throwing.
import { test } from "node:test";
import assert from "node:assert/strict";

// platform.js snapshots capabilities at import time, so each scenario needs a
// fresh module instance — a cache-busting query string gives us that.
async function loadWith(stub) {
  globalThis.browser = undefined;
  globalThis.chrome = stub;
  return import(`../js/platform.js?case=${Math.random().toString(36).slice(2)}`);
}

const CHROME_LIKE = {
  history: { search: async () => ([
    { url: "https://news.ycombinator.com/x", visitCount: 3, lastVisitTime: 1000 },
    { url: "https://news.ycombinator.com/y", visitCount: 2, lastVisitTime: 5000 },
    { url: "not a url", visitCount: 9 },
  ]) },
  notifications: {
    created: [],
    create(id, opts) { this.created.push({ id, opts }); },
    clear() {},
    onClicked: { addListener() {} },
    onButtonClicked: { addListener() {} },
  },
};

const SAFARI_LIKE = { cookies: {}, storage: {} }; // no history, no notifications

test("chromium-like: history aggregates per host", async () => {
  const p = await loadWith(structuredClone_(CHROME_LIKE));
  assert.equal(p.HAS.history, true);
  const map = await p.historyByHost();
  const hn = map.get("news.ycombinator.com");
  assert.equal(hn.visits, 5);
  assert.equal(hn.lastVisit, 5000);
});

test("safari-like: history missing returns empty map, does not throw", async () => {
  const p = await loadWith(SAFARI_LIKE);
  assert.equal(p.HAS.history, false);
  const map = await p.historyByHost();
  assert.equal(map.size, 0);
});

test("safari-like: notify() reports failure instead of throwing", async () => {
  const p = await loadWith(SAFARI_LIKE);
  assert.equal(p.HAS.notifications, false);
  assert.equal(p.notify("id", { title: "x" }), false);
  p.clearNotification("id");            // must be a no-op, not a crash
  p.onNotification({ clicked() {}, buttonClicked() {} });
});

test("chromium-like: notify() fires and keeps buttons", async () => {
  const stub = structuredClone_(CHROME_LIKE);
  const p = await loadWith(stub);
  assert.equal(p.notify("cc|x|d", { title: "t", buttons: [{ title: "b" }] }), true);
  assert.equal(stub.notifications.created.length, 1);
  assert.ok(stub.notifications.created[0].opts.buttons);
});

test("buttons are stripped when the platform lacks onButtonClicked", async () => {
  const stub = structuredClone_(CHROME_LIKE);
  delete stub.notifications.onButtonClicked;
  const p = await loadWith(stub);
  assert.equal(p.HAS.notificationButtons, false);
  p.notify("cc|x|d", { title: "t", buttons: [{ title: "b" }] });
  assert.equal(stub.notifications.created[0].opts.buttons, undefined);
});

test("malformed history URLs are skipped, not fatal", async () => {
  const p = await loadWith(structuredClone_(CHROME_LIKE));
  const map = await p.historyByHost();
  assert.equal(map.size, 1); // the "not a url" entry is dropped
});

// structuredClone can't copy functions; hand-roll a shallow clone per test.
function structuredClone_(o) {
  return {
    history: o.history && { ...o.history },
    notifications: o.notifications && { ...o.notifications, created: [] },
  };
}

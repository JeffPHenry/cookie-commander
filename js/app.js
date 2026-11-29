// App shell: tabs, overview, explore table, visualizations, rules. Editor lives in editor.js.

import { loadEverything, saveRules, fmtAgo, fmtExpiry, isProtected, isBlocked, blockedChip, removeCookie, logDeletions } from "./data.js";
import { lookup, kindOf, carriedBy, isKnownCookie, cookieSignature, dbSize } from "./trackerdb.js";
import { canDelete, authCookiesFor, authProviders } from "./authguard.js";
import { COMPANIES, ownerOf, blockMany, unblockMany, isTrusted, trustedName, setTrust, isWhitelisted, whitelistSite, whitelistSuggestions, cleanDomain, unwhitelistSite, unblockSite } from "./trusted.js";
import { HAS, platform } from "./platform.js";
import { remember, prune, rosterList, stableOrder, isFollower } from "./roster.js";
import { drawTreemap, drawGraph, drawHeatmap, drawKills, stopViz, setBlockContext } from "./viz.js";
import { initEditor, renderEditor, initForm, bulkDeleteRows } from "./editor.js";

const state = {
  rows: [], cookies: [], activity: {}, rules: { block: [], autoPurge: [], protected: [] },
  blockStats: {}, deleteLog: [],
  refresh, toast,
};

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

// ---- toast & tooltip ----
let toastTimer;
function toast(msg, err = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast" + (err ? " err" : "");
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
}

function showTip(row, cx, cy) {
  const tip = $("tooltip");
  if (!row) { tip.hidden = true; return; }
  if (row.killDay) {
    tip.innerHTML = `<div class="tt-title">${row.day.toLocaleDateString()}</div>
      <div>${row.total.toLocaleString()} cookies killed on arrival</div>
      <div class="tt-dim">across all block rules</div>`;
  } else if (row.heatCell) {
    tip.innerHTML = `<div class="tt-title">${esc(row.domain)}</div>
      <div>${row.n} cookie writes</div>
      <div class="tt-dim">${row.day.toLocaleDateString()}</div>`;
  } else if (row.siteNode) {
    tip.innerHTML = `<div class="tt-title">${esc(row.domain)}</div>
      <div class="tt-dim">site you visited — ${row.trackers} of these trackers were on it</div>`;
  } else {
    const blk = isBlocked(row.domain, state.rules);
    tip.innerHTML = `<div class="tt-title">${esc(row.domain)}${blk ? ' <span class="chip blk">✕ blocked</span>' : ""}</div>
      <div>${row.cookies} cookies · seen on ${row.reach} site${row.reach > 1 ? "s" : ""}</div>
      <div class="tt-dim">${row.visits ? row.visits + " visits · " : ""}${row.sameSiteNone} sendable cross-site</div>`;
  }
  tip.hidden = false;
  const pad = 14;
  tip.style.left = Math.min(cx + pad, innerWidth - tip.offsetWidth - 10) + "px";
  tip.style.top = Math.min(cy + pad, innerHeight - tip.offsetHeight - 10) + "px";
}

// ---- tabs ----
document.querySelectorAll(".tab").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((o) => {
      o.classList.toggle("active", o === b);
      o.setAttribute("aria-selected", String(o === b));
    });
    document.querySelectorAll(".panel").forEach((p) => {
      const on = p.id === "panel-" + b.dataset.tab;
      p.hidden = !on;
      p.classList.toggle("active", on);
    });
    if (b.dataset.tab === "visualize") renderViz();
    if (b.dataset.tab === "editor") renderEditor();
    saveUI();
  });
});

$("refresh").addEventListener("click", refresh);

// ---- overview ----
function renderOverview() {
  const r = state.rows;
  const total = r.reduce((a, x) => a + x.cookies, 0);
  const trackers = r.filter(isFollower); // who is following you: see isFollower in roster.js
  const expired = r.reduce((a, x) => a + x.expired, 0);
  const xsite = r.reduce((a, x) => a + x.sameSiteNone, 0);
  const top = [...trackers].sort((a, b) => b.reach - a.reach)[0];

  state.topTracker = top?.domain ?? null;
  const tiles = [
    { key: "total", n: total, k: "cookies stored", sub: r.length + " domains", flag: false },
    { key: "trackers", n: trackers.length, k: "trackers following you", sub: trackers.reduce((a, x) => a + x.cookies, 0) + " cookies", flag: true },
    { key: "expired", n: expired, k: "expired, still stored", sub: "safe to delete", flag: false },
    { key: "xsite", n: xsite, k: "sent to other sites", sub: "cookies any site can trigger", flag: true },
    { key: "reach", n: top?.reach ?? 0, k: "sites the top tracker sees", sub: top?.domain ?? "—", flag: true },
    { key: "blocked", n: killTotal(), k: "cookies blocked", sub: "killed on arrival", flag: killTotal() > 0 },
  ];
  renderVerdict(trackers, top);
  renderHome(trackers);
  $("ov-tiles").innerHTML = tiles.map((t) => `
    <div class="tile${t.flag ? " flag" : ""}" data-tile="${t.key}" role="button" tabindex="0" title="click to open">
      <button class="tile-menu" data-menu="${t.key}" title="actions" aria-label="actions for ${esc(t.k)}">⋮</button>
      <div class="n">${t.n.toLocaleString()}</div>
      <div class="k">${esc(t.k)}</div>
      <div class="sub">${esc(String(t.sub))}</div>
    </div>`).join("");

  ranked("ov-viewed", [...r].sort((a, b) => b.visits - a.visits).filter((x) => x.visits).slice(0, 10),
    (x) => x.visits.toLocaleString() + " visits",
    HAS.history
      ? "No browsing history matched your cookies yet."
      : "Browsing history isn't available in this browser, so visit counts stay empty. Everything else works — the cookie side needs no history.");
  ranked("ov-active", [...r].sort((a, b) => b.writes24h - a.writes24h).filter((x) => x.writes24h).slice(0, 10),
    (x) => x.writes24h + " writes", "No cookie writes seen yet — this fills as you browse.");
  ranked("ov-recent", [...r].filter((x) => x.lastWrite).sort((a, b) => b.lastWrite - a.lastWrite).slice(0, 10),
    (x) => fmtAgo(x.lastWrite), "Nothing yet — the live log starts at install.");

  const el = $("ov-trackers");
  const tr = [...trackers].sort((a, b) => b.reach - a.reach).slice(0, 12);
  const maxReach = tr[0]?.reach ?? 1;
  el.innerHTML = tr.map((x, i) => `
    <li>
      <span class="rk">${i + 1}</span>
      <span class="dm lnk" data-d="${esc(x.domain)}">${esc(x.domain)}</span>
      ${blockedChip(x.domain, state.rules, state.blockStats)}
      <span class="bar-track"><span class="bar" style="width:${(x.reach / maxReach) * 100}%"></span></span>
      <span class="val">${x.reach} sites · ${x.cookies} cookies</span>
    </li>`).join("") || '<p class="empty">No trackers found. Nice.</p>';
}

// The one-line answer at the top of the overview: how bad is it, and what to do.
function renderVerdict(trackers, top) {
  const box = $("ov-verdict");
  if (!box) return;
  const open = trackers.filter((x) => !isBlocked(x.domain, state.rules) && !isWhitelisted(x.domain, state.rules));
  const blockedN = (state.rules.block ?? []).length;
  const listed = (state.rules.protected ?? []).length + Object.keys(state.rules.trusted ?? {}).length;
  const good = open.length === 0;
  // Jeff, 2026-11-29: no headline block above the table. The counts and the two
  // buttons live in the table's top row instead (see renderHome).
  box.hidden = true;
  box.innerHTML = "";
  state.homeListed = listed;
}

// Home stays short: three doors into the detailed pages, and the five worst trackers.
function renderHome(trackers) {
  const listed = state.rows.filter((x) => isWhitelisted(x.domain, state.rules)).length;
  const named = (state.rules.protected ?? []).length + Object.keys(state.rules.trusted ?? {}).length;
  const cards = [
    { go: "trackers", n: trackers.length, k: trackers.length === 1 ? "tracker" : "trackers", sub: "Every domain, with a button for each action", cta: "" },
    { go: "whitelist", n: named, k: "whitelisted", sub: named ? "Sites and companies that are never blocked" : "Protect the sites you rely on", cta: "" },
    { go: "blocking", n: killTotal(), k: "cookies blocked", sub: "The block list, and what it has stopped", cta: "" },
  ];
  $("ov-cards").innerHTML = cards.map((c) => `
    <button class="door" data-go="${c.go}"><b>${c.n.toLocaleString()} ${esc(c.k)}</b><span>${esc(c.sub)}</span></button>`).join("");

  // Every tracker gets exactly one control: a switch, and a row never leaves the list.
  // The roster remembers every company shown, so one that is blocked (its cookies are
  // deleted) and then unblocked (its rule is gone) is still here to be switched again.
  const noted = remember(state.roster, trackers);
  const kept = prune(noted.roster, state.rows, state.rules);
  state.roster = kept.roster;
  if (noted.changed || kept.changed) chrome.storage.local.set({ roster: state.roster });
  const info = (x) => {
    const w = lookup(x);
    const blocked = isBlocked(x.domain, state.rules);
    return { name: (w.known ? w.name : x.domain).toLowerCase(), what: (w.known ? w.cat : "~").toLowerCase(),
      status: blocked ? 2 : isWhitelisted(x.domain, state.rules) ? 1 : 0 };
  };
  const dir = homeSort.dir === "asc" ? 1 : -1;
  const cmp = (a, b) => {
    const A = info(a), B = info(b);
    const v = homeSort.k === "name" ? A.name.localeCompare(B.name)
      : homeSort.k === "what" ? A.what.localeCompare(B.what)
      : homeSort.k === "status" ? A.status - B.status
      : a.reach - b.reach;
    return v * dir || b.reach - a.reach || a.domain.localeCompare(b.domain);
  };
  // Rows hold their place when a switch is flipped; only clicking a column re-sorts them.
  // No cap on length: cutting the list at 80 hid the unblocked rows at the bottom, so the
  // count said "0 following you" while "Block all 2" still had two to block.
  // A remembered company the database now knows to be harmless (a bot check, a consent
  // banner) drops off unless it is blocked, when it stays so it can be unblocked.
  const list = stableOrder(rosterList(state.rows, trackers, state.rules, state.roster), homeOrder, cmp)
    .filter((x) => kindOf(x.domain) !== "benign" || isBlocked(x.domain, state.rules));
  homeOrder = list.map((x) => x.domain);
  // Blocked or not has to be unmistakable, so every row says it five ways: the group it
  // sits in, the dot on its left, the word beside the switch, the switch itself, and
  // (when blocked) the dimmed, struck-through name.
  const row = (x) => {
    const who = lookup(x);
    const blocked = isBlocked(x.domain, state.rules);
    const allowed = !blocked && isWhitelisted(x.domain, state.rules);
    const name = who.known ? who.name : x.domain;
    const what = who.known ? who.cat : "Unknown company";
    const reach = x.reach ? `${x.reach} site${x.reach === 1 ? "" : "s"}` : "none now";
    // No cookies and no rule: it is not following you this minute, but nothing stops it.
    const idle = x.cleared && !blocked && !allowed;
    const isOpen = openRows.has(x.domain);
    return `<tr class="rw ${blocked ? "blocked" : allowed ? "allowed" : "following"}${isOpen ? " open" : ""}${picked.home.has(x.domain) ? " picked" : ""}" data-d="${esc(x.domain)}">
      <td class="pick-cell">${pickBox("home", x.domain, name)}</td>
      <td class="rw-co"><button class="rw-exp" aria-expanded="${isOpen}" aria-label="${isOpen ? "Hide" : "Show"} details for ${esc(name)}"><span class="rw-chev" aria-hidden="true"></span><span class="rw-dot" aria-hidden="true"></span><span class="rw-name">${esc(name)}</span></button></td>
      <td class="rw-what">${esc(what)}${blocked && kindOf(x.domain) === "benign" ? `<span class="rw-warn">Not a tracker. Blocking it can break the sites that use it.</span>` : ""}</td>
      <td class="rw-reach num">${reach}</td>
      <td class="rw-state"><span class="state-tag">${blocked ? "Blocked" : allowed ? "Whitelisted" : idle ? "Not blocked" : "Following you"}</span></td>
      <td class="rw-sw"><input type="checkbox" class="sw stop" data-d="${esc(x.domain)}" ${blocked ? "checked" : ""} ${allowed ? "disabled" : ""}
        aria-label="${blocked ? `${esc(name)} is blocked. Switch off to allow it again` : allowed ? `${esc(name)} is on your whitelist` : `${esc(name)} is following you. Switch on to block it`}" /></td>
    </tr>${isOpen ? detailRow(x, who) : ""}`;
  };
  shown.home = list.map((x) => x.domain);
  for (const d of [...picked.home]) if (!shown.home.includes(d)) picked.home.delete(d);
  const nBlocked = list.filter((x) => isBlocked(x.domain, state.rules)).length;
  const followingNow = list.filter((x) => !x.cleared && !isBlocked(x.domain, state.rules) && !isWhitelisted(x.domain, state.rules));
  const nFollowing = followingNow.length;
  state.homeOpen = nFollowing;
  $("ov-worst").innerHTML = list.length
    ? `<table class="grid">
        <thead>
          <tr class="rs-head"><th colspan="6"><span class="tally following">${nFollowing} following you</span><span class="tally blocked">${nBlocked} blocked</span><span class="tally-acts">${state.homeOpen ? `<button class="btn accent sm" id="vd-block">Block ${state.homeOpen === 1 ? "it" : "all " + state.homeOpen}</button>` : ""}<button class="btn sm" id="vd-whitelist">${state.homeListed ? "Edit whitelist" : "Add sites to the whitelist"}</button></span></th></tr>
          <tr class="rs-head rs-bulk"><th colspan="6">${bulkBar("home")}</th></tr>
          <tr class="sortable"><th class="pick-cell">${pickAllBox("home")}</th>${[["name", "Company", ""], ["what", "What it is", ""], ["reach", "Sees you on", "num"], ["status", "Status", ""], ["status", "Block", ""]]
            .map(([k, label, cls], i) => `<th scope="col" class="${cls}" data-k="${k}" ${homeSort.k === k && (k !== "status" || i === homeSort.col) ? `data-dir="${homeSort.dir}" aria-sort="${homeSort.dir === "asc" ? "ascending" : "descending"}"` : ""} data-col="${i}" tabindex="0" aria-label="${label}, sortable">${label}</th>`).join("")}</tr>
        </thead>
        <tbody>${list.map(row).join("")}</tbody>
      </table>`
    : `<p class="empty">Nobody is following you that we can see. Browse for a while and check back.</p>`;
  // "Block all N" blocks the N rows counted above, through the same path as ticking them.
  $("vd-block")?.addEventListener("click", () => {
    picked.home.clear();
    followingNow.forEach((x) => picked.home.add(x.domain));
    bulk("home", "delete");
  });
  $("vd-whitelist")?.addEventListener("click", () => { switchTab("rules"); showRulesSec("whitelist"); });
}

$("ov-cards").addEventListener("click", (e) => {
  const c = e.target.closest(".door");
  if (!c) return;
  if (c.dataset.go === "trackers") gotoExplore("tracker", "reach");
  else { switchTab("rules"); showRulesSec(c.dataset.go); }
});
// The one switch: on stops that company, off lets it back.
// The trackers whose cookies sit on a site's own domain (_ga is Google Analytics, _fbp is
// Meta). Worked out once per row from cookie names; values are never looked at.
function carried(r) {
  if (!r._carried) r._carried = carriedBy((r.list ?? []).map((c) => c.name));
  return r._carried;
}
function carriedLine(r, max = 3) {
  const c = carried(r);
  if (!c.length) return "";
  const names = c.slice(0, max).map((x) => x.org);
  return `Carries ${names.join(", ")}${c.length > max ? ` and ${c.length - max} more` : ""}`;
}

// ---- tick several, then act on them all ----
const picked = { home: new Set(), domains: new Set() }; // ticked domains, per table
let shown = { home: [], domains: [] };                  // the domains each table is showing, for "select all"

// The bar is always there, so ticking a box never shifts the table. With nothing
// ticked it reads "0 selected" and its buttons are switched off.
function bulkBar(scope) {
  const n = picked[scope].size;
  const off = n ? "" : "disabled";
  return `<span class="bulk${n ? "" : " idle"}" data-scope="${scope}">
    <b>${n} selected</b>
    <button class="btn sm" data-bulk="block" ${off}>Block</button>
    <button class="btn sm" data-bulk="delete" ${off}>Block and delete</button>
    <button class="btn sm" data-bulk="unblock" ${off}>Unblock</button>
    <button class="btn ghost sm" data-bulk="clear" ${off}>Clear</button>
  </span>`;
}
const pickBox = (scope, d, label) =>
  `<input type="checkbox" class="pick" data-scope="${scope}" data-d="${esc(d)}" ${picked[scope].has(d) ? "checked" : ""} aria-label="Select ${esc(label)}" />`;
function pickAllBox(scope) {
  const all = shown[scope];
  const n = all.filter((d) => picked[scope].has(d)).length;
  return `<input type="checkbox" class="pick-all" data-scope="${scope}" ${all.length && n === all.length ? "checked" : ""} data-some="${n > 0 && n < all.length}" aria-label="Select all ${all.length}" />`;
}
function rerender(scope) { if (scope === "home") renderOverview(); else renderExplore(); }

async function bulk(scope, act) {
  const domains = [...picked[scope]];
  if (act === "clear" || !domains.length) { picked[scope].clear(); rerender(scope); return; }
  if (act === "unblock") {
    const r = unblockMany(state.rules, domains);
    if (!r.removed.length) { toast("None of those are blocked."); return; }
    state.rules = r.rules;
    await saveRules(state.rules);
    picked[scope].clear();
    renderRules();
    toast(`Unblocked ${r.removed.length}. ${r.removed.length === 1 ? "It" : "They"} can follow you again.`);
    refresh();
    return;
  }
  const r = blockMany(state.rules, domains);
  const targets = [...r.added, ...r.already];
  if (!targets.length) { toast(`Nothing to block: ${r.skipped.length === 1 ? "that one is" : "all " + r.skipped.length + " are"} on your whitelist.`, true); return; }
  const wipe = act === "delete";
  if (wipe && !confirm(`Block ${targets.length} and delete ${targets.length === 1 ? "its" : "their"} cookies?\n\nDeleted cookies can't be brought back.` +
      (r.skipped.length ? `\n\n${r.skipped.length} on your whitelist will be left alone.` : ""))) return;
  state.rules = r.rules;
  await saveRules(state.rules);
  const res = wipe ? await purgeForRules(targets) : null;
  picked[scope].clear();
  renderRules();
  const skipped = r.skipped.length ? ` Left ${r.skipped.length} on your whitelist alone.` : "";
  toast(wipe
    ? `Blocked ${targets.length} and deleted ${res.removed.toLocaleString()} cookie${res.removed === 1 ? "" : "s"}.${skipped}`
    : `Blocked ${targets.length}. Their cookies were kept; new ones die on arrival.${skipped}`);
  refresh();
}

// One listener for both tables: ticks, select-all and the bar's buttons.
document.addEventListener("change", (e) => {
  const one = e.target.closest("input.pick");
  if (one) {
    const set = picked[one.dataset.scope];
    one.checked ? set.add(one.dataset.d) : set.delete(one.dataset.d);
    rerender(one.dataset.scope);
    return;
  }
  const all = e.target.closest("input.pick-all");
  if (all) {
    const scope = all.dataset.scope;
    if (all.checked) shown[scope].forEach((d) => picked[scope].add(d)); else shown[scope].forEach((d) => picked[scope].delete(d));
    rerender(scope);
  }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-bulk]");
  if (b) { e.stopPropagation(); bulk(b.closest(".bulk").dataset.scope, b.dataset.bulk); }
});

// ---- a company's details, dropped open under its row ----
const openRows = new Set(); // domains whose details are showing; survives re-renders
let homeOrder = [];          // the order last shown, so rows hold their place when a switch is flipped
let homeSort = { k: "reach", dir: "desc", col: 2 }; // which column the list was last sorted by

function detailRow(x, who) {
  const kills = state.blockStats[x.domain]?.n ?? 0;
  const listed = isWhitelisted(x.domain, state.rules);
  const blocked = isBlocked(x.domain, state.rules);
  const stat = (n, k) => `<td><b>${esc(String(n))}</b><span>${esc(k)}</span></td>`;
  const stats = x.cleared
    ? `<tr>${stat(0, "cookies stored now")}${stat(kills.toLocaleString(), "cookies killed on arrival")}${stat(blocked ? "Yes" : "No", "blocked")}${stat("None", "left to delete")}</tr>`
    : `<tr>${stat(x.cookies.toLocaleString(), "cookies stored")}${stat(x.reach, "sites it sees you on")}${stat(x.sameSiteNone, "sent to other sites")}${stat(x.expired, "expired, still stored")}</tr>
       <tr>${stat(x.visits ? x.visits.toLocaleString() : "Never", "times you visited it")}${stat(fmtAgo(x.lastVisit), "your last visit")}${stat(x.writes24h || 0, "cookies set in 24 hours")}${stat(fmtAgo(x.lastWrite), "last cookie set")}</tr>
       <tr>${stat(fmtExpiry(x.maxExpiry), "its cookies last until")}${stat(x.session, "end when you quit")}${stat(x.httpOnly, "hidden from page scripts")}${stat(kills.toLocaleString(), "killed on arrival")}</tr>`;
  const sites = (x.reachSites ?? []).map((u) => u.replace(/^https?:\/\//, ""));
  const names = new Map();
  for (const c of x.list ?? []) names.set(c.name, (names.get(c.name) ?? 0) + 1);
  const cookieNames = [...names].sort((a, b) => b[1] - a[1]);
  return `<tr class="rw-detail"><td colspan="6">
    <div class="dt">
      <p class="dt-desc">${esc(who.desc ?? "")}</p>
      <p class="dt-host">Domain <span class="dom">${esc(x.domain)}</span></p>
      <table class="grid dt-stats"><tbody>${stats}</tbody></table>
      ${sites.length ? `<div class="dt-block"><h4>Sees you on ${sites.length} site${sites.length === 1 ? "" : "s"}</h4>
        <div class="dt-chips">${sites.slice(0, 40).map((u) => `<span class="site-chip">${esc(u)}</span>`).join("")}${sites.length > 40 ? `<span class="site-chip">and ${sites.length - 40} more</span>` : ""}</div></div>` : ""}
      ${cookieNames.length ? `<div class="dt-block"><h4>Its cookies, by name${cookieNames.some(([nm]) => isKnownCookie(x.domain, nm)) ? ` <span class="h-sub">outlined ones are known ${esc(who.name)} cookies</span>` : ""}</h4>
        <div class="dt-chips">${cookieNames.slice(0, 24).map(([nm, n]) => `<span class="site-chip${isKnownCookie(x.domain, nm) ? " sig" : ""}"${isKnownCookie(x.domain, nm) ? ` title="a known ${esc(who.name)} cookie"` : ""}>${esc(nm)}${n > 1 ? ` <i>×${n}</i>` : ""}</span>`).join("")}${cookieNames.length > 24 ? `<span class="site-chip">and ${cookieNames.length - 24} more</span>` : ""}</div></div>` : ""}
      <div class="dt-acts">
        ${listed ? `<button class="act on-ok" data-act="unwhitelist" data-d="${esc(x.domain)}">✓ whitelisted</button>`
                 : `<button class="act" data-act="whitelist" data-d="${esc(x.domain)}" ${blocked ? "disabled" : ""}>Whitelist</button>`}
        <button class="act" data-act="delete" data-d="${esc(x.domain)}" ${x.cookies ? "" : "disabled"}>Delete its cookies</button>
        ${x.cleared ? "" : `<button class="act" data-full="${esc(x.domain)}">Every cookie, one by one</button>`}
        <button class="act dt-close" data-close="${esc(x.domain)}">Hide details</button>
      </div>
    </div>
  </td></tr>`;
}

// Click a row to open or close its details. The switch is the only thing that blocks.
function sortHome(th) {
  const k = th.dataset.k;
  const col = Number(th.dataset.col);
  const same = homeSort.k === k && homeSort.col === col;
  // first click: biggest reach first, A to Z for words, blocked first for status
  homeSort = { k, col, dir: same ? (homeSort.dir === "asc" ? "desc" : "asc") : (k === "reach" || k === "status" ? "desc" : "asc") };
  homeOrder = []; // a deliberate re-sort is the one time rows are allowed to move
  renderOverview();
  document.querySelector(`#ov-worst th[data-col="${col}"]`)?.focus();
}
$("ov-worst").addEventListener("keydown", (e) => {
  const th = e.target.closest("tr.sortable th[data-k]");
  if (th && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); sortHome(th); }
});

$("ov-worst").addEventListener("click", (e) => {
  if (e.target.closest("input")) return;
  const th = e.target.closest("tr.sortable th[data-k]");
  if (th) { sortHome(th); return; }
  if (e.target.closest(".pick-cell") || e.target.closest(".bulk")) return; // ticking is not "open details"
  const full = e.target.closest("[data-full]");
  if (full) { openInfo(full.dataset.full); return; }
  const close = e.target.closest("[data-close]");
  if (close) { openRows.delete(close.dataset.close); renderOverview(); return; }
  if (e.target.closest(".act")) { onRowAction(e); return; }
  if (e.target.closest(".rw-detail")) return;
  const tr = e.target.closest("tr.rw");
  if (!tr) return;
  const d = tr.dataset.d;
  if (openRows.has(d)) openRows.delete(d); else openRows.add(d);
  renderOverview();
  document.querySelector(`#ov-worst tr.rw[data-d="${CSS.escape(d)}"] .rw-exp`)?.focus();
});
$("ov-worst").addEventListener("change", async (e) => {
  const sw = e.target.closest("input.stop");
  if (!sw) return; // tick boxes are handled by the shared listener
  const d = sw.dataset.d;
  if (sw.checked) {
    if (!(await blockWithChoice(d))) sw.checked = false; // cancelled: the switch goes back
    return;
  }
  const r = unblockSite(state.rules, d);
  if (!r.removed.length) return;
  state.rules = r.rules;
  await saveRules(state.rules);
  renderRules();
  toast(`${d} is no longer blocked. It can follow you again.`);
  refresh();
});

// ---- the buttons every domain gets, wherever it is listed ----
// `only` narrows the set (Home shows just Block); the default is everything.
function rowActions(r, only) {
  const d = esc(r.domain);
  const listed = isWhitelisted(r.domain, state.rules);
  const blocked = isBlocked(r.domain, state.rules);
  const want = (k) => !only || only.includes(k);
  const b = [];
  if (want("whitelist")) b.push(listed
    ? `<button class="act on-ok" data-act="unwhitelist" data-d="${d}" title="whitelisted: click to remove">✓ whitelisted</button>`
    : `<button class="act ok" data-act="whitelist" data-d="${d}" title="never block or delete this site">whitelist</button>`);
  if (want("block")) b.push(blocked
    ? `<button class="act on-bad" data-act="unblock" data-d="${d}" title="blocked: click to unblock">✓ blocked</button>`
    : `<button class="act bad" data-act="block" data-d="${d}" title="delete its cookies and kill new ones" ${listed ? "disabled" : ""}>block</button>`);
  if (want("delete")) b.push(`<button class="act" data-act="delete" data-d="${d}" title="delete the cookies it has now" ${r.cookies ? "" : "disabled"}>delete cookies</button>`);
  if (want("more")) b.push(`<button class="row-menu" data-d="${d}" title="more: info page, auto-purge" aria-label="more actions for ${d}">⋮</button>`);
  return `<span class="acts">${b.join("")}</span>`;
}

async function onRowAction(e) {
  const link = e.target.closest(".lnk");
  if (link && !e.target.closest(".act")) { openInfo(link.dataset.d); return; }
  const btn = e.target.closest(".act");
  if (!btn || btn.disabled) return;
  e.stopPropagation();
  const d = btn.dataset.d;
  const act = btn.dataset.act;
  if (act === "whitelist") { await addToWhitelist(d); return; }
  if (act === "block") { await blockWithChoice(d); return; }
  if (act === "delete") {
    const row = state.rows.find((x) => x.domain === d);
    if (row) bulkDeleteRows([row], d);
    return;
  }
  if (act === "unwhitelist") {
    const r = unwhitelistSite(state.rules, d);
    if (r.via === "company") {
      toast(`${d} is whitelisted through ${trustedName(d, state.rules)}. Switch that off under Rules → Whitelist.`, true);
      return;
    }
    if (r.via === "none") return;
    state.rules = r.rules;
    await saveRules(state.rules);
    renderRules();
    toast(`${r.removed.join(", ")} taken off the whitelist.`);
    refresh();
    return;
  }
  if (act === "unblock") {
    const r = unblockSite(state.rules, d);
    if (!r.removed.length) return;
    state.rules = r.rules;
    await saveRules(state.rules);
    renderRules();
    toast(`${r.removed.join(", ")} unblocked. Its cookies are allowed again.`);
    refresh();
  }
}

function ranked(id, rows, valFn, emptyMsg = "—") {
  $(id).innerHTML = rows.map((x, i) => `
    <li>
      <span class="rk">${i + 1}</span>
      <span class="dm lnk" data-d="${esc(x.domain)}">${esc(x.domain)}</span>
      ${blockedChip(x.domain, state.rules, state.blockStats)}
      <span class="val">${esc(valFn(x))}</span>
    </li>`).join("") || `<p class="empty">${esc(emptyMsg)}</p>`;
}

// ---- tile actions ----
function switchTab(name) {
  document.querySelector(`.tab[data-tab="${name}"]`).click();
}

function gotoExplore(tier, sortK) {
  exTier = tier;
  document.querySelectorAll("#ex-tier .seg").forEach((o) => o.classList.toggle("on", o.dataset.f === tier));
  if (sortK) {
    exSort = { k: sortK, dir: "desc" };
    document.querySelectorAll("#ex-table thead th").forEach((o) => o.removeAttribute("data-dir"));
    const th = document.querySelector(`#ex-table thead th[data-k="${sortK}"]`);
    if (th) th.dataset.dir = "desc";
  }
  renderExplore();
  switchTab("explore");
}

function killTotal() {
  return Object.values(state.blockStats).reduce((a, s) => a + (s.n ?? 0), 0);
}

function tilePrimary(key) {
  if (key === "blocked") switchTab("rules");
  else if (key === "total") gotoExplore("all", "cookies");
  else if (key === "trackers") gotoExplore("tracker", "reach");
  else if (key === "expired") gotoExplore("all", "expired");
  else if (key === "xsite") gotoExplore("tracker", "cookies");
  else if (key === "reach" && state.topTracker) openInfo(state.topTracker);
}

function tileMenuItems(key) {
  const trackers = () => state.rows.filter(isFollower);
  switch (key) {
    case "total": return [
      ["Open in Domains", () => gotoExplore("all", "cookies")],
      ["Open Editor", () => switchTab("editor")],
    ];
    case "trackers": return [
      ["View trackers in Domains", () => gotoExplore("tracker", "reach")],
      ["Block ALL trackers", blockAllTrackers],
      ["Delete all tracker cookies", () => bulkDeleteRows(trackers(), "all trackers")],
    ];
    case "expired": return [
      ["Delete expired cookies now", deleteExpired],
      ["View in Domains", () => gotoExplore("all", "expired")],
    ];
    case "xsite": return [
      ["View trackers in Domains", () => gotoExplore("tracker", "cookies")],
      ["Block ALL trackers", blockAllTrackers],
    ];
    case "blocked": return [
      ["Open Rules & block list", () => switchTab("rules")],
      ["Delete all cookies from blocked domains", purgeBlocked],
    ];
    case "reach": {
      const d = state.topTracker;
      if (!d) return [];
      return [
        ["Full info page", () => openInfo(d)],
        [`Block ${d}`, () => blockDomain(d)],
        [`Delete all ${d} cookies`, () => {
          const row = state.rows.find((x) => x.domain === d);
          if (row) bulkDeleteRows([row], d);
        }],
      ];
    }
  }
  return [];
}

function openMenuAt(items, x, y) {
  if (!items.length) return;
  const menu = $("ctx-menu");
  menu.innerHTML = items.map((it, i) => `<button data-i="${i}">${esc(it[0])}</button>`).join("");
  menu.hidden = false;
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 10) + "px";
  menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 12) + "px";
  menu.querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => { menu.hidden = true; items[Number(b.dataset.i)][1](); }));
}

function openMenu(items, anchor) {
  const r = anchor.getBoundingClientRect();
  openMenuAt(items, r.left, r.bottom + 6);
}

function openTileMenu(key, anchor) {
  openMenu(tileMenuItems(key), anchor);
}

function domainMenuItems(d) {
  const row = state.rows.find((x) => x.domain === d);
  if (!row) {
    // no cookies currently stored (e.g. already purged) — offer the rule actions that still make sense
    return [
      [state.rules.block.includes(d) ? "✓ Blocked already" : "Block domain", () => blockDomain(d)],
      ["Auto-purge on startup", () => addRule("autoPurge", d)],
      [isWhitelisted(d, state.rules) ? "✓ Whitelisted" : "Whitelist this site", () => addToWhitelist(d)],
    ];
  }
  return [
    ["Full info page", () => openInfo(d)],
    [state.rules.block.includes(d) ? "✓ Blocked already" : "Block domain", () => blockDomain(d)],
    ["Auto-purge on startup", () => addRule("autoPurge", d)],
    [isWhitelisted(d, state.rules) ? "✓ Whitelisted" : "Whitelist this site", () => addToWhitelist(d)],
    ["Delete all its cookies", () => bulkDeleteRows([row], d)],
  ];
}

// Why a rule can't target this site, or "" when it can.
function whitelistBar(d) {
  const co = trustedName(d, state.rules);
  if (co) return `${d} belongs to ${co}, which is whitelisted. Turn that off under Rules → Whitelist first.`;
  if (isWhitelisted(d, state.rules)) return `${d} is on your whitelist. Remove it under Rules → Whitelist first.`;
  return "";
}

// The one way a site gets whitelisted, from any screen.
async function addToWhitelist(input) {
  const d = cleanDomain(input).replace(/^www\./, "");
  if (!d.includes(".")) { toast("Enter a site like chase.com", true); return false; }
  if (isWhitelisted(d, state.rules)) { toast(`${d} is already whitelisted`); return false; }
  const { rules, removed } = whitelistSite(state.rules, d);
  state.rules = rules;
  await saveRules(state.rules);
  renderRules();
  toast(`${d} whitelisted. Its cookies are never blocked or deleted.` +
    (removed.length ? ` Removed ${removed.length} rule${removed.length === 1 ? "" : "s"} that targeted it.` : ""));
  refresh();
  return true;
}

async function addRule(key, d) {
  if (key === "protected") return addToWhitelist(d);
  const bar = whitelistBar(d);
  if (bar) { toast(bar, true); return; }
  if (!state.rules[key].includes(d)) {
    state.rules[key].push(d);
    await saveRules(state.rules);
    renderRules();
  }
  toast(`${d} added to ${key === "autoPurge" ? "auto-purge" : key} list`);
}

$("ov-tiles").addEventListener("click", (e) => {
  const mb = e.target.closest(".tile-menu");
  if (mb) { e.stopPropagation(); openTileMenu(mb.dataset.menu, mb); return; }
  const tile = e.target.closest(".tile[data-tile]");
  if (tile) tilePrimary(tile.dataset.tile);
});
$("ov-tiles").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const tile = e.target.closest(".tile[data-tile]");
  if (tile) { e.preventDefault(); tilePrimary(tile.dataset.tile); }
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("#ctx-menu") && !e.target.closest(".tile-menu") && !e.target.closest(".row-menu"))
    $("ctx-menu").hidden = true;
});

// any element carrying .lnk + data-d opens that domain's info page, wherever it lives
document.addEventListener("click", (e) => {
  const l = e.target.closest(".lnk[data-d]");
  if (!l) return;
  if (l.closest("summary")) e.preventDefault(); // don't also toggle the editor accordion
  openInfo(l.dataset.d);
});

// Blocking only stops *future* cookies; whatever the domain already planted
// would sit there untouched. So every block sweeps the existing ones too,
// through the same guard the live blocker uses — sign-in cookies survive.
async function purgeForRules(domains) {
  const set = new Set(domains);
  const hit = (dom) => [...set].some((d) => dom === d || dom.endsWith("." + d));
  let removed = 0, spared = 0;
  const entries = [];
  for (const r of state.rows) {
    if (!hit(r.domain)) continue;
    let k = 0;
    for (const c of r.list) {
      if (!canDelete(c, state.rules).ok) { spared++; continue; }
      try { await removeCookie(c); k++; } catch {}
    }
    removed += k;
    if (k) entries.push({ domain: r.domain, count: k, source: "blocked" });
  }
  if (entries.length) await logDeletions(entries);
  return { removed, spared };
}

function purgeNote({ removed, spared }) {
  if (!removed && !spared) return " — nothing stored yet";
  let s = ` — cleared ${removed} stored cookie${removed === 1 ? "" : "s"}`;
  if (spared) s += `, kept ${spared} sign-in cookie${spared === 1 ? "" : "s"}`;
  return s;
}

// opts.purge false = "just block": new cookies are killed, the ones it has are kept,
// so unblocking puts things back as they were.
async function blockDomain(d, opts = {}) {
  const purge = opts.purge ?? true;
  const bar = whitelistBar(d);
  if (bar) { toast(bar, true); return; }
  if (!state.rules.block.includes(d)) {
    state.rules.block.push(d);
    await saveRules(state.rules);
  }
  if (purge) {
    const res = await purgeForRules([d]);
    renderRules();
    toast(`${d} blocked${purgeNote(res)}. Future cookies die on arrival.`);
  } else {
    const kept = state.rows.filter((r) => r.domain === d || r.domain.endsWith("." + d)).reduce((n, r) => n + r.cookies, 0);
    renderRules();
    toast(`${d} blocked. Its ${kept.toLocaleString()} cookie${kept === 1 ? " was" : "s were"} kept; new ones die on arrival.`);
  }
  refresh();
}

// Ask how to block: delete what it has, or keep it in case of a change of mind.
// Resolves "delete", "keep" or null (cancelled). A company with nothing stored is not asked.
function askBlock(d) {
  const rows = state.rows.filter((r) => r.domain === d || r.domain.endsWith("." + d));
  const n = rows.reduce((a, r) => a + r.cookies, 0);
  if (!n) return Promise.resolve("delete");
  const row = state.rows.find((r) => r.domain === d);
  const who = row ? lookup(row) : { known: false };
  const name = who.known ? who.name : d;
  const cookies = `${n.toLocaleString()} cookie${n === 1 ? "" : "s"}`;
  const dlg = $("block-dialog");
  $("bk-title").textContent = `Block ${name}?`;
  $("bk-sub").textContent = `It has ${cookies} in this browser. What should happen to ${n === 1 ? "it" : "them"}?`;
  $("bk-delete").textContent = `Delete the ${cookies} it has and block new ones. It forgets you straight away. Deleted cookies can't be brought back.`;
  $("bk-keep").textContent = `Block new cookies but keep the ${cookies} it has. Unblocking later puts things back as they were. Until then it can still recognise you by the ones it has.`;
  return new Promise((resolve) => {
    let choice = null;
    const pick = (e) => {
      const b = e.target.closest("[data-choice]");
      if (!b) return;
      choice = b.dataset.choice === "cancel" ? null : b.dataset.choice;
      dlg.close();
    };
    const done = () => { dlg.removeEventListener("click", pick); dlg.removeEventListener("close", done); resolve(choice); };
    dlg.addEventListener("click", pick);
    dlg.addEventListener("close", done); // also fires on Escape, with choice still null
    dlg.showModal();
  });
}

// Every place a person blocks one company goes through the question.
async function blockWithChoice(d) {
  const bar = whitelistBar(d);
  if (bar) { toast(bar, true); return false; }
  const choice = await askBlock(d);
  if (!choice) return false;
  await blockDomain(d, { purge: choice === "delete" });
  return true;
}

// ---- explore table ----
let exSort = { k: "cookies", dir: "desc" }, exTier = "all";

function exFiltered() {
  const q = $("ex-q").value.trim().toLowerCase();
  const inTier = (r) => exTier === "all" ? true
    : exTier === "ad" ? r.adServing
    : exTier === "whitelisted" ? isWhitelisted(r.domain, state.rules)
    : exTier === "blocked" ? isBlocked(r.domain, state.rules)
    : exTier === "tracker" ? isFollower(r)
    : exTier === "unknown" ? isFollower(r) && !lookup(r).known
    : r.tier === exTier;
  const who = (r) => { const w = lookup(r); return w.known ? w.name.toLowerCase() : ""; };
  return state.rows.filter((r) => inTier(r) && (!q || r.domain.toLowerCase().includes(q) || who(r).includes(q)));
}

function renderExplore() {
  const rows = exFiltered();
  rows.sort((a, b) => {
    let v = typeof a[exSort.k] === "string"
      ? a[exSort.k].localeCompare(b[exSort.k])
      : a[exSort.k] - b[exSort.k];
    if (!v) v = b.cookies - a.cookies;
    return exSort.dir === "asc" ? v : -v;
  });
  $("ex-count").textContent = rows.length + " / " + state.rows.length;
  shown.domains = rows.slice(0, 800).map((r) => r.domain);
  for (const d of [...picked.domains]) if (!shown.domains.includes(d)) picked.domains.delete(d);
  $("ex-pick-all").innerHTML = pickAllBox("domains");
  $("ex-bulk").innerHTML = bulkBar("domains");
  $("ex-rows").innerHTML = rows.slice(0, 800).map((r) => {
    const who = lookup(r);
    return `
    <tr class="${picked.domains.has(r.domain) ? "picked" : ""}">
      <td class="pick-cell">${pickBox("domains", r.domain, r.domain)}</td>
      <td class="dom-cell"><span class="dom lnk" data-d="${esc(r.domain)}" title="open info page for ${esc(r.domain)}">${esc(r.domain)}</span>
        ${who.known ? `<span class="dom-who">${esc(who.name)}, ${esc(/^[A-Z][a-z]/.test(who.cat) ? who.cat.charAt(0).toLowerCase() + who.cat.slice(1) : who.cat)}</span>`
          : carriedLine(r) ? `<span class="dom-who carries">${esc(carriedLine(r))}</span>` : ""}</td>
      <td><span class="chip ${r.tier === "tracker" ? "t3" : r.tier === "shared" ? "t2" : "t1"}">${r.tier}</span>
          ${r.adServing ? '<span class="chip ad">ad</span>' : ""}</td>
      <td class="num">${r.cookies}</td>
      <td class="num">${r.reach}</td>
      <td class="num">${r.visits ? r.visits.toLocaleString() : "—"}</td>
      <td class="num">${fmtAgo(r.lastVisit)}</td>
      <td class="num">${r.expired || "—"}</td>
      <td class="acts-cell">${rowActions(r)}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="9" class="empty">${exTier === "unknown" && !$("ex-q").value.trim()
    ? "Nothing unknown. Every company following you is in the built-in database."
    : "Nothing matches. Try another filter or clear the search."}</td></tr>`;
}

document.querySelectorAll("#ex-table thead th").forEach((th) => {
  th.addEventListener("click", () => {
    const k = th.dataset.k;
    if (!k) return;
    if (exSort.k === k) exSort.dir = exSort.dir === "desc" ? "asc" : "desc";
    else exSort = { k, dir: k === "domain" || k === "tier" ? "asc" : "desc" };
    document.querySelectorAll("#ex-table thead th").forEach((o) => o.removeAttribute("data-dir"));
    th.dataset.dir = exSort.dir;
    renderExplore();
    saveUI();
  });
});
$("ex-q").addEventListener("input", () => { renderExplore(); saveUI(); });
document.querySelectorAll("#ex-tier .seg").forEach((s) => {
  s.addEventListener("click", () => {
    exTier = s.dataset.f;
    document.querySelectorAll("#ex-tier .seg").forEach((o) => o.classList.toggle("on", o === s));
    renderExplore();
    saveUI();
  });
});
// Copy what is shown as plain text: domain, who it is, where it was seen, cookie names.
// Names only; a cookie's value is the secret part and is never copied.
$("ex-copy").addEventListener("click", async () => {
  const rows = exFiltered();
  const lines = rows.slice(0, 800).map((r) => {
    const who = lookup(r);
    const names = [...new Set((r.list ?? []).map((c) => c.name))].sort().slice(0, 30);
    return [r.domain, who.known ? who.name : "unknown", `${r.reach} sites`, `${r.cookies} cookies`, names.join(" ")].join("\t");
  });
  try {
    await navigator.clipboard.writeText(["domain\twho\tseen inside\tcookies\tcookie names", ...lines].join("\n"));
    toast(`Copied ${lines.length} domain${lines.length === 1 ? "" : "s"}. Cookie values were not included.`);
  } catch { toast("Could not copy: the browser refused clipboard access.", true); }
});


// ---- domain info dialog ----
let infoRow = null;

$("ex-rows").addEventListener("click", (e) => {
  const rm = e.target.closest(".row-menu");
  if (rm) { e.stopPropagation(); openMenu(domainMenuItems(rm.dataset.d), rm); return; }
  onRowAction(e);
});

function openInfo(domain) {
  const r = state.rows.find((x) => x.domain === domain);
  if (!r) { toast(`No cookies currently stored for ${domain}`); return; }
  $("tooltip").hidden = true; // a canvas click leaves the hover tooltip stranded otherwise
  infoRow = r;
  const info = lookup(r);
  $("info-name").textContent = info.name;
  $("info-cat").textContent = info.cat;
  $("info-domain").textContent = r.domain;
  $("info-flags").innerHTML =
    (r.adServing ? '<span class="chip ad">ad</span>' : "") +
    blockedChip(r.domain, state.rules, state.blockStats) +
    (isWhitelisted(r.domain, state.rules)
      ? `<span class="chip prot">whitelisted${trustedName(r.domain, state.rules) ? ": " + esc(trustedName(r.domain, state.rules)) : ""}</span>` : "");
  $("info-desc").textContent = info.desc;
  const cs = carried(r);
  $("info-carried").hidden = !cs.length;
  $("info-carried").innerHTML = cs.length
    ? `<h3>Trackers this site carries</h3><p class="dim">Set on this site's own domain, so they never show under the tracker's name.</p>
       <table class="grid"><tbody>${cs.map((c) => `<tr><td>${esc(c.org)}</td><td class="dim">${c.names.map((n) => `<span class="site-chip sig" title="${esc(cookieSignature(n)?.what ?? "")}">${esc(n)}</span>`).join(" ")}</td></tr>`).join("")}</tbody></table>`
    : "";

  // A number you can open: click it to see the cookies (or sites) it is counting.
  const cells = [
    [r.cookies.toLocaleString(), "cookies", "all"],
    [r.reach, "sites reached", "sites"],
    [r.sameSiteNone, "cross-site capable", "xsite"],
    [r.expired, "expired", "expired"],
    [r.session, "end when you quit", "session"],
    [r.httpOnly, "hidden from page scripts", "httpOnly"],
    [r.visits ? r.visits.toLocaleString() : "0", "visits by you"],
    [fmtAgo(r.lastVisit), "last visit"],
    [r.writes24h || 0, "writes 24h"],
    [fmtAgo(r.lastWrite), "last write"],
  ];
  infoFilter = "all";
  $("info-grid").innerHTML = cells.map(([n, k, f]) => f
    ? `<button class="ig-cell ig-open" data-f="${f}" title="Show these"><span class="ig-n mono">${esc(String(n))}</span><span class="ig-k">${esc(k)}</span></button>`
    : `<div class="ig-cell"><div class="ig-n mono">${esc(String(n))}</div><div class="ig-k">${esc(k)}</div></div>`).join("");

  const sites = r.reachSites.map((s) => s.replace(/^https?:\/\//, ""));
  $("info-sites-wrap").hidden = !sites.length;
  $("info-sites").innerHTML =
    sites.slice(0, 48).map((s) => `<span class="site-chip">${esc(s)}</span>`).join("") +
    (sites.length > 48 ? `<span class="site-chip">+${sites.length - 48} more</span>` : "");

  renderInfoCookies(r);
  $("info-search").href = "https://duckduckgo.com/?q=" + encodeURIComponent(`"${r.domain}" tracker what is`);
  const blocked = state.rules.block.includes(r.domain);
  const listed = isWhitelisted(r.domain, state.rules);
  $("info-whitelist").textContent = listed ? "✓ whitelisted" : "whitelist";
  $("info-whitelist").disabled = listed;
  $("info-block").textContent = blocked ? "✓ blocked" : "block domain";
  $("info-block").disabled = blocked || listed;
  $("info-dialog").showModal();
}

// Which cookies the info page is showing: all of them, or the ones a clicked number counts.
let infoFilter = "all";
const INFO_FILTERS = {
  all:      { title: "Cookies stored", test: () => true, why: "" },
  xsite:    { title: "Cross-site capable cookies", test: (c) => c.sameSite === "no_restriction",
              why: "These are sent along when another site loads something from this domain, which is what lets a cookie follow you between sites. The rest stay home." },
  expired:  { title: "Expired cookies", test: (c) => !c.session && c.expirationDate < Date.now() / 1000,
              why: "Past their end date but still stored. Safe to delete." },
  session:  { title: "Cookies that end when you quit the browser", test: (c) => !!c.session, why: "They have no end date; closing the browser clears them." },
  httpOnly: { title: "Cookies hidden from page scripts", test: (c) => !!c.httpOnly, why: "Only the server can read these, which is how sign-in cookies are usually protected." },
};

function renderInfoCookies(r) {
  const f = INFO_FILTERS[infoFilter] ?? INFO_FILTERS.all;
  const list = r.list.filter(f.test);
  $("info-cktitle").textContent = f.title;
  $("info-ckcount").textContent = infoFilter === "all" ? r.cookies : `${list.length} of ${r.cookies}`;
  $("info-ckall").hidden = infoFilter === "all";
  $("info-ckwhy").textContent = f.why;
  $("info-ckwhy").hidden = !f.why;
  document.querySelectorAll("#info-grid .ig-open").forEach((b) => b.classList.toggle("on", b.dataset.f === infoFilter && infoFilter !== "all"));
  const box = $("info-cookies");
  box.innerHTML = list.length ? "" : `<p class="empty">None.</p>`;
  for (const c of list.slice(0, 200)) {
    const row = document.createElement("div");
    row.className = "ir-row";
    row.innerHTML = `
      <span class="mono ed-cname" title="${esc(c.name)}">${esc(c.name)}</span>
      <span class="mono ed-val masked" data-v="${esc(c.value)}" title="click to reveal">••••••••</span>
      <span class="mono ed-meta">${fmtExpiry(c.session ? 0 : c.expirationDate)}</span>
      <span class="ed-flags mono" title="S=secure H=httpOnly X=SameSite:none">${c.secure ? "S" : ""}${c.httpOnly ? "H" : ""}${c.sameSite === "no_restriction" ? "X" : ""}</span>
      <button class="btn danger sm">del</button>`;
    const val = row.querySelector(".ed-val");
    val.addEventListener("click", () => {
      const m = val.classList.toggle("masked");
      val.textContent = m ? "••••••••" : val.dataset.v;
    });
    row.querySelector(".btn.danger").addEventListener("click", async () => {
      if (isProtected(r.domain, state.rules) &&
        !confirm(`${r.domain} is protected (bank/broker). Delete "${c.name}" anyway? This may log you out.`)) return;
      await removeCookie(c);
      await logDeletions([{ domain: r.domain, name: c.name, count: 1, source: "info page" }]);
      row.remove();
      r.list.splice(r.list.indexOf(c), 1); r.cookies = Math.max(0, r.cookies - 1);
      renderInfoCookies(r);
      toast(`Deleted ${c.name}`);
      refresh();
    });
    box.appendChild(row);
  }
  if (r.list.length > 200) {
    const p = document.createElement("p");
    p.className = "empty";
    p.textContent = `Showing 200 of ${r.list.length} — use "delete all cookies" below for the rest.`;
    box.appendChild(p);
  }
}

$("info-close").addEventListener("click", () => $("info-dialog").close());
// Click a number on the info page to see what it is counting.
$("info-grid").addEventListener("click", (e) => {
  const b = e.target.closest(".ig-open");
  if (!b || !infoRow) return;
  if (b.dataset.f === "sites") {
    const wrap = $("info-sites-wrap");
    if (wrap.hidden) { toast("Only seen on its own site."); return; }
    wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
    wrap.classList.remove("flash"); void wrap.offsetWidth; wrap.classList.add("flash");
    return;
  }
  infoFilter = infoFilter === b.dataset.f ? "all" : b.dataset.f; // click again to go back to all
  renderInfoCookies(infoRow);
  $("info-cktitle").scrollIntoView({ behavior: "smooth", block: "nearest" });
});
$("info-ckall").addEventListener("click", () => { infoFilter = "all"; if (infoRow) renderInfoCookies(infoRow); });
$("info-whitelist").addEventListener("click", async () => {
  if (!infoRow) return;
  if (await addToWhitelist(infoRow.domain)) {
    $("info-whitelist").textContent = "✓ whitelisted";
    $("info-whitelist").disabled = true;
    $("info-block").disabled = true;
  }
});
$("info-block").addEventListener("click", async () => {
  if (!infoRow || state.rules.block.includes(infoRow.domain)) return;
  const d = infoRow.domain;
  const bar = whitelistBar(d);
  if (bar) { toast(bar, true); return; }
  state.rules.block.push(d);
  await saveRules(state.rules);
  const res = await purgeForRules([d]);
  renderRules();
  $("info-block").textContent = "✓ blocked";
  $("info-block").disabled = true;
  toast(`${d} blocked${purgeNote(res)}. Future cookies die on arrival.`);
  refresh();
});
$("info-delete").addEventListener("click", () => {
  if (!infoRow) return;
  $("info-dialog").close();
  bulkDeleteRows([infoRow], infoRow.domain);
});

// ---- visualize ----
let vzMode = "activity";
const VZ_NOTES = {
  graph: "Rose nodes are trackers; violet dots are sites you actually visited. Click a tracker for its info page, right-click for actions.",
  treemap: "Rectangle size = cookie count. Hatched + ✕ means blocked. Click a box for its info page, right-click for actions.",
  timeline: "When the stored cookies are set to die. Click a row to expand the domains inside it.",
  heatmap: "Cookie writes per domain per day, recorded live from install onward. Click a cell for that domain's info page, right-click for actions.",
};

document.querySelectorAll("#vz-pick .seg").forEach((s) => {
  s.addEventListener("click", () => {
    vzMode = s.dataset.v;
    document.querySelectorAll("#vz-pick .seg").forEach((o) => o.classList.toggle("on", o === s));
    renderViz();
    saveUI();
  });
});

function renderViz() {
  const activity = vzMode === "activity";
  $("vz-activity").hidden = !activity;
  $("vz-stage").hidden = activity;
  if (activity) { $("vz-note").textContent = "Every number is a door: click a tile or a name to open it."; stopViz(); return; }
  $("vz-note").textContent = VZ_NOTES[vzMode];
  const canvas = $("vz-canvas");
  const tl = $("vz-timeline");
  const useCanvas = vzMode !== "timeline";
  canvas.hidden = !useCanvas;
  tl.hidden = useCanvas;
  setBlockContext(state.rules);
  const vizMenu = (d, x, y) => openMenuAt(domainMenuItems(d), x, y);
  if (vzMode === "graph") drawGraph(canvas, state.rows, showTip, openInfo, vizMenu);
  else if (vzMode === "treemap") drawTreemap(canvas, state.rows, showTip, openInfo, vizMenu);
  else if (vzMode === "heatmap") drawHeatmap(canvas, state.rows, state.activity, showTip, openInfo, vizMenu);
  else { stopViz(); renderTimeline(tl); }
}

// redraw canvas visualizations when the window is resized
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!$("panel-visualize").hidden && vzMode !== "timeline" && vzMode !== "activity") renderViz();
  }, 200);
});

function renderTimeline(el) {
  const now = Date.now() / 1000;
  const buckets = [
    { label: "already expired", test: (e) => e > 0 && e < now, dead: true },
    { label: "session only", test: (e, c) => c.session },
    { label: "≤ 30 days", test: (e) => e >= now && e < now + 2592000 },
    { label: "≤ 6 months", test: (e) => e >= now + 2592000 && e < now + 15552000 },
    { label: "≤ 1 year", test: (e) => e >= now + 15552000 && e < now + 31536000 },
    { label: "1–2 years", test: (e) => e >= now + 31536000 && e < now + 63072000 },
    { label: "beyond 2 years", test: (e) => e >= now + 63072000 },
  ].map((b) => ({ ...b, n: 0, doms: new Map() }));

  for (const r of state.rows)
    for (const c of r.list) {
      const e = c.session ? 0 : c.expirationDate ?? 0;
      const b = buckets.find((bk) => bk.test(e, c));
      if (b) { b.n++; b.doms.set(r.domain, (b.doms.get(r.domain) ?? 0) + 1); }
    }
  const max = Math.max(...buckets.map((b) => b.n), 1);
  el.innerHTML = buckets.map((b) => {
    const doms = [...b.doms.entries()].sort((a, z) => z[1] - a[1]);
    const chips = doms.slice(0, 80).map(([d, n]) =>
      `<span class="site-chip lnk${isBlocked(d, state.rules) ? " blk" : ""}" data-d="${esc(d)}" title="open info page">${isBlocked(d, state.rules) ? "✕ " : ""}${esc(d)} · ${n}</span>`).join("") +
      (doms.length > 80 ? `<span class="site-chip">+${doms.length - 80} more domains</span>` : "");
    return `
    <details class="tl-det">
      <summary>
        <div class="tl-row">
          <span class="tl-label">${esc(b.label)}</span>
          <span class="tl-track"><span class="tl-bar${b.dead ? " dead" : ""}" style="width:${(b.n / max) * 100}%"></span></span>
          <span class="tl-val">${b.n.toLocaleString()} ▾</span>
        </div>
      </summary>
      <div class="tl-domains">${chips || '<span class="empty">nothing in this bucket</span>'}</div>
    </details>`;
  }).join("");
}

// ---- firewall ----
const HOUR = 3600000, DAY_MS = 86400000;
// A rule firing this often isn't filtering a tracker, it's fighting the site:
// the page rewrites the cookie, we delete it, forever. That's what wedged
// Google sign-in — 6.8M kills on one rule.
const RUNAWAY_PER_HOUR = 500;

function killsSince(stat, since) {
  return Object.entries(stat?.hours ?? {})
    .filter(([h]) => Number(h) >= since)
    .reduce((a, [, n]) => a + n, 0);
}

function fwStatus(stat) {
  const now = Date.now();
  if (killsSince(stat, now - HOUR)) return "live";
  if (killsSince(stat, now - DAY_MS)) return "warm";
  return "idle";
}

function renderFirewall() {
  const stats = state.blockStats ?? {};
  const now = Date.now();
  const total = killTotal();
  const d1 = Object.values(stats).reduce((a, s) => a + killsSince(s, now - DAY_MS), 0);
  const h1 = Object.values(stats).reduce((a, s) => a + killsSince(s, now - HOUR), 0);
  const live = Object.entries(stats).filter(([, s]) => fwStatus(s) === "live");

  $("fw-live-chip").innerHTML = h1
    ? `<i class="st live"></i>${h1.toLocaleString()} killed in the last hour`
    : `<i class="st idle"></i>quiet right now`;

  const tiles = [
    ["blocked all-time", total.toLocaleString(), "since you installed it"],
    ["last 24 hours", d1.toLocaleString(), d1 ? "still actively filtering" : "nothing tried"],
    ["last hour", h1.toLocaleString(), live.length ? `${live.length} rule${live.length === 1 ? "" : "s"} firing` : "idle"],
    ["rules armed", String((state.rules.block ?? []).length), "domains on the block list"],
  ];
  $("fw-stats").innerHTML = tiles.map(([k, v, sub]) => `
    <div class="fw-tile">
      <span class="fw-k">${esc(k)}</span>
      <span class="fw-v">${esc(v)}</span>
      <span class="fw-s">${esc(sub)}</span>
    </div>`).join("");

  // runaway detection
  const hot = Object.entries(stats)
    .map(([rule, s]) => ({ rule, rate: killsSince(s, now - HOUR) }))
    .filter((r) => r.rate >= RUNAWAY_PER_HOUR)
    .sort((a, z) => z.rate - a.rate);
  $("fw-warn").innerHTML = hot.length
    ? hot.map((r) => `
      <div class="fw-alarm">
        <b>${esc(r.rule)}</b> was killed <b>${r.rate.toLocaleString()}×</b> in the last hour.
        That is a loop, not a filter — the site keeps rewriting the cookie and the block keeps
        deleting it. If this is a domain you log into, unblock it; sign-in cannot complete while
        this runs.
        <button class="btn ghost sm" data-unblock="${esc(r.rule)}">unblock ${esc(r.rule)}</button>
      </div>`).join("")
    : "";
  $("fw-warn").querySelectorAll("[data-unblock]").forEach((b) =>
    b.addEventListener("click", async () => {
      const d = b.dataset.unblock;
      state.rules.block = state.rules.block.filter((x) => x !== d);
      await saveRules(state.rules);
      renderRules();
      toast(`${d} unblocked — its cookies are allowed again`);
    }));

  drawKills($("fw-chart"), stats, (hit) => {
    if (!hit) { showTip(null); return; }
    showTip({ killDay: true, day: new Date(hit.day), total: hit.total }, hit.ev.clientX, hit.ev.clientY);
  });
}

// 14-day sparkline for one rule, drawn as inline bars.
function sparkline(stat) {
  const start = Date.now() - 13 * DAY_MS;
  const days = new Array(14).fill(0);
  for (const [hr, n] of Object.entries(stat?.hours ?? {})) {
    const i = Math.floor((Number(hr) - start) / DAY_MS);
    if (i >= 0 && i < 14) days[i] += n;
  }
  const max = Math.max(...days, 1);
  if (!days.some(Boolean)) return "";
  return `<span class="spark" title="kills per day, last 14 days">` +
    days.map((n) => `<i style="height:${n ? Math.max(12, (n / max) * 100) : 3}%"></i>`).join("") +
    `</span>`;
}

// ---- trusted companies ----
// One switch per company. On: nothing here blocks, purges or bulk-deletes that
// company's cookies. The second switch decides whether its ad network is included.
function renderTrusted() {
  const box = $("trusted-list");
  if (!box) return;
  box.innerHTML = Object.entries(COMPANIES).map(([key, c]) => {
    const level = (state.rules.trusted ?? {})[key] ?? null;
    const on = level !== null;
    const mine = state.rows.filter((r) => isTrusted(r.domain, state.rules));
    const count = on ? mine.reduce((n, r) => n + r.cookies, 0) : 0;
    return `<div class="tr-co" data-co="${esc(key)}">
      <label class="tr-row">
        <span class="tr-text"><b>Trust ${esc(c.name)}</b><span class="dim">${esc(c.blurb)}</span></span>
        <input type="checkbox" class="sw" data-act="trust" ${on ? "checked" : ""} aria-label="Trust ${esc(c.name)}" />
      </label>
      <label class="tr-row sub${on ? "" : " off"}">
        <span class="tr-text"><b>Including its ad network</b><span class="dim">${esc(c.adsBlurb)}</span></span>
        <input type="checkbox" class="sw" data-act="ads" ${level === "all" ? "checked" : ""} ${on ? "" : "disabled"} aria-label="Include ${esc(c.name)}'s ad network" />
      </label>
      <p class="tr-note dim">${on
        ? `${mine.length} ${esc(c.name)} domain${mine.length === 1 ? "" : "s"} and ${count.toLocaleString()} cookie${count === 1 ? "" : "s"} are left alone. Everything else follows your blocking rules.`
        : `Off: ${esc(c.name)} is treated like any other site. Its sign-in cookies are still never deleted.`}</p>
      ${companyDomains(key, level)}
    </div>`;
  }).join("");
}

// The domains in this browser that belong to a company, and what the switches do to each.
function companyDomains(key, level) {
  const c = COMPANIES[key];
  const theirs = state.rows.filter((r) => ownerOf(r.domain)?.company === key)
    .sort((a, b) => b.cookies - a.cookies);
  if (!theirs.length) return `<p class="tr-note dim">No ${esc(c.name)} cookies in this browser right now.</p>`;
  const rows = theirs.map((r) => {
    const part = ownerOf(r.domain).part;
    const covered = level === "all" || (level === "services" && part === "services");
    const blocked = !covered && isBlocked(r.domain, state.rules);
    const state_ = covered ? "Left alone" : blocked ? "Blocked" : level === null ? "Treated like any site" : "Can be blocked";
    const cls = covered ? "ok" : blocked ? "blk" : "open";
    const who = lookup(r);
    return `<tr>
      <td><span class="dom lnk" data-d="${esc(r.domain)}" title="open info page">${esc(r.domain)}</span></td>
      <td class="dim">${esc(part === "ads" ? `Ad network${who.known ? ": " + who.cat.toLowerCase() : ""}` : who.known ? who.cat : "Service")}</td>
      <td class="num">${r.cookies.toLocaleString()}</td>
      <td class="tr-state ${cls}">${state_}</td>
    </tr>`;
  }).join("");
  return `<table class="grid tr-domains">
    <thead><tr><th scope="col">${esc(c.name)} domain in this browser</th><th scope="col">What it is</th><th scope="col" class="num">Cookies</th><th scope="col">With these switches</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

$("trusted-list")?.addEventListener("click", (e) => {
  const link = e.target.closest(".tr-domains .lnk");
  if (link) { e.preventDefault(); openInfo(link.dataset.d); }
});

$("trusted-list")?.addEventListener("change", async (e) => {
  const input = e.target.closest("input[data-act]");
  if (!input) return;
  const key = input.closest(".tr-co").dataset.co;
  const box = input.closest(".tr-co");
  const trustOn = box.querySelector('[data-act="trust"]').checked;
  const adsOn = box.querySelector('[data-act="ads"]').checked;
  // Turning trust on starts with everything, as asked for; the ads switch narrows it.
  const level = !trustOn ? null : input.dataset.act === "trust" ? "all" : adsOn ? "all" : "services";
  const { rules, removed } = setTrust(state.rules, key, level);
  state.rules = rules;
  await saveRules(state.rules);
  renderRules();
  const name = COMPANIES[key].name;
  const dropped = removed.length ? ` Removed ${removed.length} rule${removed.length === 1 ? "" : "s"} that targeted it.` : "";
  toast(level === null ? `${name} is no longer trusted.`
    : level === "all" ? `${name} is trusted, ad network included.${dropped}`
    : `${name}'s services are trusted. Its ad network can be blocked.${dropped}`);
  refresh();
});

// ---- whitelist: quick adds from the sites you actually visit ----
function renderWhitelist() {
  const box = $("wl-suggest");
  if (!box) return;
  const sites = whitelistSuggestions(state.rows, state.rules);
  box.innerHTML = sites.length
    ? `<span class="dim">Sites you visit:</span>` +
      sites.map((d) => `<button class="wl-chip" data-d="${esc(d)}" title="whitelist ${esc(d)}">+ ${esc(d)}</button>`).join("") +
      (sites.length > 1 ? `<button class="wl-chip all" data-all="1">+ all ${sites.length}</button>` : "")
    : "";
  const n = (state.rules.protected ?? []).length;
  $("wl-count").textContent = n ? `${n} site${n === 1 ? "" : "s"}` : "none yet";
}

$("wl-suggest")?.addEventListener("click", async (e) => {
  const b = e.target.closest(".wl-chip");
  if (!b) return;
  if (!b.dataset.all) { await addToWhitelist(b.dataset.d); return; }
  const sites = whitelistSuggestions(state.rows, state.rules);
  let rules = state.rules, dropped = 0;
  for (const d of sites) { const r = whitelistSite(rules, d); rules = r.rules; dropped += r.removed.length; }
  state.rules = rules;
  await saveRules(state.rules);
  renderRules();
  toast(`${sites.length} sites whitelisted.` + (dropped ? ` Removed ${dropped} rule${dropped === 1 ? "" : "s"} that targeted them.` : ""));
  refresh();
});

// ---- rules: one short section at a time ----
let rulesSec = "whitelist";
function showRulesSec(sec) {
  rulesSec = sec;
  document.querySelectorAll("#rl-nav .seg").forEach((b) => b.classList.toggle("on", b.dataset.sec === sec));
  document.querySelectorAll(".rl-sec").forEach((el) => { el.hidden = el.dataset.sec !== sec; });
  if (sec === "blocking") renderFirewall(); // the chart can only size itself once it is on screen
}
$("rl-nav")?.addEventListener("click", (e) => {
  const b = e.target.closest(".seg");
  if (b) showRulesSec(b.dataset.sec);
});

function renderRules() {
  renderTrusted();
  renderWhitelist();
  $("block-total").textContent = killTotal() ? killTotal().toLocaleString() + " cookies killed on arrival" : "";
  renderFirewall();
  document.querySelectorAll(".rule-card").forEach((card) => {
    const key = card.dataset.rule;
    const ul = card.querySelector(".rule-list");
    ul.innerHTML = state.rules[key].map((d, i) => {
      if (key !== "block") {
        return `<li><span>${esc(d)}</span><button data-i="${i}" title="remove">×</button></li>`;
      }
      const bs = state.blockStats[d];
      const st = fwStatus(bs);
      const hot = killsSince(bs, Date.now() - HOUR) >= RUNAWAY_PER_HOUR;
      const when = bs?.last ? `last kill ${fmtAgo(bs.last)}` : "nothing blocked yet";
      const kills = bs?.n
        ? `<span class="bk-n${hot ? " hot" : ""}">${bs.n.toLocaleString()}× killed</span>`
        : `<span class="bk-none">armed, never fired</span>`;
      return `<li class="bk-row">
        <span class="bk-main">
          <i class="st ${st}" title="${st === "live" ? "blocking right now" : st === "warm" ? "blocked today" : "idle"}"></i>
          <span class="bk-dom">${esc(d)}</span>
          ${kills}
        </span>
        ${sparkline(bs)}
        <span class="bk-when">${esc(when)}</span>
        <button data-i="${i}" title="remove">×</button>
      </li>`;
    }).join("") ||
      '<li class="empty" style="border:0;background:none">empty</li>';
    ul.querySelectorAll("button").forEach((b) =>
      b.addEventListener("click", async () => {
        state.rules[key].splice(Number(b.dataset.i), 1);
        await saveRules(state.rules);
        renderRules();
        toast("Rule removed");
      }));
  });
}

document.querySelectorAll(".rule-add").forEach((form) => {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const key = form.closest(".rule-card").dataset.rule;
    const input = form.querySelector("input");
    if (key === "protected") {
      if (await addToWhitelist(input.value)) input.value = "";
      return;
    }
    const d = cleanDomain(input.value);
    if (!d) { toast("Enter a domain like example.com", true); return; }
    const bar = whitelistBar(d);
    if (bar) { toast(bar, true); return; }
    if (!state.rules[key].includes(d)) state.rules[key].push(d);
    await saveRules(state.rules);
    input.value = "";
    if (key === "block") {
      const res = await purgeForRules([d]);
      renderRules();
      toast(`${d} blocked${purgeNote(res)}.`);
      refresh();
      return;
    }
    renderRules();
    toast(`Added ${d}`);
  });
});

async function blockAllTrackers() {
  const trackers = state.rows.filter(isFollower).map((r) => r.domain);
  const fresh = trackers.filter((d) => !state.rules.block.includes(d) && !isWhitelisted(d, state.rules));
  if (!fresh.length) { toast("All current trackers already blocked"); return; }
  // Domains you log into reach a lot of sites too, so this preset used to sweep
  // them up — blocking google.com here is what wedges Google sign-in.
  const login = fresh.filter((d) => authProviders().some((p) => d === p || d.endsWith("." + p)));
  const safe = fresh.filter((d) => !login.includes(d));
  if (!safe.length) { toast("Only sign-in domains matched — nothing blocked"); return; }
  const note = login.length
    ? `\n\nSkipping ${login.length} sign-in domain${login.length === 1 ? "" : "s"}: ${login.join(", ")}`
    : "";
  if (!confirm(`Add ${safe.length} tracker domains to the block list?\n\n${safe.slice(0, 12).join(", ")}${safe.length > 12 ? "…" : ""}${note}`)) return;
  state.rules.block.push(...safe);
  await saveRules(state.rules);
  const res = await purgeForRules(safe);
  renderRules();
  toast(`Blocking ${safe.length} trackers${purgeNote(res)}.`);
  refresh();
}
$("rule-preset-trackers").addEventListener("click", blockAllTrackers);

// ---- sign-in repair ----
// When a login flow is wedged ("Something went wrong / Restart"), the session
// cookies are stale in a way the site can't recover from on its own. Clearing
// exactly those — and nothing else — forces a clean re-login.
async function repairSignIn() {
  const sel = $("rule-repair-provider");
  const suffix = sel.value;
  const targets = authCookiesFor(state.cookies, suffix);
  if (!targets.length) {
    toast(`No ${suffix} sign-in cookies found — nothing to repair`);
    return;
  }
  const names = [...new Set(targets.map((c) => c.name))].sort();
  if (!confirm(
    `Delete ${targets.length} ${suffix} sign-in cookie${targets.length === 1 ? "" : "s"}?\n\n` +
    `${names.slice(0, 14).join(", ")}${names.length > 14 ? "…" : ""}\n\n` +
    `You will be signed out of ${suffix} and can log back in fresh. ` +
    `Preferences and ad cookies (NID etc.) are left alone. Other sites are untouched.`
  )) return;

  let removed = 0, failed = 0;
  for (const c of targets) {
    try { await removeCookie(c); removed++; } catch { failed++; }
  }
  if (removed) {
    await logDeletions([{ domain: suffix, count: removed, source: "sign-in repair" }]);
  }
  toast(failed
    ? `Removed ${removed} of ${targets.length} — ${failed} could not be deleted`
    : `Cleared ${removed} ${suffix} sign-in cookies — sign in again for a clean session`, !!failed);
  refresh();
}

function initRepair() {
  const sel = $("rule-repair-provider");
  if (!sel) return;
  sel.innerHTML = authProviders()
    .map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
  $("rule-repair-go").addEventListener("click", repairSignIn);
}
initRepair();

async function blockAllAdServing() {
  const ads = state.rows.filter((r) => r.adServing).map((r) => r.domain);
  const fresh = ads.filter((d) => !state.rules.block.includes(d) && !isWhitelisted(d, state.rules));
  if (!fresh.length) { toast("All current ad-serving domains already blocked"); return; }
  if (!confirm(`Block ${fresh.length} known ad-serving domains? Nothing you log into is on this list.\n\n${fresh.slice(0, 12).join(", ")}${fresh.length > 12 ? "…" : ""}`)) return;
  state.rules.block.push(...fresh);
  await saveRules(state.rules);
  const res = await purgeForRules(fresh);
  renderRules();
  toast(`Blocking ${fresh.length} ad-serving domains${purgeNote(res)}.`);
  refresh();
}
$("rule-preset-adserving").addEventListener("click", blockAllAdServing);

async function deleteExpired() {
  const now = Date.now() / 1000;
  const dead = [];
  for (const r of state.rows)
    for (const c of r.list)
      if (!c.session && c.expirationDate && c.expirationDate < now) dead.push(c);
  if (!dead.length) { toast("No expired cookies found"); return; }
  if (!confirm(`Delete ${dead.length} already-expired cookies? Zero risk — they're dead weight.`)) return;
  let n = 0;
  for (const c of dead) { try { await removeCookie(c); n++; } catch {} }
  if (n) await logDeletions([{ domain: "(expired sweep)", count: n, source: "preset" }]);
  toast(`Cleared ${n} expired cookies`);
  refresh();
}
$("rule-preset-expired").addEventListener("click", deleteExpired);

async function purgeBlocked() {
  const rows = state.rows.filter((r) =>
    state.rules.block.some((b) => r.domain === b || r.domain.endsWith("." + b)));
  if (!rows.length) { toast("No stored cookies from blocked domains — the block is holding"); return; }
  bulkDeleteRows(rows, "all blocked domains");
}
$("rule-preset-purgeblocked").addEventListener("click", purgeBlocked);

// ---- alarm mode settings ----
const ALERT_KEYS = ["enabled", "newTracker", "crossSite", "burst"];

async function loadAlerts() {
  const got = await chrome.storage.local.get(["alertCfg", "alertLog", "blockStats", "deleteLog"]);
  state.alertCfg = got.alertCfg ?? { enabled: true, newTracker: true, crossSite: true, burst: true };
  state.alertLog = got.alertLog ?? [];
  state.blockStats = got.blockStats ?? {};
  state.deleteLog = got.deleteLog ?? [];
}

// ---- deletion log ----
function dayLabel(ts) {
  const d = new Date(ts); d.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - d) / DAY_MS);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function renderDeleteLog() {
  let lastDay = null;
  $("delete-log").innerHTML = state.deleteLog.slice(0, 200).map((e, i) => {
    const label = dayLabel(e.at);
    let head = "";
    if (label !== lastDay) {
      lastDay = label;
      const dayTotal = state.deleteLog
        .filter((x) => dayLabel(x.at) === label)
        .reduce((a, x) => a + (x.count ?? 0), 0);
      head = `<li class="dl-day"><span>${esc(label)}</span><span class="dl-day-n">${dayTotal.toLocaleString()} cookies</span></li>`;
    }
    return head + renderDeleteRow(e, i);
  }).join("") || '<li class="empty">Nothing deleted yet — records appear here with dates as you clean house.</li>';
}

function renderDeleteRow(e, i) {
  const pseudo = e.domain.startsWith("(");
  const dom = pseudo
    ? `<span class="mono al-dom">${esc(e.domain)}</span>`
    : `<span class="lnk mono al-dom" data-d="${esc(e.domain)}" title="open info page">${esc(e.domain)}</span>`;
  return `
    <li>
      <span class="mono dim al-when" title="${new Date(e.at).toLocaleString()}">${fmtAgo(e.at)}</span>
      ${dom}
      <span class="al-msg">${e.name ? esc(e.name) + " · " : ""}<b>${(e.count ?? 0).toLocaleString()}</b> cookie${e.count === 1 ? "" : "s"}</span>
      <span class="src-tag">${esc(e.source)}</span>
      <button class="dl-x" data-i="${i}" title="remove this record">×</button>
    </li>`;
}

$("delete-log").addEventListener("click", async (e) => {
  const x = e.target.closest(".dl-x");
  if (!x) return;
  state.deleteLog.splice(Number(x.dataset.i), 1);
  await chrome.storage.local.set({ deleteLog: state.deleteLog });
  renderDeleteLog();
  toast("Record removed");
});

$("dl-clear").addEventListener("click", async () => {
  if (!state.deleteLog.length) { toast("Log is already empty"); return; }
  if (!confirm(`Clear all ${state.deleteLog.length} deletion records?`)) return;
  state.deleteLog = [];
  await chrome.storage.local.set({ deleteLog: [] });
  renderDeleteLog();
  toast("Deletion log cleared");
});

function renderAlerts() {
  ALERT_KEYS.forEach((k) => { $("al-" + k).checked = !!state.alertCfg[k]; });
  $("alert-log").innerHTML = state.alertLog.slice(0, 100).map((e) => `
    <li>
      <span class="mono dim al-when">${fmtAgo(e.at)}</span>
      <span class="lnk mono al-dom" data-d="${esc(e.domain)}" title="open info page for ${esc(e.domain)}">${esc(e.domain)}</span>
      ${blockedChip(e.domain, state.rules, state.blockStats)}
      <span class="al-msg">${esc(e.msg)}</span>
      ${e.suppressed ? '<span class="chip t2">muted</span>' : ""}
      <button class="row-menu" data-d="${esc(e.domain)}" title="actions" aria-label="actions for ${esc(e.domain)}">⋮</button>
    </li>`).join("") ||
    '<li class="empty">No alerts yet — they arrive as new trackers show up while you browse.</li>';
}

$("alert-log").addEventListener("click", (e) => {
  const rm = e.target.closest(".row-menu");
  if (rm) { e.stopPropagation(); openMenu(domainMenuItems(rm.dataset.d), rm); }
});

ALERT_KEYS.forEach((k) =>
  $("al-" + k).addEventListener("change", async (e) => {
    state.alertCfg[k] = e.target.checked;
    await chrome.storage.local.set({ alertCfg: state.alertCfg });
    toast("Alert settings saved");
  }));

// ---- UI state persistence (filters, sort, search, tab, viz survive reload) ----
function saveUI() {
  chrome.storage.local.set({
    uiState: {
      tab: document.querySelector(".tab.active")?.dataset.tab ?? "overview",
      exTier, exSort, exQ: $("ex-q").value, vzMode,
    },
  });
}

async function restoreUI() {
  const { uiState } = await chrome.storage.local.get("uiState");
  if (!uiState) return;
  exTier = uiState.exTier ?? exTier;
  exSort = uiState.exSort ?? exSort;
  vzMode = uiState.vzMode ?? vzMode;
  $("ex-q").value = uiState.exQ ?? "";
  document.querySelectorAll("#ex-tier .seg").forEach((o) => o.classList.toggle("on", o.dataset.f === exTier));
  document.querySelectorAll("#vz-pick .seg").forEach((o) => o.classList.toggle("on", o.dataset.v === vzMode));
  document.querySelectorAll("#ex-table thead th").forEach((o) => o.removeAttribute("data-dir"));
  const th = document.querySelector(`#ex-table thead th[data-k="${exSort.k}"]`);
  if (th) th.dataset.dir = exSort.dir;
  if (uiState.tab && uiState.tab !== "overview") switchTab(uiState.tab);
}

// ---- boot ----
{
  const z = dbSize();
  $("db-size").textContent = `Built-in database: ${z.organizations} organizations, ${z.domains} domains, ${z.signatures} cookie signatures. Nothing is looked up online.`;
}
async function refresh() {
  const data = await loadEverything();
  state.rows = data.rows;
  state.cookies = data.cookies;
  state.activity = data.activity;
  state.rules = data.rules;
  if (!state.roster) state.roster = (await chrome.storage.local.get("roster")).roster ?? {};
  await loadAlerts();
  renderOverview();
  renderExplore();
  renderRules();
  renderAlerts();
  renderDeleteLog();
  if (!$("panel-visualize").hidden) renderViz();
  if (!$("panel-editor").hidden) renderEditor();
}

initEditor(state);
initForm();
restoreUI().then(refresh);

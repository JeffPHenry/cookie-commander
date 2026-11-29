# Cookie Commander

**See who's following you around the web, and stop them, without breaking the sites you use.**

Right now, ad exchanges are auctioning your attention in real time, and everyone in the chain — the browser companies, the advertisers, the device makers, your ISP — is happy to let it happen. Cookie Commander is where it stops. See every cookie every company keeps on your machine, watch the trackers that ride along with you across the web, and shut them down: block, purge, protect, alarm. 100% local, zero network code — nothing you do here ever leaves your machine.

## The field report

Don't take our word for it. **[Read what one real browser was carrying →](FINDINGS.md)**
4,916 cookies. 799 domains. Criteo inside 126 different sites. Comscore running a one-cookie-per-site
census across 109. A credit bureau fingerprinting the browser from 6. All of it named, with receipts.

## Install (30 seconds)

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** → pick this folder
4. Pin the toolbar icon and click it — the dashboard opens in a full tab

Chrome will warn that the extension can "read your browsing history" and "read and change data on all sites." That's the `history` + cookie permissions doing the stats you asked for; the code makes zero network requests.

## What's inside

| Tab | What it does |
|---|---|
| **Home** | Kept short on purpose: one ruled table of every company following you, by name. Each row has **one switch**. Turning it on asks "Block and delete" or "Just block" (keep its cookies, so unblocking puts things back). A row changes colour where it stands (red "Following you", green "Blocked") and never leaves the list, so it can always be switched back. Click a name to drop its details open: what the company is, twelve stats, the sites it sees you on, its cookies by name. Every column sorts. |
| **Domains** | Every domain in a sortable, searchable table with who it is (Criteo · Retargeting) and a button for each thing you can do: **whitelist**, **block**, **delete cookies**, and ⋮ for the info page and auto-purge. Buttons show the current state and undo it ("✓ whitelisted", "✕ blocked"). Filter by trackers / ad-serving / shared / first-party / whitelisted / blocked; search by domain or company. "Delete all shown" bulk-deletes with protection. Tick rows (or tick the heading to select all shown) and a bar appears to **Block**, **Block and delete** or **Unblock** the lot; whitelisted sites are always left out. The Home table has the same checkboxes. |
| **Insights** | The detail that used to crowd the first page, behind a sub-menu: **activity** (stat tiles, most-viewed, most-active, most-recent, widest-reach trackers), then the force-directed reach graph, treemap, expiry timeline and 14-day activity heatmap. |
| **Editor** | Full CRUD: inspect (values masked until clicked), edit any field, create, delete one or a whole domain |
| **Rules** | Five short sections. **Whitelist**: sites that are never blocked or deleted (add by name, one click from "sites you visit", or a whole company: Google and everything it owns, with or without its ad network). **Blocking**: one-click presets, block list, firewall chart, auto-purge. **Alerts**: desktop notifications with Block/Delete buttons when new trackers appear. **History**: deletion log. **Repair**: clear a provider's sign-in cookies. |

## Everything is clickable

Any domain name anywhere — overview lists, stat tiles, table rows, treemap boxes, graph nodes, heatmap cells, timeline buckets — opens that domain's full info page (who it is, footprint stats, sites it rode along on, every cookie with per-cookie delete). The ⋮ buttons and right-click on visualizations open an action menu: block, auto-purge, protect, delete. Filters, sort, search, and the active tab persist across reloads.

## Alarm mode

The service worker watches cookie writes and notifies you (macOS notification with action buttons) when: a domain's cookies cross into 5+ sites (new tracker), a cross-site cookie arrives from a domain you never visited, or one domain writes 60+ cookies in an hour. Once per domain, max 6/hour. Configure in Rules. If notifications don't appear, allow Chrome in System Settings → Notifications.

## Safety rails

- Major US banks and brokerages (Chase, BofA, Fidelity, Schwab, Robinhood, PayPal, …) are on the **whitelist** out of the box: nothing blocks or bulk-deletes them, and single deletes demand a confirm. Edit it in Rules → Whitelist.
- A whitelisted site or company cannot be blocked: block rules, auto-purge and the one-click presets all skip it, and adding it to the whitelist removes any rule that targeted it. `js/trusted.js` holds the company list; `js/authguard.js` is still the single gate in front of every deletion.
- "Most active / most recent" build from live cookie-write tracking that starts at install (rolling 14-day window, capped storage).
- "Purge on close" runs at next browser startup — MV3 can't detect browser close.

## Files

- `manifest.json` — MV3, permissions: cookies, history, storage, alarms
- `sw.js` — service worker: activity logging, block/auto-purge rules
- `dashboard.html/css` — the UI
- `js/data.js` — cookies + history + activity joined into per-domain stats
- `js/viz.js` — canvas visualizations
- `js/editor.js` — CRUD + bulk delete with protected-domain guard
- `js/app.js` — shell, home, domains table, timeline, rules
- `js/orgs.js` — the database: 159 organizations, the 314 domains they set cookies from, their cookie names, and 99 signatures for tracker cookies set on a site's own domain (`_ga`, `_fbp`, `hubspotutk`). Hand-written; nothing is looked up online
- `js/trackerdb.js` — lookups over it: who owns a domain, what kind of company it is (ads, tracking, benign, platform, site tool), which trackers a site carries
- `js/trusted.js` — the whitelist: single sites, and whole companies (Google and everything it owns)
- `js/roster.js` — remembers every company the Home list has shown, so a row never vanishes after its cookies are deleted
- `dev/preview.py`, `dev/mock.js` — open the dashboard as a plain page with made-up data (`python3 dev/preview.py`); not used by the extension

// Preview only: fake browser APIs and made-up data, so the dashboard can be opened
// as a plain web page (see dev/preview.py). Never loaded by the extension itself.
(() => {
  const now = Date.now() / 1000, DAY = 86400;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sites = ["nytimes.com","reddit.com","cnn.com","espn.com","weather.com","imdb.com","ebay.com","wired.com","theverge.com","forbes.com","bbc.com","twitch.tv","stackoverflow.com","zillow.com","yelp.com","etsy.com","target.com","walmart.com","bestbuy.com","hulu.com","allrecipes.com","webmd.com","indeed.com","quora.com","medium.com","npr.org","usatoday.com","foxnews.com","wsj.com","latimes.com"];
  const trackers = [["criteo.com",26,6],["scorecardresearch.com",24,1],["rubiconproject.com",21,5],["adnxs.com",19,4],["taboola.com",17,4],["doubleclick.net",15,3],["pubmatic.com",12,3],["casalemedia.com",9,3],["googleadservices.com",8,2],["demdex.net",7,2],["bluekai.com",6,2],["quantserve.com",5,2],["outbrain.com",4,3],["hotjar.com",3,2]];
  const first = ["github.com","google.com","chase.com","amazon.com","youtube.com","netflix.com","discord.com","apple.com","linkedin.com","spotify.com","gstatic.com","googleusercontent.com"];
  const cookies = [];
  const mk = (domain, name, o = {}) => cookies.push({ domain: "." + domain, name, value: Math.floor(rnd() * 1e12).toString(36), path: "/", secure: true, httpOnly: rnd() < .3, sameSite: o.none ? "no_restriction" : "lax", session: !!o.session, hostOnly: false, storeId: "0", expirationDate: o.session ? undefined : now + (o.days ?? 300) * DAY, ...(o.site ? { partitionKey: { topLevelSite: "https://" + o.site } } : {}) });
  for (const [d, reach, per] of trackers) for (let i = 0; i < reach; i++) for (let j = 0; j < per; j++) mk(d, ["uid","_cc","tuuid","IDE","anj","khaos"][j % 6] + (j > 5 ? j : ""), { site: sites[i % sites.length], none: true, days: 30 + Math.floor(rnd() * 600) });
  for (const d of sites.concat(first)) { const n = 2 + Math.floor(rnd() * 9); for (let j = 0; j < n; j++) mk(d, ["session","prefs","_ga","csrf","locale","theme","ab","cart","consent","sid","tz"][j], { session: j === 0, days: j === 3 ? -5 : 20 + Math.floor(rnd() * 700) }); }
  const hr = Math.floor(Date.now() / 3600000) * 3600000;
  const activity = {};
  for (const [d, reach] of trackers.slice(0, 9)) { activity[d] = {}; for (let h = 0; h < 14 * 24; h++) if (rnd() < .25) activity[d][hr - h * 3600000] = 1 + Math.floor(rnd() * reach); }
  for (const d of first.slice(0, 5)) { activity[d] = {}; for (let h = 0; h < 96; h++) if (rnd() < .2) activity[d][hr - h * 3600000] = 1 + Math.floor(rnd() * 4); }
  const store = {
    activity,
    rules: { block: ["doubleclick.net", "taboola.com", "bluekai.com"], autoPurge: ["criteo.com"], protected: ["chase.com", "github.com"], protectAuth: true, trusted: {} },
    alertCfg: { enabled: true, newTracker: true, crossSite: true, burst: false }, alertLog: [],
    blockStats: { "doubleclick.net": { n: 412, last: Date.now() - 40e3, hours: {} }, "taboola.com": { n: 96, last: Date.now() - 5 * 3600e3, hours: {} }, "bluekai.com": { n: 3, last: Date.now() - 9 * DAY * 1000, hours: {} } },
    deleteLog: [],
  };
  for (const k of Object.keys(store.blockStats)) for (let h = 0; h < 72; h++) if (rnd() < .5) store.blockStats[k].hours[hr - h * 3600000] = Math.floor(rnd() * 12);
  const ev = () => ({ addListener() {}, removeListener() {} });
  const history = sites.concat(first).map((d) => ({ url: "https://www." + d + "/", visitCount: 1 + Math.floor(rnd() * 400), lastVisitTime: Date.now() - Math.floor(rnd() * 20 * DAY * 1000) }));
  // Blocking and deleting act on the fake cookie jar, so the numbers move like the real thing.
  window.chrome = {
    cookies: { getAll: async () => cookies.slice(), remove: async (d) => { const i = cookies.findIndex((c) => d.url && d.url.includes(c.domain.replace(/^\./, "")) && c.name === d.name); if (i >= 0) cookies.splice(i, 1); return d; }, set: async (c) => c, onChanged: ev() },
    history: { search: async () => history },
    storage: { local: { get: async (k) => { const ks = k == null ? Object.keys(store) : [].concat(k); return Object.fromEntries(ks.filter((x) => x in store).map((x) => [x, structuredClone(store[x])])); }, set: async (o) => { Object.assign(store, structuredClone(o)); } }, onChanged: ev() },
    notifications: { create() {}, clear() {}, onClicked: ev(), onButtonClicked: ev() },
    runtime: { getURL: (p) => "/" + p, lastError: null, sendMessage: async () => ({}), onMessage: ev(), getManifest: () => ({ version: "preview" }) },
    tabs: { create: async () => ({}) }, alarms: { create() {}, onAlarm: ev() },
  };
  addEventListener("DOMContentLoaded", () => {
    const b = document.createElement("div");
    b.textContent = "PREVIEW · made-up data, not your browser. Nothing you click here touches real cookies. Reload the page to reset.";
    b.style.cssText = "position:sticky;top:0;z-index:99;background:#e8963e;color:#1a1206;font:600 13px -apple-system,system-ui,sans-serif;padding:8px 16px;text-align:center";
    document.body.prepend(b);
  });
})();

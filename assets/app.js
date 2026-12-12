/* PDC World Championship dashboard. Plain JavaScript, no build step.
   Reads data/site.json (results, draw, stats) and data/profiles.json (player pages). */
"use strict";

const ROUNDS = ["R1", "R2", "R3", "R4", "QF", "SF", "F"];
const ROUND_NAME = { R1: "First round", R2: "Second round", R3: "Third round", R4: "Fourth round", QF: "Quarter-finals", SF: "Semi-finals", F: "Final" };
const ROUND_SHORT = { R1: "R1", R2: "R2", R3: "R3", R4: "R4", QF: "QF", SF: "SF", F: "Final" };
const ROUND_SIZE = { R1: 64, R2: 32, R3: 16, R4: 8, QF: 4, SF: 2, F: 1 };
const PICK_POINTS = { R1: 1, R2: 2, R3: 4, R4: 8, QF: 16, SF: 32, F: 64 };
const PICKS_KEY = "pdcwc2027-picks-v1";
const ORDER = []; // match ids in bracket order: R1-1 … F-1
ROUNDS.forEach(r => { for (let i = 1; i <= ROUND_SIZE[r]; i++) ORDER.push(`${r}-${i}`); });

const FLAGS = {
  ENG: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", SCO: "🏴󠁧󠁢󠁳󠁣󠁴󠁿", WAL: "🏴󠁧󠁢󠁷󠁬󠁳󠁿", IRL: "🇮🇪", NED: "🇳🇱", BEL: "🇧🇪", GER: "🇩🇪", AUT: "🇦🇹", SUI: "🇨🇭",
  POL: "🇵🇱", CZE: "🇨🇿", SVK: "🇸🇰", HUN: "🇭🇺", CRO: "🇭🇷", SRB: "🇷🇸", SLO: "🇸🇮", LTU: "🇱🇹", LAT: "🇱🇻", EST: "🇪🇪",
  FIN: "🇫🇮", SWE: "🇸🇪", NOR: "🇳🇴", DEN: "🇩🇰", ISL: "🇮🇸", FRA: "🇫🇷", ESP: "🇪🇸", POR: "🇵🇹", ITA: "🇮🇹", GRE: "🇬🇷",
  ROU: "🇷🇴", BUL: "🇧🇬", UKR: "🇺🇦", GIB: "🇬🇮", AUS: "🇦🇺", NZL: "🇳🇿", USA: "🇺🇸", CAN: "🇨🇦", BRA: "🇧🇷", ARG: "🇦🇷",
  JPN: "🇯🇵", CHN: "🇨🇳", HKG: "🇭🇰", PHI: "🇵🇭", IND: "🇮🇳", BHR: "🇧🇭", RSA: "🇿🇦", KEN: "🇰🇪", SGP: "🇸🇬", THA: "🇹🇭",
  MAS: "🇲🇾", KOR: "🇰🇷", TPE: "🇹🇼", ISR: "🇮🇱", GUY: "🇬🇾", JAM: "🇯🇲", MEX: "🇲🇽", UZB: "🇺🇿", KAZ: "🇰🇿", BIH: "🇧🇦",
  MAC: "🇲🇴", FRO: "🇫🇴", LUX: "🇱🇺", MLT: "🇲🇹", CYP: "🇨🇾", TUR: "🇹🇷", IDN: "🇮🇩", VIE: "🇻🇳", PER: "🇵🇪", CHI: "🇨🇱", COL: "🇨🇴", ZAF: "🇿🇦",
};

const state = { site: null, profiles: null, byId: {}, players: {}, view: null };

/* ------------------------------------------------------------------ helpers */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v)) ? "–" : Number(v).toFixed(d);
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => a.length ? sum(a) / a.length : null;
const has = v => v !== null && v !== undefined && v !== "";

function ukToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function niceDate(iso, opts = { weekday: "long", day: "numeric", month: "long" }) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
}
function ago(isoTs) {
  if (!isoTs) return "never";
  const mins = Math.round((Date.now() - new Date(isoTs).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h ago`;
  return new Date(isoTs).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function player(pid) { return state.players[pid] || null; }
/* No emoji exists for Northern Ireland. Draw the Ulster Banner, the flag the PDC and Wikipedia use for NI players. */
const ULSTER = `<svg class="flag-svg" viewBox="0 0 30 20" aria-hidden="true"><rect width="30" height="20" fill="#fff"/><path d="M13 0h4v20h-4zM0 8h30v4H0z" fill="#cc0000"/><path d="M15 5.2l1.4 2.4h2.8l-1.4 2.4 1.4 2.4h-2.8L15 14.8l-1.4-2.4h-2.8l1.4-2.4-1.4-2.4h2.8z" fill="#fff" stroke="#cc0000" stroke-width=".4"/><path d="M14.1 8.3h1.6v3.3h-1.6z" fill="#cc0000"/><rect x=".5" y=".5" width="29" height="19" fill="none" stroke="rgba(0,0,0,.25)"/></svg>`;
function flag(code) { if (code === "NIR") return `<span class="flag" title="Northern Ireland" role="img" aria-label="Northern Ireland">${ULSTER}</span>`; return FLAGS[code] ? `<span class="flag" title="${esc(code)}">${FLAGS[code]}</span>` : (code ? `<span class="flag note">${esc(code)}</span>` : ""); }
function pname(pid, { link = true, seed = true, flagOn = true } = {}) {
  const p = player(pid);
  if (!p) return `<span class="note">TBD</span>`;
  const s = seed && p.seed ? `<span class="seed">(${p.seed})</span>` : "";
  const n = link ? `<a href="#/player/${encodeURIComponent(p.id)}">${esc(p.name)}</a>` : esc(p.name);
  return `${flagOn ? flag(p.country) : ""}${s}${n}`;
}
function stat(m, side, key) { return m.stats && m.stats[side] ? m.stats[side][key] : undefined; }
const SR_ACTIVE = () => !!(state.site && state.site.sources.sportradar && state.site.sources.sportradar.enabled && state.site.sources.sportradar.active);

/* ------------------------------------------------------------------ win probability
   With an Elo model in site.json (scripts/elo.py), its ratings and pre-match chances are used.
   Otherwise, a fallback: each player gets a rating on the 3-dart-average scale, a prior from their
   ranking pulled towards their averages at this tournament. Either way, the gap between ratings gives
   the chance of winning a leg, and that is turned into sets and matches exactly. */
const FIRST_TO = { R1: 3, R2: 3, R3: 4, R4: 4, QF: 5, SF: 6, F: 7 };
function priorRating(pid) {
  const p = player(pid) || {};
  const r = p.rank || p.seed;
  return r ? 99.5 - 2.4 * Math.log(r) : 86;
}
/* Rating using only matches played before `beforeId` (or all, if none given). */
function rating(pid, beforeId) {
  const cut = beforeId ? ORDER.indexOf(beforeId) : Infinity;
  const avgs = [];
  for (const m of allMatches()) {
    if (m.status !== "done" || !m.p.includes(pid)) continue;
    if (beforeId) {
      const mm = M(beforeId);
      if (ROUNDS.indexOf(m.round) >= ROUNDS.indexOf(mm.round) && ORDER.indexOf(m.id) >= cut) continue;
      if (m.id === beforeId) continue;
    }
    const a = stat(m, m.p.indexOf(pid), "avg");
    if (has(a)) avgs.push(a);
  }
  const prior = priorRating(pid);
  return (prior * 2 + sum(avgs)) / (2 + avgs.length);
}
function race(k, p) { // chance of reaching k wins first, each point won with probability p
  let total = 0, c = 1;
  for (let j = 0; j < k; j++) {
    if (j > 0) c = c * (k - 1 + j) / j;
    total += c * Math.pow(p, k) * Math.pow(1 - p, j);
  }
  return total;
}
const ELO = () => state.site && state.site.model && state.site.model.kind === "elo" ? state.site.model : null;
function winProb(a, b, round, beforeId) {
  if (!a || !b) return null;
  const mdl = ELO();
  if (mdl) {
    const m = beforeId ? M(beforeId) : null;
    if (m && has(m.p_pre) && m.p[0] === a) return m.p_pre;
    if (m && has(m.p_pre) && m.p[1] === a) return 1 - m.p_pre;
    const ra = (player(a) || {}).rating, rb = (player(b) || {}).rating;
    if (has(ra) && has(rb)) {
      const pl = 1 / (1 + Math.pow(10, -(ra - rb) / mdl.S));
      const f = mdl.upset_floor || 0;
      const damp = has(mdl.sets_damp) ? mdl.sets_damp : 1;
      return f / 2 + (1 - f) * race(FIRST_TO[round] || 3, race(3, 0.5 + damp * (pl - 0.5)));
    }
  }
  const pLeg = 1 / (1 + Math.exp(-(rating(a, beforeId) - rating(b, beforeId)) / 9));
  const raw = race(FIRST_TO[round] || 3, race(3, pLeg));
  // Sets aren't independent (form, nerves), so a pure race overstates favourites: keep a floor of upsets.
  return 0.04 + 0.92 * raw;
}
const pct = v => `${Math.min(99, Math.max(1, Math.round(v * 100)))}%`;
/* The finished match whose winner the model gave the lowest chance, on a given day. */
function shockOf(day) {
  let best = null;
  for (const m of allMatches()) {
    if (m.status !== "done" || m.date !== day) continue;
    const pw = winProb(m.p[m.winner], m.p[1 - m.winner], m.round, m.id);
    if (pw !== null && (!best || pw < best.p)) best = { m, p: pw };
  }
  return best && best.p < 0.45 ? best : null;
}

/* ------------------------------------------------------------------ prize money */
const money = v => v >= 999500 ? `£${(v / 1e6).toFixed(2).replace(/\.?0+$/, "")}m` : v >= 10000 ? `£${Math.round(v / 1000)}k` : `£${Math.round(v).toLocaleString("en-GB")}`;
/* What a player has banked so far, and what one more win would make it. */
function prize(pid) {
  const pm = state.site.prize_money || {};
  const p = player(pid);
  if (!p || !pm.R1) return null;
  if (p.status === "champion") return { banked: pm.W, next: null };
  if (p.status === "out") return { banked: pm[p.eliminated_in] || 0, next: null };
  const r = ROUNDS[Math.min(p.won, ROUNDS.length - 1)];
  const nextKey = p.won + 1 < ROUNDS.length ? ROUNDS[p.won + 1] : "W";
  return { banked: pm[r], next: pm[nextKey] };
}

/* ------------------------------------------------------------------ data */
async function load() {
  const bust = `?t=${Math.floor(Date.now() / 60000)}`; // GitHub Pages caches for 10 min; refresh at most each minute
  const res = await fetch(`data/site.json${bust}`);
  if (!res.ok) throw new Error("site.json not found");
  const site = await res.json();
  state.site = site;
  state.players = site.players || {};
  state.byId = {};
  for (const m of site.matches) {
    m.stats = m.stats || [{}, {}];
    m.score = m.score || [null, null];
    state.byId[m.id] = m;
  }
  // Fill any gaps so the bracket always has 127 matches.
  for (const id of ORDER) {
    if (!state.byId[id]) {
      const [r, i] = id.split("-");
      state.byId[id] = { id, round: r, index: Number(i) - 1, p: [null, null], score: [null, null], winner: null, status: "tbd", stats: [{}, {}] };
    }
  }
}
async function loadProfiles() {
  if (state.profiles) return state.profiles;
  try {
    const res = await fetch(`data/profiles.json?t=${Math.floor(Date.now() / 3600000)}`);
    state.profiles = res.ok ? await res.json() : {};
  } catch { state.profiles = {}; }
  return state.profiles;
}
const M = id => state.byId[id];
const allMatches = () => ORDER.map(M);
const done = () => allMatches().filter(m => m.status === "done");

/* Per-player tournament totals, optionally for one round. */
function playerTotals(roundFilter = "all") {
  const t = {};
  for (const m of done()) {
    if (roundFilter !== "all" && m.round !== roundFilter) continue;
    m.p.forEach((pid, side) => {
      if (!pid) return;
      const r = t[pid] || (t[pid] = { pid, played: 0, won: 0, avgs: [], best: null, n180: 0, n140: 0, n100: 0, coHi: null, co100: 0, coPcts: [], coN: 0, legsF: 0, legsA: 0, has: {} });
      r.played++;
      if (m.winner === side) r.won++;
      const s = m.stats[side] || {};
      if (has(s.avg)) { r.avgs.push(s.avg); r.best = Math.max(r.best ?? 0, s.avg); }
      for (const [k, f] of [["n180", "n180"], ["n140", "n140"], ["n100", "n100"], ["co_100", "co100"], ["co_n", "coN"]]) {
        if (has(s[k])) { r[f] += s[k]; r.has[f] = true; }
      }
      if (has(s.co_hi)) r.coHi = Math.max(r.coHi ?? 0, s.co_hi);
      if (has(s.co_pct)) r.coPcts.push(s.co_pct);
      for (const st of m.sets || []) {
        if (Number.isInteger(st[side]) && Number.isInteger(st[1 - side])) { r.legsF += st[side]; r.legsA += st[1 - side]; }
      }
    });
  }
  for (const r of Object.values(t)) {
    r.avg = mean(r.avgs);
    r.coPct = mean(r.coPcts);
  }
  return t;
}

/* ------------------------------------------------------------------ chrome */
function renderTopbar() {
  const s = state.site;
  const d = done();
  const avgs = d.flatMap(m => [stat(m, 0, "avg"), stat(m, 1, "avg")]).filter(has);
  const n180 = sum(d.flatMap(m => [stat(m, 0, "n180") || 0, stat(m, 1, "n180") || 0]));
  const items = [
    ["Round", ROUND_NAME[s.current_round] || "–"],
    ["Matches played", `${d.length}<span class="note"> / 127</span>`],
    ["Tournament avg", avgs.length ? fmt(mean(avgs)) : "–"],
  ];
  if (SR_ACTIVE()) items.push(["180s", n180]);
  const champ = Object.values(state.players).find(p => p.status === "champion");
  if (champ) items.unshift(["Champion", esc(champ.name)]);
  $("#topbar").innerHTML = items.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
}

function renderFooter() {
  const s = state.site.sources;
  const parts = [];
  if (s.wikipedia && s.wikipedia.enabled) {
    parts.push(`Draw, results, averages and player profiles from <a href="${esc(s.wikipedia.url || "https://en.wikipedia.org")}">Wikipedia</a>, available under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.`);
  }
  if (SR_ACTIVE()) parts.push(`Match statistics from Sportradar.`);
  $("#footer").innerHTML = `
    <p>Data updated ${esc(ago(state.site.generated_at))} · checked every 10 minutes during play.</p>
    <p>${parts.join(" ")}</p>
    <p>Unofficial fan site. Not affiliated with or endorsed by the PDC. <a href="#/about">About and credits</a> · <a href="https://github.com/jakeb711/darts-champs">Source on GitHub</a>.</p>`;
}

/* ------------------------------------------------------------------ About and credits */
function renderAbout() {
  const s = state.site.sources || {};
  const wurl = (s.wikipedia && s.wikipedia.url) || "https://en.wikipedia.org/wiki/PDC_World_Darts_Championship";
  return `<h2>About and credits</h2>
    <div class="about">
    <section class="msec"><h3>What this is</h3>
      <p>Darts Champs is an unofficial fan dashboard for the PDC World Darts Championship at Alexandra Palace. It is not affiliated with, endorsed by or connected to the Professional Darts Corporation, Sportradar, Wikipedia or any broadcaster or bookmaker. Names of players and events are used only to describe them.</p>
      <p>The data updates about every 10 minutes during play. Results can lag the TV by up to 15 minutes, and match stats by up to 20.</p></section>

    <section class="msec"><h3>Where the data comes from</h3>
      <ul>
        <li><b>Draw, results, set scores, averages, player profiles and past results</b> come from <a href="https://en.wikipedia.org/">Wikipedia</a> (this year's article: <a href="${esc(wurl)}">${esc((s.wikipedia && s.wikipedia.article) || "PDC World Darts Championship")}</a>; past results from the articles on PDC majors and European Tour events since 2018). Wikipedia text is available under the <a href="https://creativecommons.org/licenses/by-sa/4.0/">Creative Commons Attribution-ShareAlike 4.0</a> licence. Credit goes to the Wikipedia contributors; see each article's history for the authors. Data adapted from Wikipedia is shared under the same licence. It's published in this site's <a href="https://github.com/jakeb711/darts-champs/tree/main/data">data folder</a>.</li>
        <li><b>Order of Merit</b> figures come from Wikipedia's copy of the PDC's ranking table, under the same licence.</li>
        <li><b>Player photos</b> come from <a href="https://commons.wikimedia.org/">Wikimedia Commons</a>. Each player page links to the photo's own page, which gives its author and licence.</li>
        <li><b>Match statistics</b> (180s, checkouts, 100+ and 140+ scores, and averages where Wikipedia has none) come from Sportradar.</li>
        <li><b>Bookmaker prices</b> come from the OddsPapi API. The site shows only chances with the bookmakers' margin taken out, never odds, and links to no bookmaker.</li>
      </ul></section>

    <section class="msec"><h3>The predictions</h3>
      <p>Win chances, title odds and the storylines' "upset" tags come from an Elo model of past PDC results plus each player's scoring and form at this tournament. <a href="#/odds">How the model works, and how it did on past World Championships</a>. It's a guide for fans, not betting advice.</p>
      <p class="note">If you bet, please do so responsibly. 18+ only. For free, confidential support visit <a href="https://www.begambleaware.org/">BeGambleAware.org</a>.</p></section>

    <section class="msec"><h3>Your data</h3>
      <p>The site has no accounts, cookies or tracking. Your bracket picks, friends league and theme are kept only in your own browser. A share link carries your picks in the link itself.</p></section>

    <section class="msec"><h3>Corrections</h3>
      <p>Spotted something wrong? Results come from Wikipedia, so a fix there reaches this site at the next update. For problems with the site itself, <a href="https://github.com/jakeb711/darts-champs/issues">open an issue on GitHub</a>.</p></section>
    </div>`;
}

/* ------------------------------------------------------------------ match page (#/match/R1-3) */
const lastName = pid => { const p = player(pid); return p ? p.name.split(" ").slice(-1)[0] : "TBC"; };
/* Running set score after each set, and the biggest deficit each side came back from. */
function setRun(m) {
  const sets = (m.sets || []).filter(st => Number.isInteger(st[0]) && Number.isInteger(st[1]));
  let x = 0, y = 0;
  const run = sets.map(st => { if (st[0] > st[1]) x++; else if (st[1] > st[0]) y++; return [x, y]; });
  const down = [0, 1].map(side => Math.max(0, ...run.map(r => r[1 - side] - r[side])));
  return { sets, run, down };
}
const STAT_ROWS = [["avg", "3-dart average", 2], ["n180", "180s", 0], ["n140", "140+", 0], ["n100", "100+", 0],
  ["co_pct", "Checkout %", 1], ["co_n", "Checkouts", 0], ["co_hi", "Highest checkout", 0], ["co_100", "100+ checkouts", 0]];
/* Two values side by side, each with a bar sized by its share of the pair. */
function duel(label, a, b, d, unit = "") {
  if (!has(a) && !has(b)) return "";
  const va = Number(a) || 0, vb = Number(b) || 0, tot = va + vb;
  const wa = tot ? (va / tot) * 100 : 50;
  const best = has(a) && has(b) && va !== vb ? (va > vb ? 0 : 1) : -1;
  return `<div class="duel"><span class="dv ${best === 0 ? "best" : ""}">${has(a) ? fmt(a, d) + unit : "–"}</span><span class="dl">${label}</span><span class="dv r ${best === 1 ? "best" : ""}">${has(b) ? fmt(b, d) + unit : "–"}</span>
    <span class="dbar" aria-hidden="true"><i class="a" style="width:${wa.toFixed(1)}%"></i><i class="b" style="width:${(100 - wa).toFixed(1)}%"></i></span></div>`;
}
function renderMatch(id) {
  const m = M(id);
  if (!m || (!m.p[0] && !m.p[1])) return `<p class="empty">That match isn't in the draw yet. <a href="#/today">Back to today</a></p>`;
  const [a, b] = m.p;
  const isDone = m.status === "done", live = m.status === "live";
  const bestOf = (FIRST_TO[m.round] || 3) * 2 - 1;
  const scoreTxt = isDone || live ? `${m.score[0] ?? 0}–${m.score[1] ?? 0}` : "v";
  const status = live ? `<span class="badge live">Live</span>` : isDone ? `<span class="badge done">Result</span>` : `<span class="badge">${esc(m.time || "TBC")}</span>`;
  const head = `<div class="mhead mpage">
      <div class="pl ${isDone && m.winner === 0 ? "won" : ""}">${a ? pname(a) : "TBC"}</div>
      <div class="big">${esc(scoreTxt)}</div>
      <div class="pl ${isDone && m.winner === 1 ? "won" : ""}">${b ? pname(b) : "TBC"}</div></div>`;

  // Before the match: the model's chance (and the bookmakers', margin taken out)
  let chance = "";
  if (a && b) {
    const pa = isDone ? winProb(a, b, m.round, m.id) : winProb(a, b, m.round);
    if (pa !== null) {
      const shock = isDone && (m.winner === 0 ? pa : 1 - pa) < 0.35;
      chance = `<section class="msec"><h3>${isDone ? "Before the match" : "Win chance"}</h3>
        <div class="prob big-prob"><span class="pa">${pct(pa)}</span><span class="pbar"><i style="width:${(pa * 100).toFixed(1)}%"></i></span><span class="pb">${pct(1 - pa)}</span></div>
        <div class="setkey"><span>${esc(lastName(a))}</span><span></span><span>${esc(lastName(b))}</span></div>
        <p class="note">${isDone ? "The model's chance before the first dart" : "The model's chance"}, from Elo ratings and form. <a href="#/odds">How it works</a></p>
        ${m.market && has(m.market.p) ? `<p class="note">Bookmakers, margin taken out: ${pct(m.market.p)}–${pct(1 - m.market.p)}. 18+, BeGambleAware.org</p>` : ""}
        ${shock ? `<p><span class="tag bad">Upset</span> The model gave ${esc(player(m.p[m.winner]).name)} a ${pct(m.winner === 0 ? pa : 1 - pa)} chance.</p>` : ""}</section>`;
    }
  }

  // Set by set
  const { sets, run, down } = setRun(m);
  let setsHtml = "";
  if (sets.length) {
    const maxLegs = Math.max(3, ...sets.flat());
    const rows = sets.map((st, i) => {
      const w = st[0] > st[1] ? 0 : st[1] > st[0] ? 1 : -1;
      return `<div class="setrow ${w === 0 ? "wa" : w === 1 ? "wb" : ""}">
        <span class="sl">${st[0]}</span><span class="sbar l"><i style="width:${(st[0] / maxLegs * 100).toFixed(0)}%"></i></span>
        <span class="sn">Set ${i + 1}<br><b>${run[i][0]}–${run[i][1]}</b></span>
        <span class="sbar r"><i style="width:${(st[1] / maxLegs * 100).toFixed(0)}%"></i></span><span class="sl r">${st[1]}</span></div>`;
    }).join("");
    const legs = [sum(sets.map(x => x[0])), sum(sets.map(x => x[1]))];
    const notes = [];
    if (isDone && down[m.winner] >= 2) notes.push(`${esc(player(m.p[m.winner]).name)} came back from ${down[m.winner]} sets down.`);
    if (isDone && m.score[1 - m.winner] === (FIRST_TO[m.round] || 3) - 1) notes.push("It went to a deciding set.");
    setsHtml = `<section class="msec"><h3>Set by set</h3>
      <div class="setkey"><span>${esc(lastName(a))}'s legs</span><span>Sets</span><span>${esc(lastName(b))}'s legs</span></div>
      <div class="sets">${rows}</div>
      <p class="note">Legs ${legs[0]}–${legs[1]} overall. Best of ${bestOf} sets, each set first to 3 legs.${notes.length ? " " + notes.join(" ") : ""}</p></section>`;
  }

  // Match stats side by side
  const statRows = STAT_ROWS.map(([k, label, d]) => duel(label, stat(m, 0, k), stat(m, 1, k), d, k === "co_pct" ? "%" : "")).join("");
  const statsHtml = statRows ? `<section class="msec"><h3>Match stats</h3><div class="duels">${statRows}</div></section>`
    : (isDone ? `<section class="msec"><h3>Match stats</h3><p class="note">No stats for this match yet.</p></section>` : "");

  // Tournament so far and all-time record
  let formHtml = "";
  if (a && b) {
    const tot = playerTotals("all"), ta = tot[a] || {}, tb = tot[b] || {};
    const rows = [duel("Matches won", ta.won, tb.won, 0), duel("Average", ta.avg, tb.avg, 2), duel("Best match average", ta.best, tb.best, 2),
      duel("180s", ta.has && ta.has.n180 ? ta.n180 : null, tb.has && tb.has.n180 ? tb.n180 : null, 0), duel("Legs won", ta.legsF, tb.legsF, 0)].join("");
    const h = state.h2h || { pairs: {} };
    const key = [a, b].sort().join("|"), rec = h.pairs && h.pairs[key];
    const flip = key.split("|")[0] !== a;
    const allTime = rec ? `<p>All-time head-to-head: <b>${esc(lastName(a))} ${rec.w[flip ? 1 : 0]}–${rec.w[flip ? 0 : 1]} ${esc(lastName(b))}</b> <span class="note">(PDC majors and European Tour since ${h.from || 2018})</span></p>`
      : (state.h2h && !state.h2h.missing ? `<p class="note">No meetings between them in our past results (PDC majors and European Tour since ${h.from || 2018}).</p>` : "");
    formHtml = `<section class="msec"><h3>At this tournament so far</h3>${tot[a] || tot[b] ? `<div class="duels">${rows}</div>` : `<p class="note">Neither has finished a match here yet.</p>`}
      ${allTime}<p><a href="#/h2h/${encodeURIComponent(a)}/${encodeURIComponent(b)}">Full head-to-head →</a></p></section>`;
  }

  // What's next for the winner
  let nextHtml = "";
  const nid = nextOf(m.id);
  if (nid) {
    const nm = M(nid);
    const sib = M(`${m.round}-${(m.index ^ 1) + 1}`);
    const who = isDone ? pname(m.p[m.winner]) : "The winner";
    const opp = sib && sib.status === "done" ? pname(sib.p[sib.winner]) : sib && (sib.p[0] || sib.p[1]) ? `the winner of ${pname(sib.p[0], { flagOn: false })} v ${pname(sib.p[1], { flagOn: false })}` : "TBC";
    nextHtml = `<section class="msec"><h3>Next</h3><p>${who} plays ${opp} in the ${ROUND_NAME[nm.round].toLowerCase()}${nm.date ? `, ${niceDate(nm.date, { weekday: "short", day: "numeric", month: "short" })}` : ""}. <a href="#/match/${nid}">Match page →</a></p></section>`;
  } else if (isDone) nextHtml = `<section class="msec"><p><b>${pname(m.p[m.winner])} is the world champion.</b></p></section>`;

  return `<p><a href="#/today${m.date ? "/" + m.date : ""}" data-back>← Back</a></p>
    <div class="mcard">
      <div class="meta"><span>${ROUND_NAME[m.round]}${m.match_no ? ` · match ${m.match_no}` : ""} · best of ${bestOf} sets</span>${status}</div>
      ${head}
      <p class="note center">${m.date ? niceDate(m.date) : "Date TBC"}${m.time ? ` · session from ${esc(m.time)}` : ""}${m.planned && !isDone ? ` · listed ${esc(m.planned.slice(11))}` : ""} · UK time</p>
    </div>
    <div class="mgrid">${setsHtml}${statsHtml}${chance}${formHtml}${nextHtml}</div>`;
}
function box(html) {
  const modal = $("#modal");
  modal.innerHTML = `<div class="box" role="dialog" aria-modal="true"><button class="close" aria-label="Close">×</button>${html}</div>`;
  modal.hidden = false;
  $(".close", modal).focus();
}
function closeBox() { $("#modal").hidden = true; $("#modal").innerHTML = ""; }
document.addEventListener("click", e => {
  if (e.target.id === "modal" || e.target.closest(".close")) closeBox();
  else if (e.target.closest("#modal a")) closeBox();
});
document.addEventListener("click", e => {
  const bk = e.target.closest("[data-back]");
  if (bk && route.prev) { e.preventDefault(); history.back(); return; }
  const sc = e.target.closest("[data-scroll]");
  if (sc) { e.preventDefault(); const el = document.getElementById(sc.dataset.scroll); if (el) el.scrollIntoView({ behavior: "smooth" }); }
});
document.addEventListener("keydown", e => { if (e.key === "Escape") closeBox(); });

/* ------------------------------------------------------------------ Today */
/* ------------------------------------------------------------------ estimated start times
   Each match's start, estimated from its listed start (Sportradar or the bookmakers), the order of
   play and how long matches of its length usually take. On the day, a match in play pushes back
   the ones after it by its expected remaining time. */
const SET_MIN = 12, CHANGEOVER_MIN = 8;
function expSetsLeft(k, a, b, p = 0.5) { // expected sets still to play from a score of a-b in a race to k
  const memo = {};
  const f = (x, y) => {
    if (x >= k || y >= k) return 0;
    const key = x * 16 + y;
    if (memo[key] === undefined) memo[key] = 1 + p * f(x + 1, y) + (1 - p) * f(x, y + 1);
    return memo[key];
  };
  return f(a, b);
}
function ukNow() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, min: Number(parts.hour) % 24 * 60 + Number(parts.minute) };
}
const toMin = hhmm => hhmm && /^\d{1,2}:\d{2}/.test(hhmm) ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) : null;
const fromMin = v => { const r = Math.round(v / 5) * 5; return `${String(Math.floor(r / 60) % 24).padStart(2, "0")}:${String(r % 60).padStart(2, "0")}`; };
function estimateStarts(list, day) {
  const now = ukNow();
  // Push estimates back from live progress only while the data is fresh; stale data would mislead.
  const fresh = Date.now() - new Date(state.site.generated_at).getTime() < 45 * 60 * 1000;
  const isToday = now.date === day && fresh;
  const out = {};
  let cursor = null;
  for (const m of list.slice().sort((a, b) => (a.match_no || 999) - (b.match_no || 999))) {
    const k = FIRST_TO[m.round] || 3;
    const p = has(m.p_now) ? m.p_now : 0.5;
    const planned = m.planned && m.planned.slice(0, 10) === day ? toMin(m.planned.slice(11)) : null;
    if (cursor === null) cursor = toMin(m.time);
    if (m.status === "done") {
      if (isToday) cursor = Math.max(cursor ?? 0, now.min);
      continue;
    }
    if (m.status === "live") {
      const left = expSetsLeft(k, m.score[0] || 0, m.score[1] || 0, p);
      cursor = Math.max(cursor ?? 0, now.min) + Math.max(5, (left - 0.5) * SET_MIN) + CHANGEOVER_MIN;
      continue;
    }
    let est = Math.max(planned ?? cursor ?? 0, cursor ?? 0);
    if (est === 0 && planned === null && cursor === null) continue;
    const next = isToday && est <= now.min;
    if (next) est = now.min;
    out[m.id] = { est: fromMin(est), next, planned: planned !== null ? fromMin(planned) : null };
    cursor = est + expSetsLeft(k, 0, 0, p) * SET_MIN + CHANGEOVER_MIN;
  }
  return out;
}
function matchCard(m, est) {
  const live = m.status === "live";
  const e = est && est[m.id];
  const when = e ? (e.next ? "Next up" : `~${e.est} est.`) : esc(m.time || "TBC");
  const whenTip = e ? (e.next ? "Should start any minute" : `Estimated start, UK time${e.planned && e.planned !== e.est ? `. Listed for ${e.planned}, pushed back by earlier matches` : ""}`) : "";
  const badge = live ? `<span class="badge live">Live</span>` : m.status === "done" ? `<span class="badge done">Result</span>` : `<span class="badge${e ? " est" : ""}" title="${esc(whenTip)}">${when}</span>`;
  const row = side => {
    const cls = m.winner === null || m.winner === undefined ? "" : (m.winner === side ? "win" : "lose");
    const sc = m.status === "done" || live ? (m.score[side] ?? "") : "";
    const avg = stat(m, side, "avg");
    return `<div class="row ${cls}"><span class="name">${pname(m.p[side])}</span><span class="score">${esc(sc)}</span><span class="avg">${has(avg) ? fmt(avg) : ""}</span></div>`;
  };
  let statline = "";
  if (m.status === "done" && SR_ACTIVE() && has(stat(m, 0, "n180"))) {
    statline = `<div class="statline">
      <span>180s <b>${stat(m, 0, "n180") ?? "–"}–${stat(m, 1, "n180") ?? "–"}</b></span>
      <span>Checkout % <b>${fmt(stat(m, 0, "co_pct"), 0)}–${fmt(stat(m, 1, "co_pct"), 0)}</b></span>
      <span>High CO <b>${stat(m, 0, "co_hi") ?? "–"}–${stat(m, 1, "co_hi") ?? "–"}</b></span></div>`;
  }
  let probLine = "";
  if ((m.status === "scheduled" || m.status === "live") && m.p[0] && m.p[1]) {
    const pa = winProb(m.p[0], m.p[1], m.round);
    probLine = `<div class="prob" title="${ELO() ? "Chance of winning, from Elo ratings built on past PDC results and form at this tournament" : "Chance of winning, from a simple model of ranking and averages at this tournament"}">
      <span class="pa">${pct(pa)}</span><span class="pbar"><i style="width:${(pa * 100).toFixed(1)}%"></i></span><span class="pb">${pct(1 - pa)}</span></div>${m.market && has(m.market.p) ? `<div class="mkt note">Bookmakers: ${pct(m.market.p)}–${pct(1 - m.market.p)}</div>` : ""}`;
  }
  return `<article class="card" data-match="${m.id}">
    <div class="meta"><span>${ROUND_NAME[m.round]}${m.match_no ? ` · match ${m.match_no}` : ""}</span>${badge}</div>
    ${row(0)}${row(1)}${statline}${probLine}</article>`;
}

/* ------------------------------------------------------------------ storylines
   Short notes on a day's matches, worked out from the results: seeds out or in trouble, first wins,
   big averages, comebacks, records. Past World Championships come from the model's results (2018 on). */
function storylines(day) {
  const out = [];
  const add = (score, tag, cls, html, m) => out.push({ score, tag, cls, html, m });
  const all = allMatches();
  const dayMs = all.filter(m => m.date === day && m.p[0] && m.p[1]);
  const before = all.filter(m => m.status === "done" && m.date && m.date < day);
  const prevBestAvg = Math.max(0, ...before.flatMap(m => [stat(m, 0, "avg"), stat(m, 1, "avg")]).filter(has));
  const name = pid => pname(pid);
  const seedTxt = () => ""; // the seed already shows next to the name
  let dayBest = null;
  for (const m of dayMs) {
    const ft = FIRST_TO[m.round] || 3;
    if (m.status === "live") {
      for (const side of [0, 1]) {
        const p = player(m.p[side]), sa = m.score[side] || 0, sb = m.score[1 - side] || 0;
        if (p && p.seed && sb > sa) add(90 - p.seed, "Seed in trouble", "bad", `${seedTxt(m.p[side])}${name(m.p[side])} trails ${name(m.p[1 - side])} ${sa}–${sb}${sb === ft - 1 ? ", one set from going out" : ""}.`, m);
      }
      continue;
    }
    if (m.status !== "done") continue;
    const w = m.winner, W = m.p[w], L = m.p[1 - w], pw = player(W), pl = player(L);
    const sc = `${m.score[w]}–${m.score[1 - w]}`;
    // Seeds
    if (pl && pl.seed) add(100 - pl.seed, "Seed out", "bad", `${seedTxt(L)}${name(L)} is out, beaten ${sc} by ${name(W)}.`, m);
    else if (pw && pw.seed && m.score[1 - w] === ft - 1) add(40 - pw.seed / 2, "Close call", "", `${seedTxt(W)}${name(W)} survived a deciding set against ${name(L)}.`, m);
    // Comeback
    const { down } = setRun(m);
    if (down[w] >= 2) add(60, "Comeback", "good", `${name(W)} came from ${down[w]} sets down to beat ${name(L)} ${sc}.`, m);
    // First World Championship win / debut
    if (pw && pw.wc) {
      const prior = pw.wc.years.length;
      if (pw.won === 1 || m.round === "R1") {
        if (pw.wc.wins === 0 && !prior) add(55, "Debut win", "good", `${name(W)} won on World Championship debut.`, m);
        else if (pw.wc.wins === 0) add(58, "First win", "good", `${name(W)}'s first World Championship win, at appearance number ${prior + 1}.`, m);
      }
    }
    // Averages
    for (const side of [0, 1]) {
      const av = stat(m, side, "avg"), pid = m.p[side], p = player(pid);
      if (!has(av)) continue;
      if (!dayBest || av > dayBest.av) dayBest = { av, pid, m, side };
      if (av >= 100) {
        const pb = p && p.wc && has(p.wc.best_avg) && av > p.wc.best_avg;
        const lost = side !== w;
        add(30 + (av - 100) * 3 + (pb ? 15 : 0) + (lost ? 10 : 0), "100+ average", "", `${name(pid)} averaged <b>${fmt(av)}</b>${lost ? ` and still lost to ${name(m.p[w])}` : ` against ${name(m.p[1 - side])}`}${pb ? `, a best at the World Championship (since ${p.wc.from})` : ""}.`, m);
      }
      const n180 = stat(m, side, "n180");
      if (has(n180) && n180 >= 8) add(25 + n180, "180s", "", `${name(pid)} hit ${n180} 180s against ${name(m.p[1 - side])}.`, m);
      const hi = stat(m, side, "co_hi");
      if (has(hi) && hi >= 150) add(hi === 170 ? 70 : 20 + (hi - 150), hi === 170 ? "Big fish" : "Big finish", "", `${name(pid)} checked out ${hi}${hi === 170 ? ", the maximum" : ""}.`, m);
    }
  }
  if (dayBest && dayBest.av > prevBestAvg && before.length) add(65, "Tournament best", "good", `${name(dayBest.pid)}'s ${fmt(dayBest.av)} is the best average of the tournament so far.`, dayBest.m);
  // Still to come: the closest match on paper
  const ahead = dayMs.filter(m => m.status === "scheduled").map(m => ({ m, p: winProb(m.p[0], m.p[1], m.round) })).filter(x => x.p !== null);
  if (ahead.length) {
    const c = ahead.sort((x, y) => Math.abs(x.p - 0.5) - Math.abs(y.p - 0.5))[0];
    if (Math.abs(c.p - 0.5) < 0.12) add(35, "Too close to call", "", `${name(c.m.p[0])} v ${name(c.m.p[1])} is the tightest match still to come today on the model, ${pct(c.p)}–${pct(1 - c.p)}.`, c.m);
  }
  return out.sort((x, y) => y.score - x.score);
}
function storylinesHtml(day) {
  const st = storylines(day);
  if (!st.length) return "";
  const show = st.slice(0, 6);
  return `<section class="stories"><h3>Storylines</h3><ul>${show.map(x => `<li${x.m ? ` data-match="${x.m.id}"` : ""}><span class="tag ${x.cls}">${esc(x.tag)}</span> <span>${x.html}</span></li>`).join("")}</ul>
    ${st.length > show.length ? `<details><summary class="note">${st.length - show.length} more</summary><ul>${st.slice(6).map(x => `<li${x.m ? ` data-match="${x.m.id}"` : ""}><span class="tag ${x.cls}">${esc(x.tag)}</span> <span>${x.html}</span></li>`).join("")}</ul></details>` : ""}
    ${st.some(x => /Debut|First win/.test(x.tag)) ? `<p class="note">Debuts and first wins count World Championships from 2018 on.</p>` : ""}</section>`;
}

function renderToday(param) {
  const dated = allMatches().filter(m => m.date && (m.p[0] || m.p[1]));
  const days = [...new Set(dated.map(m => m.date))].sort();
  const today = ukToday();
  let day = param && days.includes(param) ? param : null;
  if (!day) day = days.includes(today) ? today : (days.filter(d => d <= today).pop() || days[0]);
  if (!day) {
    return `<h2>Today</h2><p class="empty">No order of play has been published yet. Check back once the draw is out.</p>`;
  }
  const idx = days.indexOf(day);
  const list = dated.filter(m => m.date === day).sort((a, b) => (a.time || "99").localeCompare(b.time || "99") || (a.match_no || 999) - (b.match_no || 999));
  const sessions = {};
  for (const m of list) {
    const h = m.time ? Number(m.time.slice(0, 2)) : null;
    const key = h === null ? "Order of play" : h < 17 ? `Afternoon session · ${m.time}` : `Evening session · ${m.time}`;
    const k2 = h === null ? key : (h < 17 ? "a" : "e");
    (sessions[k2] = sessions[k2] || { title: key, list: [] }).list.push(m);
  }
  const playedToday = list.filter(m => m.status === "done").length;
  const shock = shockOf(day);
  const shockHtml = shock ? `<div class="shock" data-match="${shock.m.id}"><span class="badge shockb">Shock of the day</span>
    <span>${pname(shock.m.p[shock.m.winner])} beat ${pname(shock.m.p[1 - shock.m.winner])} ${shock.m.score[shock.m.winner]}–${shock.m.score[1 - shock.m.winner]}. The model gave them a <b>${pct(shock.p)}</b> chance.</span></div>` : "";
  return `
    <div class="toolbar">
      <div class="day-nav">
        <button class="btn" data-day="${days[idx - 1] || ""}" ${idx <= 0 ? "disabled" : ""} aria-label="Previous day">←</button>
        <strong>${day === today ? "Today, " : ""}${niceDate(day)}</strong>
        <button class="btn" data-day="${days[idx + 1] || ""}" ${idx >= days.length - 1 ? "disabled" : ""} aria-label="Next day">→</button>
      </div>
      <span class="note">${playedToday} of ${list.length} matches finished · updated ${esc(ago(state.site.generated_at))}</span>
    </div>
    ${shockHtml}
    ${storylinesHtml(day)}
    ${Object.values(sessions).map(s => { const est = estimateStarts(s.list, day); return `<p class="session">${esc(s.title)}</p><div class="cards">${s.list.map(m => matchCard(m, est)).join("")}</div>`; }).join("")}
    <p class="note" style="margin-top:16px">Numbers to the right of each name are 3-dart averages. Win chances come from ${ELO() ? `Elo ratings built on past PDC results plus form at this tournament (<a href="#/odds">how it works</a>)` : "a simple model of ranking and averages at this tournament"}, so treat them as a guide. Start times are UK time. "est." times are estimates from the listed start and how long earlier matches are likely to run. Tap a match for its page: set by set, both players' stats side by side, and what comes next.</p>`;
}

/* ------------------------------------------------------------------ Bracket (shared by the predictor) */
const QUARTERS = [
  { key: "q1", label: "1st quarter", from: 0 }, { key: "q2", label: "2nd quarter", from: 1 },
  { key: "q3", label: "3rd quarter", from: 2 }, { key: "q4", label: "4th quarter", from: 3 },
  { key: "finals", label: "Quarter-finals to final" },
];
/* Which matches, by column, a bracket section shows. A quarter is 32 players: R1 to its quarter-final. */
function sectionColumns(key) {
  if (key === "finals") return [["QF", 0, 4], ["SF", 0, 2], ["F", 0, 1]];
  const q = QUARTERS.find(x => x.key === key).from;
  return [["R1", q * 16, 16], ["R2", q * 8, 8], ["R3", q * 4, 4], ["R4", q * 2, 2], ["QF", q, 1]];
}
function bracketGrid(key, cellFn) {
  const cols = sectionColumns(key);
  const rowsTotal = cols[0][2] * 2; // grid rows
  let html = `<div class="bracket" style="grid-template-columns:repeat(${cols.length}, auto);grid-template-rows:auto repeat(${rowsTotal}, minmax(28px, auto))">`;
  cols.forEach(([r], ci) => { html += `<div class="col-head" style="grid-column:${ci + 1};grid-row:1">${ROUND_NAME[r]}</div>`; });
  cols.forEach(([r, start, n], ci) => {
    const span = rowsTotal / n;
    for (let k = 0; k < n; k++) {
      const id = `${r}-${start + k + 1}`;
      html += `<div style="grid-column:${ci + 1};grid-row:${2 + k * span} / span ${span};display:flex;align-items:center">${cellFn(M(id))}</div>`;
    }
  });
  return html + `</div>`;
}
function resultCell(m) {
  const side = s => {
    const pid = m.p[s];
    const cls = !pid ? "tbd" : m.winner === null || m.winner === undefined ? "" : (m.winner === s ? "win" : "lose");
    const sc = m.status === "done" || m.status === "live" ? (m.score[s] ?? "") : "";
    return `<div class="side ${cls}"><span class="nm">${pid ? pname(pid, { link: false }) : "TBD"}</span><span class="sc">${esc(sc)}</span></div>`;
  };
  return `<div class="bm ${m.status === "live" ? "live" : ""}" data-match="${m.id}" title="${esc(ROUND_NAME[m.round])}">${side(0)}${side(1)}</div>`;
}
function sectionPicker(cur, base) {
  return `<div class="seg" role="group" aria-label="Bracket section">${QUARTERS.map(q => `<button aria-pressed="${q.key === cur}" data-go="${base}/${q.key}">${q.label}</button>`).join("")}</div>`;
}
function defaultSection() {
  const s = state.site.current_round;
  return ["QF", "SF", "F"].includes(s) ? "finals" : "q1";
}
function renderBracket(param) {
  const key = QUARTERS.some(q => q.key === param) ? param : defaultSection();
  const warn = state.site.bracket_order_reliable ? "" : `<p class="warn">The full draw isn't on Wikipedia yet, so matches are shown in order of play rather than draw position.</p>`;
  return `<h2>Bracket</h2><p class="lead">All 128 players, with each winner moving on as results come in. Click a match for its stats.</p>
    ${warn}<div class="toolbar">${sectionPicker(key, "#/bracket")}</div>
    <div class="bracket-wrap">${bracketGrid(key, resultCell)}</div>`;
}

/* ------------------------------------------------------------------ Leaderboards */
const LB_COLS = [
  { k: "avg", label: "Average", d: 2, title: "Mean of the player's match 3-dart averages" },
  { k: "best", label: "Best match avg", d: 2 },
  { k: "n180", label: "180s", d: 0, sr: true },
  { k: "n140", label: "140+", d: 0, sr: true },
  { k: "n100", label: "100+", d: 0, sr: true },
  { k: "coPct", label: "Checkout %", d: 1, sr: true },
  { k: "coHi", label: "High checkout", d: 0, sr: true },
  { k: "co100", label: "100+ checkouts", d: 0, sr: true },
  { k: "legDiff", label: "Legs +/-", d: 0 },
  { k: "played", label: "Played", d: 0 },
  { k: "won", label: "Won", d: 0 },
  { k: "prize", label: "Prize money", money: true, title: "Banked so far: the prize for going out at the player's current stage" },
];
const lb = { round: "all", sort: "avg", asc: false };
function rankMove(p) {
  if (!has(p.oom_proj_rank)) return "";
  if (!has(p.oom_rank)) return ` <span class="mv up" title="New to the Order of Merit">new</span>`;
  const d = p.oom_rank - p.oom_proj_rank;
  return d > 0 ? ` <span class="mv up" title="Up ${d}">▲${d}</span>` : d < 0 ? ` <span class="mv down" title="Down ${-d}">▼${-d}</span>` : "";
}
function renderPrizeTable(seg) {
  const pm = state.site.prize_money || {};
  const oom = state.site.order_of_merit;
  const list = Object.values(state.players).map(p => ({ p, pz: prize(p.id) || {} }))
    .sort((x, y) => (y.pz.banked || 0) - (x.pz.banked || 0) || (x.p.oom_rank || 9999) - (y.p.oom_rank || 9999));
  const rows = list.map(({ p, pz }, i) => `<tr class="${p.status === "out" ? "out" : ""}"><td class="rank">${i + 1}</td><td>${pname(p.id)}</td>
      <td class="num"><b>${has(pz.banked) ? money(pz.banked) : "–"}</b></td>
      <td class="num">${pz.next ? money(pz.next) : "–"}</td>
      ${oom ? `<td class="num">${has(p.oom_money) ? money(p.oom_money) : "–"}</td><td class="num">${has(p.oom_rank) ? p.oom_rank : "–"}</td>
      <td class="num">${has(p.oom_proj_money) ? money(p.oom_proj_money) : "–"}</td><td class="num">${has(p.oom_proj_rank) ? `${p.oom_proj_rank}${rankMove(p)}` : "–"}</td>` : ""}</tr>`).join("");
  return `<h2>Leaderboards</h2><p class="lead">Prize money: what each player has banked at this tournament${oom ? ", next to their Order of Merit" : ""}.</p>
    <div class="toolbar">${seg}</div>
    <div class="table-wrap"><table><thead><tr><th class="rank">#</th><th>Player</th><th class="num" title="Guaranteed so far at this tournament">This tournament</th><th class="num" title="What one more win would take it to">With one more win</th>
      ${oom ? `<th class="num" title="Prize money from ranking events over the last two years">Order of Merit (2 years)</th><th class="num">OoM rank</th>
      <th class="num" title="Order of Merit if the tournament ended now: this tournament's money added, ${esc(oom.drop_event || "the same event two years ago")} taken off">Projected</th><th class="num">Projected rank</th>` : ""}</tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">This tournament: ${pm.W ? `${money(pm.W)} to the winner, ${money(pm.R1 || 0)} for losing in the first round` : ""}. A player banks the next round's money as soon as they win.${oom ? ` The Order of Merit is the PDC's ranking by prize money from ranking events over a rolling two years, not this calendar year. Figures as of ${esc(oom.updated || "the latest update")}, from Wikipedia's copy of the ${oom.source_url ? `<a href="${esc(oom.source_url)}">official table</a>` : "official table"}. They don't include this tournament until the PDC updates them. Projected is the Order of Merit if the tournament ended now: the money banked here added, and ${esc(oom.drop_event || "the same event two years ago")} taken off, because it falls out of the two-year window when this one finishes. Arrows show the move from the current rank. Players outside the published table are ranked on this tournament's money alone.` : ""}</p>`;
}
function renderLeaders() {
  const tots = Object.values(playerTotals(lb.round === "prize" ? "all" : lb.round)).map(r => ({ ...r, legDiff: r.legsF - r.legsA, prize: lb.round === "all" ? (prize(r.pid) || {}).banked : null }));
  const cols = LB_COLS.filter(c => !c.sr || SR_ACTIVE());
  if (!cols.some(c => c.k === lb.sort)) lb.sort = "avg";
  const key = lb.sort;
  tots.sort((a, b) => {
    const va = a[key], vb = b[key];
    if (!has(va) && !has(vb)) return 0;
    if (!has(va)) return 1;
    if (!has(vb)) return -1;
    return lb.asc ? va - vb : vb - va;
  });
  const roundsPlayed = ROUNDS.filter(r => done().some(m => m.round === r));
  const seg = `<div class="seg" role="group" aria-label="Round">${["all", ...roundsPlayed, "prize"].map(r => `<button aria-pressed="${lb.round === r}" data-lbround="${r}">${r === "all" ? "Whole tournament" : r === "prize" ? "Prize money" : ROUND_SHORT[r]}</button>`).join("")}</div>`;
  if (lb.round === "prize") return renderPrizeTable(seg);
  if (!tots.length) return `<h2>Leaderboards</h2><p class="empty">No matches finished yet.</p>`;
  const rows = tots.map((r, i) => {
    const p = player(r.pid);
    return `<tr class="${p && p.status === "out" ? "out" : ""}"><td class="rank">${i + 1}</td><td>${pname(r.pid)}</td>${cols.map(c => {
      let v = r[c.k];
      if (c.sr && c.k !== "coPct" && c.k !== "coHi" && !r.has[c.k]) v = null;
      return `<td class="num">${has(v) ? (c.money ? money(v) : (c.k === "legDiff" && v > 0 ? "+" : "") + fmt(v, c.d)) : "–"}</td>`;
    }).join("")}</tr>`;
  }).join("");
  return `<h2>Leaderboards</h2><p class="lead">Every player's numbers at this tournament. Click a column to sort. Greyed-out players are knocked out.</p>
    <div class="toolbar">${seg}</div>
    <div class="table-wrap"><table><thead><tr><th class="rank">#</th><th>Player</th>${cols.map(c => `<th class="num ${c.k === lb.sort ? "sorted" + (lb.asc ? " asc" : "") : ""}" data-sort="${c.k}" ${c.title ? `title="${esc(c.title)}"` : ""}>${c.label}</th>`).join("")}</tr></thead>
    <tbody>${rows}</tbody></table></div>
    ${SR_ACTIVE() ? "" : `<p class="note">180s, checkouts and other match stats appear here when the stats feed is switched on.</p>`}`;
}

/* ------------------------------------------------------------------ Players */
let playerQuery = "";
function renderPlayers() {
  const list = Object.values(state.players).sort((a, b) => {
    const st = p => p.status === "champion" ? 0 : p.status === "in" ? 1 : 2;
    return st(a) - st(b) || (a.seed || 999) - (b.seed || 999) || a.name.localeCompare(b.name);
  });
  const q = playerQuery.trim().toLowerCase();
  const shown = q ? list.filter(p => p.name.toLowerCase().includes(q) || (p.country || "").toLowerCase() === q) : list;
  const remaining = list.filter(p => p.status !== "out").length;
  const card = p => {
    const prof = (state.profiles || {})[p.id] || {};
    const img = prof.thumbnail ? `<img class="ph" src="${esc(prof.thumbnail)}" alt="" loading="lazy">` : `<span class="ph">${esc(p.name.split(" ").map(x => x[0]).join("").slice(0, 2))}</span>`;
    const status = p.status === "champion" ? "Champion" : p.status === "out" ? `Out in ${ROUND_SHORT[p.eliminated_in] || "?"}` : p.played ? `Through, ${p.won} win${p.won === 1 ? "" : "s"}` : "Yet to play";
    return `<a class="pcard ${p.status === "out" ? "out" : ""}" href="#/player/${encodeURIComponent(p.id)}">${img}<span><span class="pn">${p.seed ? `<span class="seed">(${p.seed})</span>` : ""}${esc(p.name)}</span><br><span class="ps">${flag(p.country)}${esc(status)}</span></span></a>`;
  };
  return `<h2>Players</h2><p class="lead">${list.length} players, ${remaining} still in. Seeds first.</p>
    <div class="toolbar"><input type="search" id="psearch" placeholder="Search players" value="${esc(playerQuery)}" aria-label="Search players"></div>
    <div class="pgrid">${shown.map(card).join("") || `<p class="empty">No player matches “${esc(q)}”.</p>`}</div>`;
}

function age(dob) {
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const [y, m, d] = dob.split("-").map(Number);
  const now = new Date();
  let a = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) a--;
  return a;
}
/* Latest season-end PDC ranking from the performance timeline, e.g. "4 (2026)". */
function seasonRank(prof) {
  const tl = prof.timeline;
  if (!tl) return null;
  const row = tl.rows.find(r => /ranking/i.test(r.event));
  if (!row) return null;
  for (let i = row.results.length - 1; i >= 0; i--) {
    const v = String(row.results[i] || "").trim();
    if (/^\d+$/.test(v)) return `${v} (end of ${esc(tl.years[i])})`;
  }
  return null;
}
function resClass(v) {
  const s = String(v || "").trim().toUpperCase();
  if (s === "W") return "res-W";
  if (s === "F" || s === "RU") return "res-F";
  if (s === "SF") return "res-SF";
  if (s === "QF") return "res-QF";
  return "";
}
function renderPlayer(pid) {
  const p = player(pid);
  if (!p) return `<p class="empty">Player not found. <a href="#/players">All players</a></p>`;
  const prof = (state.profiles || {})[pid] || {};
  const facts = [
    ["Country", p.country ? `${flag(p.country)}${esc(p.country)}` : null],
    ["Seed", p.seed],
    ["PDC ranking", prof.current_rank ?? seasonRank(prof)],
    ["Age", age(prof.birth_date) !== null ? `${age(prof.birth_date)} (born ${niceDate(prof.birth_date, { day: "numeric", month: "short", year: "numeric" })})` : null],
    ["Hometown", esc(prof.hometown || prof.birth_place || "") || null],
    ["Darts", esc(prof.darts || "") || null],
    ["Throws", esc(prof.throws || "") || null],
    ["Walk-on", esc(prof.walk_on || "") || null],
  ].filter(([, v]) => has(v));
  const ms = allMatches().filter(m => m.p.includes(pid) && (m.status !== "tbd"));
  const t = playerTotals()[pid];
  const kpis = t ? [
    ["Played", t.played], ["Won", t.won], ["Average", fmt(t.avg)], ["Best match avg", fmt(t.best)],
    ...(SR_ACTIVE() && t.has.n180 ? [["180s", t.n180], ["Checkout %", fmt(t.coPct, 1)], ["High checkout", t.coHi ?? "–"]] : []),
  ] : [];
  const od = (state.site.odds || {})[pid];
  if (od && p.status !== "out") kpis.push(["Title chance", `${oddsPct(od.W)}<span class="note"> · <a href="#/odds">odds</a></span>`]);
  const pz = prize(pid);
  if (has(p.oom_money)) kpis.push(["Order of Merit", `#${p.oom_rank} · ${money(p.oom_money)}<span class="note"> over two years</span>`]);
  if (has(p.oom_proj_rank)) kpis.push(["Projected Order of Merit", `#${p.oom_proj_rank}${rankMove(p)} · ${money(p.oom_proj_money)}<span class="note"> if it ended now</span>`]);
  if (pz) kpis.push(["Prize money here", `${money(pz.banked)}${pz.next ? `<span class="note"> · ${money(pz.next)} with one more win</span>` : ""}`]);
  const mrows = ms.map(m => {
    const side = m.p.indexOf(pid), opp = m.p[1 - side];
    const res = m.status === "done" ? (m.winner === side ? "Won" : "Lost") : m.status === "live" ? "Live" : "To play";
    const sc = m.status === "done" || m.status === "live" ? `${m.score[side] ?? ""}–${m.score[1 - side] ?? ""}` : "";
    return `<tr data-match="${m.id}" style="cursor:pointer"><td>${ROUND_SHORT[m.round]}</td><td>${m.date ? niceDate(m.date, { day: "numeric", month: "short" }) : ""}</td><td>${pname(opp)}</td><td>${res}</td><td class="num">${sc}</td>
      <td class="num">${fmt(stat(m, side, "avg"))}</td><td class="num">${fmt(stat(m, 1 - side, "avg"))}</td>
      ${SR_ACTIVE() ? `<td class="num">${stat(m, side, "n180") ?? "–"}</td><td class="num">${has(stat(m, side, "co_pct")) ? fmt(stat(m, side, "co_pct"), 1) : "–"}</td>` : ""}</tr>`;
  }).join("");
  let timeline = "";
  if (prof.timeline && prof.timeline.rows && prof.timeline.rows.length) {
    const from = Math.max(0, prof.timeline.years.length - 10); // the last 10 seasons
    const tl = { years: prof.timeline.years.slice(from), rows: prof.timeline.rows.map(r => ({ event: r.event, results: r.results.slice(from) })).filter(r => r.results.some(Boolean)) };
    const yrs = tl.years;
    timeline = `<h3>Year by year in the majors</h3><div class="table-wrap"><table class="tl"><thead><tr><th>Tournament</th>${yrs.map(y => `<th class="num">${esc(y)}</th>`).join("")}</tr></thead><tbody>
      ${tl.rows.filter(r => !/ranking/i.test(r.event)).map(r => `<tr class="${/world championship/i.test(r.event) ? "wc" : ""}"><td>${esc(r.event)}</td>${r.results.map(v => `<td class="res ${resClass(v)}">${esc(v || "")}</td>`).join("")}</tr>`).join("")}
      </tbody></table></div><p class="note">W = won, F/RU = runner-up, SF/QF = semi/quarter-final, nR = round reached, DNQ = did not qualify, DNP = did not play. From the Wikipedia performance timeline.</p>`;
  }
  const img = prof.thumbnail ? `<img src="${esc(prof.thumbnail)}" alt="${esc(p.name)}">` : "";
  const wikiUrl = prof.wiki_title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(prof.wiki_title.replace(/ /g, "_"))}` : null;
  const credit = prof.thumbnail && prof.image_file ? `<p class="credit">Photo: <a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(prof.image_file)}">Wikimedia Commons</a></p>` : "";
  const statusTxt = p.status === "champion" ? "World champion" : p.status === "out" ? `Knocked out in the ${ROUND_NAME[p.eliminated_in] ? ROUND_NAME[p.eliminated_in].toLowerCase() : "?"}` : "Still in";
  return `<p class="toolbar" style="justify-content:space-between"><a href="#/players">← All players</a><button class="btn" data-card="${esc(pid)}">Share player card</button></p>
    <div class="profile">
      <div class="pfcard">${img}<div class="pad">
        <h2>${esc(p.name)}</h2>${prof.nickname ? `<p class="nick">“${esc(prof.nickname.split(",")[0].replace(/^["“]|["”]$/g, "").trim())}”</p>` : `<p class="nick"></p>`}
        <dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
        ${wikiUrl ? `<p class="note" style="margin-top:12px"><a href="${wikiUrl}">Full profile on Wikipedia</a></p>` : ""}
      </div>${credit}</div>
      <div>
        <h3 style="margin-top:0">${statusTxt}</h3>
        ${kpis.length ? `<dl class="kpis">${kpis.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>` : ""}
        ${mrows ? `<div class="table-wrap"><table><thead><tr><th>Round</th><th>Date</th><th>Opponent</th><th>Result</th><th class="num">Sets</th><th class="num">Avg</th><th class="num">Opp avg</th>${SR_ACTIVE() ? `<th class="num">180s</th><th class="num">CO %</th>` : ""}</tr></thead><tbody>${mrows}</tbody></table></div>` : `<p class="note">No matches yet.</p>`}
        ${timeline}
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ Head-to-head */
function playerOptions() {
  return Object.values(state.players).sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.name)}"></option>`).join("");
}
function pidByName(name) {
  const n = String(name || "").trim().toLowerCase();
  const p = Object.values(state.players).find(x => x.name.toLowerCase() === n);
  return p ? p.id : null;
}
async function loadH2H() {
  if (state.h2h) return state.h2h;
  try {
    const res = await fetch(`data/h2h.json?t=${Math.floor(Date.now() / 3600000)}`);
    state.h2h = res.ok ? await res.json() : { pairs: {}, missing: true };
  } catch { state.h2h = { pairs: {}, missing: true }; }
  return state.h2h;
}
/* Where two players' paths cross in the draw: the round they would meet in and that match. */
function meetingPoint(a, b) {
  const r1 = pid => allMatches().find(m => m.round === "R1" && m.p.includes(pid));
  const ma = r1(a), mb = r1(b);
  if (!ma || !mb) return null;
  for (let r = 0; r < ROUNDS.length; r++) {
    if (ma.index >> r === mb.index >> r) {
      const round = ROUNDS[r];
      return { round, match: M(`${round}-${(ma.index >> r) + 1}`) };
    }
  }
  return null;
}
const eventName = t => String(t || "").replace(/ \((darts)\)$/, "").replace(/ PDC World Darts Championship$/, " World Championship").replace(/ Premier League Darts$/, " Premier League");
function playerSelect(id, val) {
  const ps = Object.values(state.players);
  const seeded = ps.filter(p => p.seed).sort((x, y) => x.seed - y.seed);
  const rest = ps.filter(p => !p.seed).sort((x, y) => x.name.localeCompare(y.name));
  const opt = p => `<option value="${esc(p.id)}" ${p.id === val ? "selected" : ""}>${esc(p.name)}${p.seed ? ` (${p.seed})` : ""}${p.status === "out" ? " · out" : ""}</option>`;
  return `<select id="${id}" class="psel" aria-label="Choose a player"><option value="">Choose a player…</option>
    <optgroup label="Seeds">${seeded.map(opt).join("")}</optgroup><optgroup label="Unseeded">${rest.map(opt).join("")}</optgroup></select>`;
}
function renderH2H(param) {
  const [a0, b0] = (param || "").split("/");
  const a = player(a0) ? a0 : null, b = player(b0) ? b0 : null;
  const search = (id, val) => `<input type="text" list="plist" id="${id}" value="${esc(val ? player(val).name : "")}" placeholder="Or type a name" aria-label="Search for a player">`;
  let body = `<p class="empty">Pick two players to compare them.</p>`;
  if (a && b) {
    const ta = playerTotals()[a] || {}, tb = playerTotals()[b] || {};
    const A = player(a), B = player(b);
    const met = allMatches().find(m => m.p.includes(a) && m.p.includes(b));
    const mp = meetingPoint(a, b);
    const round = met ? met.round : mp ? mp.round : "F";
    const pa = winProb(a, b, round, met && met.status === "done" ? met.id : undefined);
    const odds = state.site.odds || {};
    let meetLine;
    if (met && met.status === "done") {
      meetLine = `They met in the ${ROUND_NAME[met.round].toLowerCase()}: ${pname(met.p[met.winner], { flagOn: false })} won ${met.score[met.winner]}–${met.score[1 - met.winner]}. Before it, the model gave ${esc(A.name)} a ${pct(pa)} chance.`;
    } else if (met) {
      meetLine = `They play each other in the ${ROUND_NAME[met.round].toLowerCase()}${met.date ? `, ${niceDate(met.date, { weekday: "long", day: "numeric", month: "long" })}` : ""}.`;
    } else if (mp) {
      const outA = A.status === "out", outB = B.status === "out";
      const both = odds[a] && odds[b] && has(odds[a][mp.round]) && has(odds[b][mp.round]) ? odds[a][mp.round] * odds[b][mp.round] : null;
      meetLine = outA || outB
        ? `They could only have met in the ${ROUND_NAME[mp.round].toLowerCase()}, but ${esc((outA ? A : B).name)} is out.`
        : `They can only meet in the ${ROUND_NAME[mp.round].toLowerCase()}${mp.match && mp.match.date ? ` (${niceDate(mp.match.date, { weekday: "short", day: "numeric", month: "short" })})` : ""}.${both !== null ? ` Chance they both get there: ${oddsPct(both)}.` : ""}`;
    } else meetLine = "";
    const legs = (t) => t.legsF !== undefined ? `${t.legsF}–${t.legsA}` : null;
    const sets = p => p.played && has(p.sets_for) ? `${p.sets_for}–${p.sets_against}` : null;
    const rows = [
      ["Seed", A.seed, B.seed, "min"],
      ["PDC ranking", A.rank, B.rank, "min"],
      ["Rating (model)", A.elo, B.elo, "max"],
      ["Long-run average", A.scoring, B.scoring, "max", 2],
      ["Order of Merit prize money (2 years)", A.oom_money, B.oom_money, "max", "£"],
      ["__", "At this tournament"],
      ["Matches won", ta.won ?? 0, tb.won ?? 0, "max"],
      ["Average", ta.avg, tb.avg, "max", 2],
      ["Best match average", ta.best, tb.best, "max", 2],
      ...(SR_ACTIVE() ? [["180s", ta.has && ta.has.n180 ? ta.n180 : null, tb.has && tb.has.n180 ? tb.n180 : null, "max"],
        ["Checkout %", ta.coPct, tb.coPct, "max", 1], ["Highest checkout", ta.coHi, tb.coHi, "max"]] : []),
      ["Legs won–lost", legs(ta), legs(tb)],
      ["Sets won–lost", sets(A), sets(B)],
      ["Prize money so far", (prize(a) || {}).banked, (prize(b) || {}).banked, "max", "£"],
    ].map(([label, va, vb, better, d]) => {
      if (label === "__") return `<tr class="sub"><td colspan="3">${esc(va)}</td></tr>`;
      const show = v => !has(v) ? "–" : d === "£" ? money(v) : typeof v === "number" ? fmt(v, d || 0) : esc(v);
      let best = -1;
      if (better && typeof va === "number" && typeof vb === "number" && va !== vb) best = (better === "max") === (va > vb) ? 0 : 1;
      return `<tr><td class="${best === 0 ? "best" : ""}">${show(va)}</td><td>${label}</td><td class="${best === 1 ? "best" : ""}">${show(vb)}</td></tr>`;
    }).join("");
    const beaten = pid => allMatches().filter(m => m.status === "done" && m.p[m.winner] === pid).map(m => `${pname(m.p[1 - m.winner], { flagOn: false })} <span class="note">(${ROUND_SHORT[m.round]}, ${m.score[m.winner]}–${m.score[1 - m.winner]})</span>`);
    const ba = beaten(a), bb = beaten(b);
    // All-time record from the past results the model uses
    const h = state.h2h || { pairs: {} };
    const key = [a, b].sort().join("|"), rec = h.pairs[key];
    const flip = key.split("|")[0] !== a;
    let allTime = "";
    if (state.h2h && !state.h2h.missing) {
      const coverage = `From the knockout matches at PDC majors and European Tour events since ${h.from || 2018} on Wikipedia. It leaves out Players Championship floor events, the World Cup and round-robin groups, so the full record is longer.`;
      if (rec) {
        const wa = rec.w[flip ? 1 : 0], wb = rec.w[flip ? 0 : 1];
        const list = rec.m.map(([ev, stage, s0, s1, unit]) => {
          const sa = flip ? s1 : s0, sb = flip ? s0 : s1;
          return `<tr><td>${esc(eventName(ev))}</td><td>${esc(stage)}</td><td class="num"><b>${sa > sb ? esc(A.name.split(" ").slice(-1)[0]) : esc(B.name.split(" ").slice(-1)[0])}</b> ${Math.max(sa, sb)}–${Math.min(sa, sb)} <span class="note">${unit}</span></td></tr>`;
        }).join("");
        allTime = `<h3>All-time head-to-head</h3>
          <div class="h2h-record"><span>${esc(A.name)}</span><span class="big">${wa}</span><span class="vs">–</span><span class="big">${wb}</span><span>${esc(B.name)}</span></div>
          <div class="table-wrap"><table><thead><tr><th>Event</th><th>Round</th><th class="num">Result</th></tr></thead><tbody>${list}</tbody></table></div>
          <p class="note">${rec.w[0] + rec.w[1] > rec.m.length ? `The ${rec.m.length} most recent meetings. ` : ""}${coverage}</p>`;
      } else {
        allTime = `<h3>All-time head-to-head</h3><p class="note">No meetings found. ${coverage}</p>`;
      }
    }
    body = `
      <div class="mhead h2h-head">
        <div class="pl">${pname(a)}</div><div class="big">v</div><div class="pl">${pname(b)}</div>
      </div>
      <div class="prob big-prob" title="Best of ${(FIRST_TO[round] || 3) * 2 - 1} sets"><span class="pa">${pct(pa)}</span><span class="pbar"><i style="width:${(pa * 100).toFixed(1)}%"></i></span><span class="pb">${pct(1 - pa)}</span></div>
      <p class="note" style="text-align:center">${met && met.status === "done" ? "" : `Chance of winning if they meet in the ${ROUND_NAME[round].toLowerCase()} (best of ${(FIRST_TO[round] || 3) * 2 - 1} sets), from the ${ELO() ? `<a href="#/odds">model</a>` : "simple model"}. `}${meetLine}</p>
      <table class="cmp"><tbody>${rows}</tbody></table>
      ${allTime}
      <div class="charts" style="margin-top:16px">
        <div><h3>${esc(A.name)} has beaten here</h3><p>${ba.join("<br>") || `<span class="note">No wins yet.</span>`}</p></div>
        <div><h3>${esc(B.name)} has beaten here</h3><p>${bb.join("<br>") || `<span class="note">No wins yet.</span>`}</p></div>
      </div>`;
  }
  return `<h2>Head-to-head</h2><p class="lead">Compare any two players: their ratings, their numbers at this tournament, and their record against each other.</p>
    <datalist id="plist">${playerOptions()}</datalist>
    <div class="h2h-pick">
      <div>${playerSelect("h2hSelA", a)}${search("h2hA", a)}</div>
      <span class="note">v</span>
      <div>${playerSelect("h2hSelB", b)}${search("h2hB", b)}</div>
      <button class="btn primary" id="h2hGo">Compare</button>
    </div>
    ${body}`;
}

/* ------------------------------------------------------------------ Title odds */
const oddsPct = v => !v ? "–" : v < 0.005 ? "<1%" : v > 0.995 && v < 1 ? ">99%" : `${Math.round(v * 100)}%`;
function renderOdds() {
  const mdl = ELO(), odds = state.site.odds;
  if (!mdl || !odds) return `<h2>Title odds</h2><p class="empty">The Elo model hasn't run yet. Odds appear after the next data update.</p>`;
  const cols = ROUNDS.slice(1);
  const rows = Object.entries(odds).filter(([pid]) => player(pid) && player(pid).status !== "out")
    .sort((a, b) => (b[1].W || 0) - (a[1].W || 0) || (b[1].F || 0) - (a[1].F || 0) || (player(b[0]).rating || 0) - (player(a[0]).rating || 0));
  const top = rows.length ? rows[0][1].W || 0 : 0;
  const hasScoring = rows.some(([pid]) => has(player(pid).scoring));
  const body = rows.map(([pid, o], i) => `<tr><td class="rank">${i + 1}</td><td>${pname(pid)}</td>
      <td class="num">${has(player(pid).elo) ? player(pid).elo : "–"}</td>
      ${hasScoring ? `<td class="num">${has(player(pid).scoring) ? fmt(player(pid).scoring) : "–"}</td>` : ""}
      ${cols.map(r => `<td class="num">${o[r] === 1 ? "✓" : oddsPct(o[r])}</td>`).join("")}
      <td class="num"><b>${oddsPct(o.W)}</b></td>
      <td class="oddsbar"><span style="width:${top ? Math.max(1, (o.W || 0) / top * 100) : 0}%"></span></td></tr>`).join("");
  const bt = mdl.backtest || {};
  const btRows = Object.entries(bt).map(([title, r]) => r && r.elo && r.old_model ? `<tr><td>${esc(title.replace(/ PDC World Darts Championship/, " World Championship"))}</td>
      <td class="num">${r.elo.n}</td><td class="num">${Math.round(r.elo.accuracy * 100)}%</td><td class="num">${Math.round(r.old_model.accuracy * 100)}%</td>
      <td class="num">${r.elo.brier.toFixed(3)}</td><td class="num">${r.old_model.brier.toFixed(3)}</td></tr>` : "").join("");
  return `<h2>Title odds</h2>
    <p class="lead">Each player's chance of reaching each round and of winning the title, from ${mdl.sim_runs.toLocaleString("en-GB")} simulations of the rest of the tournament. They update after every match.${state.site.market ? ` <a href="#/odds" data-scroll="market">Compare with the bookmakers ↓</a>` : ""}</p>
    <div class="table-wrap"><table class="odds"><thead><tr><th>#</th><th>Player</th><th class="num" title="Rating from past PDC results and scoring, updated through this tournament">Rating</th>${hasScoring ? `<th class="num" title="Long-run 3-dart average, weighted to recent matches">Scoring</th>` : ""}
      ${cols.map(r => `<th class="num" title="Reaches the ${esc(ROUND_NAME[r].toLowerCase())}">${r === "F" ? "Final" : ROUND_SHORT[r]}</th>`).join("")}<th class="num">Wins</th><th></th></tr></thead>
      <tbody>${body}</tbody></table></div>
    <h3>How it works</h3>
    <p>Every player has an Elo rating built from ${mdl.history_matches.toLocaleString("en-GB")} knockout matches at ${mdl.history_events} PDC majors and European Tour events since ${mdl.history_from}, taken from Wikipedia. Winning more legs or sets than expected against a strong opponent raises a rating, and losing to a weaker one lowers it.${hasScoring ? ` Each player also has a scoring rating: their 3-dart average across those matches, weighted towards recent ones. A player who is throwing well but losing close games still gets credit for it.` : ""} At this tournament, results and averages keep moving the ratings, with a little extra for form against the field.</p>
    <p>The rating gap gives the chance of winning a leg. From that the model works out sets, then matches, for each round's length. The simulation then plays the remaining bracket many times. ${mdl.players_with_history < Object.keys(state.players).length ? `${Object.keys(state.players).length - mdl.players_with_history} players have no past results in the data, mostly qualifiers, so they start from a lower default rating.` : ""}</p>
    ${btRows ? `<h3>How well it predicts</h3><p class="note">Tested on past World Championships the model didn't see while it was tuned. Each match is predicted before it is played. A lower Brier score is better (0.25 is a coin flip).</p>
    <div class="table-wrap"><table><thead><tr><th>Tournament</th><th class="num">Matches</th><th class="num">Winner picked (Elo)</th><th class="num">Winner picked (old model)</th><th class="num">Brier (Elo)</th><th class="num">Brier (old model)</th></tr></thead><tbody>${btRows}</tbody></table></div>
    ${mdl.backtest_all ? `<p class="note">Across all ${mdl.backtest_all.elo.n.toLocaleString("en-GB")} matches at every event since then, the model picks the winner ${Math.round(mdl.backtest_all.elo.accuracy * 100)}% of the time (Brier ${mdl.backtest_all.elo.brier.toFixed(3)}).</p>` : ""}` : ""}
    ${renderMarket()}`;
}

/* ------------------------------------------------------------------ Model v market */
const pts = v => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 100))}`;
function modelP(m) {
  if (m.status === "done" && has(m.p_pre)) return m.p_pre;
  return winProb(m.p[0], m.p[1], m.round);
}
function renderMarket() {
  if (!state.site.market) return "";
  const ms = allMatches().filter(m => m.market && has(m.market.p) && m.p[0] && m.p[1]);
  if (!ms.length) return "";
  const upcoming = ms.filter(m => m.status !== "done").sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.time || "").localeCompare(b.time || ""));
  const finished = ms.filter(m => m.status === "done").sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.time || "").localeCompare(a.time || ""));
  const row = m => {
    const mk = m.market.p, md = modelP(m);
    if (!has(md)) return "";
    // Show it from the side of the player the model rates higher than the market does.
    const s = md >= mk ? 0 : 1;
    const mkS = s ? 1 - mk : mk, mdS = s ? 1 - md : md, gap = mdS - mkS;
    const res = m.status === "done" ? (m.winner === s ? `<span class="tag good">Won</span>` : `<span class="tag bad">Lost</span>`) : (m.status === "live" ? `<span class="tag">Live</span>` : "");
    return `<tr data-match="${m.id}" style="cursor:pointer"><td>${ROUND_SHORT[m.round]}</td><td>${pname(m.p[s])} <span class="note">v ${pname(m.p[1 - s], { flagOn: false, link: false })}</span></td>
      <td class="num">${pct(mkS)}</td><td class="num">${pct(mdS)}</td>
      <td class="num">${Math.abs(gap) >= 0.1 ? `<b>${pts(gap)}</b>` : pts(gap)}</td><td>${res}</td></tr>`;
  };
  const head = `<thead><tr><th>Round</th><th>Player the model likes more</th><th class="num">Bookmakers</th><th class="num">Model</th><th class="num" title="Model minus bookmakers, in percentage points">Gap</th><th></th></tr></thead>`;
  // Running scorecard on finished matches: who forecast better so far?
  let bm = 0, bk = 0, n = 0, disagree = 0, modelRight = 0;
  for (const m of finished) {
    const md = modelP(m), mk = m.market.p, y = m.winner === 0 ? 1 : 0;
    if (!has(md)) continue;
    n++; bm += (md - y) ** 2; bk += (mk - y) ** 2;
    if ((md > 0.5) !== (mk > 0.5)) { disagree++; if ((md > 0.5) === (y === 1)) modelRight++; }
  }
  const score = n ? `<dl class="score-box">
      <div><dt>Finished matches compared</dt><dd>${n}</dd></div>
      <div><dt>Brier: model</dt><dd>${(bm / n).toFixed(3)}</dd></div>
      <div><dt>Brier: bookmakers</dt><dd>${(bk / n).toFixed(3)}</dd></div>
      <div><dt>Picked different winners</dt><dd>${disagree}<span class="note">${disagree ? ` · model right ${modelRight}` : ""}</span></dd></div>
    </dl>` : "";
  return `<h3 id="market">Model v bookmakers</h3>
    <p>Bookmakers' chance for each match, with their margin taken out, next to the model's. The gap shows where the two disagree most. Prices come from ${esc(state.site.market.provider)}, using Pinnacle or the Betfair exchange where they have a price, otherwise the median of several UK bookmakers. They are taken a few times a day, and the last one before the start is kept.</p>
    <p class="warn">This is a comparison, not betting advice. Betting markets are hard to beat and the model hasn't been shown to beat them: the scorecard below is how it's doing so far. A lower Brier score is better. 18+ only. Please gamble responsibly: <a href="https://www.begambleaware.org/">BeGambleAware.org</a>.</p>
    ${score}
    ${upcoming.length ? `<h4>Still to play</h4><div class="table-wrap"><table>${head}<tbody>${upcoming.map(row).join("")}</tbody></table></div>` : ""}
    ${finished.length ? `<h4>Finished</h4><div class="table-wrap"><table>${head}<tbody>${finished.map(row).join("")}</tbody></table></div>` : ""}`;
}

/* ------------------------------------------------------------------ Records */
function lineChart(series, { height = 240, yLabel = "" } = {}) {
  const W = 560, H = height, pad = { l: 48, r: 90, t: 14, b: 30 };
  const maxX = Math.max(...series.map(s => s.values.length), 2);
  const maxY = Math.max(...series.flatMap(s => s.values), 1);
  const ticks = niceTicks(0, maxY, 4); const top = ticks[ticks.length - 1];
  const x = i => pad.l + (W - pad.l - pad.r) * i / (maxX - 1);
  const y = v => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(yLabel)}">`;
  svg += `<g class="grid">${ticks.map(t => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g>`;
  svg += `<g class="axis">${ticks.map(t => `<text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("")}
    <text x="${pad.l}" y="${H - 8}">Match 1</text><text x="${x(maxX - 1)}" y="${H - 8}" text-anchor="end">Match ${maxX}</text></g>`;
  series.forEach((s, si) => {
    if (!s.values.length) return;
    const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    svg += `<path d="${d}" fill="none" stroke="var(--series-${si + 1})" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    const li = s.values.length - 1;
    svg += `<circle cx="${x(li)}" cy="${y(s.values[li])}" r="4" fill="var(--series-${si + 1})" stroke="var(--surface-1)" stroke-width="2"/>`;
    svg += `<text class="val" x="${x(li) + 8}" y="${y(s.values[li]) + 4}">${esc(s.label)}: ${s.values[li]}</text>`;
  });
  // hover targets: one per match index
  for (let i = 0; i < maxX; i++) {
    const tip = series.map(s => s.values[i] !== undefined ? `${s.label}: ${s.values[i]}` : null).filter(Boolean).join(" · ");
    svg += `<rect class="hit" x="${x(i) - (W - pad.l - pad.r) / maxX / 2}" y="${pad.t}" width="${(W - pad.l - pad.r) / maxX}" height="${H - pad.t - pad.b}" data-tip="After match ${i + 1}: ${esc(tip)}"/>`;
  }
  return svg + `</svg>`;
}
function renderRecords() {
  const d = done().slice().sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.time || "").localeCompare(b.time || "") || (a.match_no || 0) - (b.match_no || 0));
  const hist = state.site.history || [];
  const best = (key, d0 = 2) => {
    let r = null;
    for (const m of d) for (const s of [0, 1]) {
      const v = stat(m, s, key);
      if (has(v) && (!r || v > r.v)) r = { v, m, s };
    }
    return r ? `<b>${fmt(r.v, d0)}</b> ${pname(r.m.p[r.s])} <span class="note">v ${pname(r.m.p[1 - r.s], { flagOn: false })}, ${ROUND_SHORT[r.m.round]}</span>` : "–";
  };
  const past = hist[hist.length - 1];
  const pastRec = (rec, d0 = 0) => rec ? `${fmt(rec.value, d0)} <span class="note">${esc(rec.player)} v ${esc(rec.opponent)}, ${esc(rec.round)}</span>` : "–";
  let running = [], total = 0;
  for (const m of d) { total += (stat(m, 0, "n180") || 0) + (stat(m, 1, "n180") || 0); running.push(total); }
  const avgs = d.flatMap(m => [stat(m, 0, "avg"), stat(m, 1, "avg")]).filter(has);
  const nine = state.site.nine_darters || [];
  const rows = [
    ["Highest match average", best("avg"), past ? pastRec(past.best_avg, 2) : "–"],
    ...(SR_ACTIVE() ? [
      ["Most 180s by a player in a match", best("n180", 0), past ? pastRec(past.best_180) : "–"],
      ["Highest checkout", best("co_hi", 0), past ? pastRec(past.best_co) : "–"],
      ["Total 180s", `<b>${total}</b> <span class="note">after ${d.length} matches</span>`, past ? `${past.total_180} <span class="note">(${past.running_180[d.length - 1] ?? past.total_180} after ${Math.min(d.length, past.matches)} matches)</span>` : "–"],
    ] : []),
    ["Tournament average", avgs.length ? `<b>${fmt(mean(avgs))}</b>` : "–", past && past.avg ? fmt(past.avg) : "–"],
    ["Nine-darters", nine.length ? nine.map(n => `<b>${esc(n.player || "?")}</b>`).join(", ") : "None yet", "–"],
  ];
  const upTo = Math.max(running.length, 2);
  const chart = SR_ACTIVE() && past ? `<div class="chart narrow"><h3>Running count of 180s</h3><p>This year against ${esc(past.name.replace(/^PDC /, ""))}, match by match, up to the same point.</p>
    ${lineChart([{ label: "This year", values: running }, { label: past.year || "Last year", values: past.running_180.slice(0, upTo) }], { yLabel: "180s" })}
    <p class="legend"><span class="key k1"></span>This year <span class="key k2"></span>${esc(past.year || "Last year")}</p></div>` : "";
  return `<h2>Records</h2><p class="lead">The tournament's best so far${past ? `, against ${esc(past.name.replace(/^PDC /, ""))}` : ""}.</p>
    <div class="table-wrap"><table><thead><tr><th>Record</th><th>This year</th><th>${past ? esc(past.year || "Last year") : "Last year"}</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join("")}</tbody></table></div>
    ${nine.length ? `<ul class="note">${nine.map(n => `<li>${esc(n.text)}</li>`).join("")}</ul>` : ""}
    <div class="charts" style="margin-top:14px">${chart}</div>
    ${past ? `<p class="note">Previous edition from Sportradar match data.</p>` : ""}`;
}

/* ------------------------------------------------------------------ Trends (hand-drawn SVG charts) */
function barChart({ data, valueFmt = v => fmt(v), yMin = 0, height = 220, tipFmt }) {
  const W = 520, H = height, pad = { l: 40, r: 10, t: 18, b: 28 };
  const vals = data.map(d => d.v).filter(has);
  if (!vals.length) return `<p class="note">No data yet.</p>`;
  let max = Math.max(...vals), min = yMin === "auto" ? Math.min(...vals) : yMin;
  if (yMin === "auto") { const span = Math.max(max - min, 1); min = Math.floor(min - span * 0.6); max = max + span * 0.2; }
  const ticks = niceTicks(min, max, 4);
  min = ticks[0]; max = ticks[ticks.length - 1];
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const bw = Math.min(46, iw / data.length * 0.62);
  const x = i => pad.l + iw * (i + 0.5) / data.length;
  const y = v => pad.t + ih - (v - min) / (max - min) * ih;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  s += `<g class="grid">${ticks.map(t => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g>`;
  s += `<g class="axis">${ticks.map(t => `<text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("")}</g>`;
  data.forEach((d, i) => {
    const cx = x(i);
    if (has(d.v)) {
      const top = y(d.v), base = y(min), h = Math.max(base - top, 1);
      const r = Math.min(4, bw / 2, h);
      // bar with 4px rounded top, square at the baseline
      s += `<path class="bar" data-i="${i}" d="M${cx - bw / 2},${base} V${top + r} Q${cx - bw / 2},${top} ${cx - bw / 2 + r},${top} H${cx + bw / 2 - r} Q${cx + bw / 2},${top} ${cx + bw / 2},${top + r} V${base} Z"/>`;
      s += `<text class="val" x="${cx}" y="${top - 5}" text-anchor="middle">${valueFmt(d.v)}</text>`;
    }
    s += `<text class="lbl" x="${cx}" y="${H - 9}" text-anchor="middle">${esc(d.label)}</text>`;
    s += `<rect class="hit" data-i="${i}" x="${cx - iw / data.length / 2}" y="${pad.t}" width="${iw / data.length}" height="${ih}" data-tip="${esc(tipFmt ? tipFmt(d) : `${d.label}: ${valueFmt(d.v)}`)}"/>`;
  });
  return s + `</svg>`;
}
function niceTicks(min, max, n) {
  const span = max - min || 1;
  const step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(k => k >= step0) || 10 * mag;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
function renderTrends() {
  const d = done();
  if (!d.length) return `<h2>Trends</h2><p class="empty">Charts appear once the first matches are finished.</p>`;
  const rounds = ROUNDS.filter(r => d.some(m => m.round === r));
  const perRound = rounds.map(r => {
    const ms = d.filter(m => m.round === r);
    const avgs = ms.flatMap(m => [stat(m, 0, "avg"), stat(m, 1, "avg")]).filter(has);
    const n180 = SR_ACTIVE() ? sum(ms.flatMap(m => [stat(m, 0, "n180") || 0, stat(m, 1, "n180") || 0])) : null;
    return { r, label: ROUND_SHORT[r], avg: mean(avgs), n: ms.length, n180, per: n180 !== null && ms.length ? n180 / ms.length : null };
  });
  const days = [...new Set(d.filter(m => m.date).map(m => m.date))].sort();
  const perDay = days.map(day => {
    const ms = d.filter(m => m.date === day);
    const avgs = ms.flatMap(m => [stat(m, 0, "avg"), stat(m, 1, "avg")]).filter(has);
    return { label: niceDate(day, { day: "numeric", month: "short" }), v: mean(avgs), n: ms.length };
  });
  // Best match averages and closest matches by legs.
  const perf = d.flatMap(m => [0, 1].map(s => ({ m, s, avg: stat(m, s, "avg") }))).filter(x => has(x.avg)).sort((a, b) => b.avg - a.avg).slice(0, 10);
  const close = d.filter(m => m.sets && m.sets.length).map(m => {
    const legs = [0, 1].map(s => sum(m.sets.map(x => Number(x[s]) || 0)));
    return { m, legs, diff: Math.abs(legs[0] - legs[1]), total: legs[0] + legs[1] };
  }).sort((a, b) => a.diff - b.diff || b.total - a.total).slice(0, 10);
  const charts = [
    `<div class="chart"><h3>Average by round</h3><p>Mean 3-dart average of every player in every finished match.</p>${barChart({ data: perRound.map(x => ({ label: x.label, v: x.avg, n: x.n })), yMin: "auto", tipFmt: x => `${x.label}: ${fmt(x.v)} average over ${x.n} matches` })}</div>`,
  ];
  if (SR_ACTIVE()) {
    charts.push(`<div class="chart"><h3>180s per match, by round</h3><p>Total 180s divided by matches played. Later rounds are longer, so they have more.</p>${barChart({ data: perRound.map(x => ({ label: x.label, v: x.per, total: x.n180, n: x.n })), valueFmt: v => fmt(v, 1), tipFmt: x => `${x.label}: ${x.total} 180s in ${x.n} matches (${fmt(x.v, 1)} per match)` })}</div>`);
  }
  if (perDay.length > 1) {
    charts.push(`<div class="chart"><h3>Average by day</h3><p>Mean 3-dart average of each day's finished matches.</p>${barChart({ data: perDay, yMin: "auto", valueFmt: v => fmt(v, 1), tipFmt: x => `${x.label}: ${fmt(x.v)} over ${x.n} matches` })}</div>`);
  }
  return `<h2>Trends</h2><p class="lead">How scoring has moved through the tournament, from ${d.length} finished matches.</p>
    <div class="charts">${charts.join("")}</div>
    <div class="charts" style="margin-top:14px">
      <div><h3>Highest match averages</h3><div class="table-wrap"><table><thead><tr><th>#</th><th>Player</th><th class="num">Avg</th><th>Opponent</th><th>Round</th></tr></thead><tbody>
        ${perf.map((x, i) => `<tr data-match="${x.m.id}" style="cursor:pointer"><td class="rank">${i + 1}</td><td>${pname(x.m.p[x.s])}</td><td class="num">${fmt(x.avg)}</td><td>${pname(x.m.p[1 - x.s])}</td><td>${ROUND_SHORT[x.m.round]}</td></tr>`).join("")}
      </tbody></table></div></div>
      <div><h3>Closest matches</h3><div class="table-wrap"><table><thead><tr><th>Match</th><th class="num">Sets</th><th class="num">Legs</th><th>Round</th></tr></thead><tbody>
        ${close.map(x => `<tr data-match="${x.m.id}" style="cursor:pointer"><td>${pname(x.m.p[0], { link: false })} v ${pname(x.m.p[1], { link: false })}</td><td class="num">${x.m.score[0]}–${x.m.score[1]}</td><td class="num">${x.legs[0]}–${x.legs[1]}</td><td>${ROUND_SHORT[x.m.round]}</td></tr>`).join("") || `<tr><td colspan="4" class="note">Leg scores not available yet.</td></tr>`}
      </tbody></table></div></div>
    </div>`;
}

/* ------------------------------------------------------------------ Predictor */
const pred = { picks: {}, name: "", shared: null, section: null };
function loadPicks() {
  try {
    const saved = JSON.parse(localStorage.getItem(PICKS_KEY) || "{}");
    pred.picks = saved.picks || {};
    pred.name = saved.name || "";
  } catch { pred.picks = {}; }
}
function savePicks() { try { localStorage.setItem(PICKS_KEY, JSON.stringify({ picks: pred.picks, name: pred.name, saved: new Date().toISOString() })); } catch { /* private mode */ } }

/* The visitor's bracket: a match's winner is their pick if they made one, otherwise the real winner. */
function predWinner(id, picks) {
  if (picks[id]) return picks[id];
  const m = M(id);
  return m.status === "done" ? m.p[m.winner] : null;
}
function predSides(id, picks) {
  const m = M(id);
  const ri = ROUNDS.indexOf(m.round);
  if (ri === 0) return [m.p[0], m.p[1]];
  const prev = ROUNDS[ri - 1];
  return [0, 1].map(s => predWinner(`${prev}-${2 * m.index + s + 1}`, picks));
}
function nextOf(id) {
  const m = M(id);
  const ri = ROUNDS.indexOf(m.round);
  if (ri >= ROUNDS.length - 1) return null;
  return `${ROUNDS[ri + 1]}-${Math.floor(m.index / 2) + 1}`;
}
function makePick(id, pid) {
  const m = M(id);
  if (m.status === "done") return; // locked
  const old = pred.picks[id];
  if (old === pid) { delete pred.picks[id]; clearDownstream(id, old); }
  else { pred.picks[id] = pid; if (old) clearDownstream(id, old); }
  savePicks();
}
function clearDownstream(id, pid) {
  let n = nextOf(id);
  while (n) {
    if (pred.picks[n] === pid && M(n).status !== "done") delete pred.picks[n];
    n = nextOf(n);
  }
}
/* A player is out of the real tournament: a pick of them that hasn't been played yet can't come true. */
function eliminated(pid) { const p = player(pid); return p && p.status === "out"; }
function scorePicks(picks) {
  let right = 0, wrong = 0, points = 0, possible = 0, open = 0;
  for (const id of ORDER) {
    const pk = picks[id];
    if (!pk) continue;
    const m = M(id);
    if (m.status === "done") {
      if (m.p[m.winner] === pk) { right++; points += PICK_POINTS[m.round]; } else wrong++;
    } else {
      open++;
      if (!eliminated(pk)) possible += PICK_POINTS[m.round];
    }
  }
  return { right, wrong, points, max: points + possible, open };
}
/* Share links: 2 bits per match (0 none, 1 top, 2 bottom) relative to the visitor's own bracket, base64url. */
function encodePicks(picks) {
  const bytes = new Uint8Array(Math.ceil(ORDER.length / 4));
  ORDER.forEach((id, i) => {
    const pk = picks[id];
    if (!pk) return;
    const sides = predSides(id, picks);
    const v = sides[0] === pk ? 1 : sides[1] === pk ? 2 : 0;
    bytes[i >> 2] |= v << ((i & 3) * 2);
  });
  let bin = "";
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodePicks(code) {
  const picks = {};
  try {
    const bin = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
    ORDER.forEach((id, i) => {
      const v = (bin.charCodeAt(i >> 2) >> ((i & 3) * 2)) & 3;
      if (!v) return;
      const sides = predSides(id, picks);
      const pk = sides[v - 1];
      if (pk) picks[id] = pk;
    });
  } catch { /* bad link */ }
  return picks;
}
function predCell(picks, readOnly) {
  return m => {
    const sides = predSides(m.id, picks);
    const pk = picks[m.id];
    const locked = m.status === "done";
    const side = s => {
      const pid = sides[s];
      let cls = !pid ? "tbd" : "";
      if (pid) {
        if (m.status === "done") {
          const real = m.p[m.winner];
          if (pk === pid) cls = real === pid ? "right" : "wrong";
          else if (!pk && real === pid) cls = "win";
          else if (!pk) cls = "lose";
          if (!pk && m.p[s] !== pid) cls += "";
        } else if (pk === pid) {
          cls = eliminated(pid) ? "picked busted" : "picked";
        } else if (eliminated(pid) && ROUNDS.indexOf(m.round) > 0) {
          cls = "busted";
        }
      }
      if (locked || readOnly || !pid) cls += " locked";
      const sc = m.status === "done" && m.p[s] === pid ? (m.score[s] ?? "") : "";
      return `<div class="side ${cls}" ${!locked && !readOnly && pid ? `data-pick="${m.id}" data-pid="${esc(pid)}" role="button" tabindex="0"` : ""}><span class="nm">${pid ? pname(pid, { link: false }) : (readOnly ? "–" : "Pick earlier rounds")}</span><span class="sc">${esc(sc)}</span></div>`;
    };
    const tip = locked ? "Finished, so locked" : m.status === "live" ? "In play: picks still open until it finishes" : "";
    return `<div class="bm pick ${m.status === "live" ? "live" : ""}" title="${tip}">${side(0)}${side(1)}</div>`;
  };
}
function renderPredict(param) {
  loadPicks();
  if (param === "league") return renderLeague();
  if (param && param.startsWith("lg=")) {
    const n = addToLeague(parseBracketLinks(`#/predict/${param}`));
    leagueMsg.text = n ? `Added ${n} bracket${n > 1 ? "s" : ""} from the league link.` : "Your league already has these brackets.";
    history.replaceState(null, "", "#/predict/league");
    const html = renderLeague(); leagueMsg.text = ""; return html;
  }
  let shared = null, sec = null;
  if (param && param.startsWith("s=")) {
    const parts = new URLSearchParams(param);
    shared = { picks: decodePicks(parts.get("s") || ""), name: parts.get("n") || "", code: parts.get("s") || "" };
    sec = parts.get("v");
  } else if (param) sec = param;
  pred.shared = shared;
  const key = QUARTERS.some(q => q.key === sec) ? sec : (pred.section || "q1");
  pred.section = key;
  const picks = shared ? shared.picks : pred.picks;
  const sc = scorePicks(picks);
  const champ = predWinner("F-1", picks);
  const toPick = ORDER.filter(id => M(id).status !== "done").length;
  const made = ORDER.filter(id => picks[id] && M(id).status !== "done").length;
  const base = shared ? `#/predict/${param.split("&v=")[0]}&v=` : "#/predict/";
  const seg = `<div class="seg" role="group" aria-label="Bracket section">${QUARTERS.map(q => `<button aria-pressed="${q.key === key}" data-go="${base}${q.key}">${q.label}</button>`).join("")}</div>`;
  const head = shared
    ? `<p class="warn">You're looking at ${shared.name ? `<b>${esc(shared.name)}</b>'s` : "a shared"} bracket. <button class="btn primary" id="addShared">Add to my friends league</button> <button class="btn" id="copyShared">Use these picks as mine</button> <a class="btn" href="#/predict">Back to my picks</a></p>`
    : `<div class="toolbar"><input type="text" id="pname" placeholder="Your name (shown on shared links)" value="${esc(pred.name)}" maxlength="30" aria-label="Your name">
        <button class="btn primary" id="share">Copy share link</button>
        <button class="btn" id="autofill" title="Fill every open match with the higher seed, or the first player listed">Fill the rest by seeding</button>
        <button class="btn" id="reset">Clear my picks</button><a class="btn" href="#/predict/league">Friends league</a><span id="shareMsg" class="note"></span></div>`;
  return `<h2>Predictor</h2><p class="lead">Pick the winner of every match still to play, all the way to the final. Finished matches are locked. Picks are saved in this browser and score points as results come in: 1 for a first-round pick, doubling each round to 64 for the champion.</p>
    ${head}
    <dl class="score-box">
      <div><dt>Points</dt><dd>${sc.points}</dd></div>
      <div><dt>Correct picks</dt><dd>${sc.right}<span class="note"> / ${sc.right + sc.wrong}</span></dd></div>
      <div><dt>Max possible</dt><dd>${sc.max}</dd></div>
      <div><dt>Picks made</dt><dd>${made}<span class="note"> / ${toPick}</span></dd></div>
    </dl>
    ${champ ? `<div class="champion-pick">Champion: <b>${pname(champ, { link: false })}</b></div>` : ""}
    <div class="toolbar">${seg}</div>
    <div class="bracket-wrap">${bracketGrid(key, predCell(picks, !!shared))}</div>
    <p class="note">Blue = your pick. Green = right, red = wrong. Struck-through names are already out, so that pick can't score.</p>`;
}
/* ------------------------------------------------------------------ Friends league (kept in this browser, no signup) */
const LEAGUE_KEY = "pdcwc2027-league-v1";
function loadLeague() { try { return JSON.parse(localStorage.getItem(LEAGUE_KEY) || "[]").filter(e => e && e.code); } catch { return []; } }
function saveLeague(l) { try { localStorage.setItem(LEAGUE_KEY, JSON.stringify(l)); } catch { /* private mode */ } }
const b64url = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
/* Pull every bracket out of pasted text: share links, or a league link holding several. */
function parseBracketLinks(text) {
  const out = [];
  const lg = /lg=([A-Za-z0-9_-]+)/.exec(text || "");
  if (lg) { try { for (const [name, code] of JSON.parse(unb64url(lg[1]))) if (code) out.push({ name: String(name || "").slice(0, 30), code: String(code) }); } catch { /* bad link */ } }
  const re = /[#&/?]s=([A-Za-z0-9_-]+)(?:&n=([^&\s#]*))?/g;
  let m;
  while ((m = re.exec(text || ""))) {
    let name = "";
    try { name = decodeURIComponent((m[2] || "").replace(/\+/g, " ")); } catch { name = m[2] || ""; }
    out.push({ name: name.slice(0, 30), code: m[1] });
  }
  return out;
}
function addToLeague(entries) {
  const league = loadLeague();
  const mine = encodePicks(pred.picks);
  let added = 0;
  for (const e of entries) {
    if (e.code === mine) continue;
    const same = league.find(x => x.code === e.code || (e.name && x.name.toLowerCase() === e.name.toLowerCase()));
    if (same) { same.code = e.code; if (e.name) same.name = e.name; continue; } // a newer link from the same friend replaces the old one
    league.push({ name: e.name || `Friend ${league.length + 1}`, code: e.code, added: new Date().toISOString() });
    added++;
  }
  saveLeague(league);
  return added;
}
function leagueLink() {
  const rows = [[pred.name || "", encodePicks(pred.picks)], ...loadLeague().map(e => [e.name, e.code])];
  return `${location.origin}${location.pathname}#/predict/lg=${b64url(JSON.stringify(rows))}`;
}
const leagueMsg = { text: "" };
function renderLeague() {
  loadPicks();
  const league = loadLeague();
  const rows = [{ name: pred.name || "You", me: true, picks: pred.picks, code: encodePicks(pred.picks) },
    ...league.map((e, i) => ({ ...e, i, picks: decodePicks(e.code) }))]
    .map(r => ({ ...r, sc: scorePicks(r.picks), champ: predWinner("F-1", r.picks) }))
    .sort((a, b) => b.sc.points - a.sc.points || b.sc.max - a.sc.max || b.sc.right - a.sc.right || a.name.localeCompare(b.name));
  let rank = 0, prev = null;
  const body = rows.map((r, n) => {
    if (!prev || r.sc.points !== prev.sc.points) rank = n + 1;
    prev = r;
    const view = r.me ? "#/predict" : `#/predict/s=${r.code}&n=${encodeURIComponent(r.name)}`;
    return `<tr class="${r.me ? "me" : ""}"><td class="rank">${rank}</td>
      <td><a href="${view}">${esc(r.name)}</a>${r.me ? ` <span class="note">(you)</span>` : ""}</td>
      <td class="num"><b>${r.sc.points}</b></td><td class="num">${r.sc.right}<span class="note">/${r.sc.right + r.sc.wrong}</span></td><td class="num">${r.sc.max}</td>
      <td>${r.champ ? pname(r.champ, { link: false }) : `<span class="note">–</span>`}</td>
      <td>${r.me ? "" : `<button class="btn small" data-unleague="${r.i}" aria-label="Remove ${esc(r.name)}">Remove</button>`}</td></tr>`;
  }).join("");
  return `<h2>Friends league</h2>
    <p class="lead">Compare your bracket with friends. Ask them to copy their share link on the Predictor tab, then paste the links here. No signup: the league is kept in this browser, and a newer link from the same friend replaces the old one.</p>
    <div class="toolbar"><a class="btn" href="#/predict">← My bracket</a></div>
    <div class="league-add">
      <label for="leaguePaste" class="note">Paste one or more share links, or a league link</label>
      <textarea id="leaguePaste" rows="3" placeholder="https://…#/predict/s=…&amp;n=Sam"></textarea>
      <div class="toolbar"><button class="btn primary" id="leagueAdd">Add to league</button>
        <button class="btn" id="leagueCopy" ${league.length ? "" : "disabled"}>Copy league link</button>
        <span id="leagueMsg" class="note">${esc(leagueMsg.text)}</span></div>
    </div>
    <div class="table-wrap"><table class="league"><thead><tr><th>#</th><th>Name</th><th class="num">Points</th><th class="num">Correct</th><th class="num">Max possible</th><th>Champion pick</th><th></th></tr></thead>
      <tbody>${body}</tbody></table></div>
    ${league.length ? "" : `<p class="note">Only your bracket so far. Add a friend's link above to start the table.</p>`}
    <p class="note">Points: 1 for a first-round pick, doubling each round to 64 for the champion. A league link holds everyone's brackets, so one person can build the league and send it to the group chat.</p>`;
}
document.addEventListener("click", e => {
  const t = e.target;
  if (t.id === "leagueAdd") {
    const found = parseBracketLinks($("#leaguePaste").value);
    const n = found.length ? addToLeague(found) : 0;
    leagueMsg.text = !found.length ? "No share links found in that text." : n ? `Added ${n} bracket${n > 1 ? "s" : ""}.` : "Updated. Those brackets were already in your league.";
    rerender(); leagueMsg.text = "";
  } else if (t.id === "leagueCopy") {
    const url = leagueLink();
    const done = () => { $("#leagueMsg").textContent = "League link copied."; };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt("Copy this link", url));
    else prompt("Copy this link", url);
  } else if (t.closest("[data-unleague]")) {
    const i = +t.closest("[data-unleague]").dataset.unleague;
    const l = loadLeague(); l.splice(i, 1); saveLeague(l); rerender();
  } else if (t.id === "addShared" && pred.shared) {
    const n = addToLeague([{ name: pred.shared.name, code: pred.shared.code }]);
    leagueMsg.text = n ? `Added ${pred.shared.name || "this bracket"} to your league.` : "Updated in your league.";
    location.hash = "#/predict/league";
  }
});

function autofill() {
  for (const id of ORDER) {
    const m = M(id);
    if (m.status === "done" || pred.picks[id]) continue;
    const [a, b] = predSides(id, pred.picks);
    if (!a || !b) continue;
    const sa = (player(a) || {}).seed || 999, sb = (player(b) || {}).seed || 999;
    pred.picks[id] = sb < sa ? b : a;
  }
  savePicks();
}

/* ------------------------------------------------------------------ router and events */
const VIEWS = { about: renderAbout, match: renderMatch, odds: renderOdds, h2h: renderH2H, records: renderRecords, today: renderToday, bracket: renderBracket, leaders: renderLeaders, players: renderPlayers, player: renderPlayer, trends: renderTrends, predict: renderPredict };
async function route() {
  const [, view = "today", ...rest] = (location.hash || "#/today").split("/");
  const param = rest.length ? decodeURIComponent(rest.join("/")) : null;
  const fn = VIEWS[view] || renderToday;
  if (view === "players" || view === "player") await loadProfiles();
  if (view === "h2h" || view === "match") await loadH2H();
  state.view = view;
  document.querySelectorAll(".tabs a").forEach(a => a.classList.toggle("active", a.dataset.view === (view === "player" ? "players" : view === "match" ? "today" : view)));
  const keepScroll = window.scrollY;
  // Keep the bracket's sideways scroll when the same section is redrawn (e.g. after a pick),
  // so on a phone the later rounds stay in view.
  const wrap = $(".bracket-wrap");
  const keepX = wrap && route.lastHash === location.hash ? wrap.scrollLeft : 0;
  route.prev = route.lastHash;
  route.lastHash = location.hash;
  $("#view").innerHTML = fn(param);
  const wrap2 = $(".bracket-wrap");
  if (wrap2 && keepX) wrap2.scrollLeft = keepX;
  if (view === "predict" || view === "bracket" || view === "leaders") window.scrollTo(0, keepScroll);
  else if (!route.first) window.scrollTo(0, 0);
  route.first = false;
}
route.first = true;
function rerender() { route(); }

document.addEventListener("click", e => {
  const t = e.target;
  const go = t.closest("[data-go]");
  if (go) { location.hash = go.dataset.go; return; }
  const day = t.closest("[data-day]");
  if (day && day.dataset.day) { location.hash = `#/today/${day.dataset.day}`; return; }
  const pick = t.closest("[data-pick]");
  if (pick) { makePick(pick.dataset.pick, pick.dataset.pid); rerender(); return; }
  const sort = t.closest("th[data-sort]");
  if (sort) { if (lb.sort === sort.dataset.sort) lb.asc = !lb.asc; else { lb.sort = sort.dataset.sort; lb.asc = false; } rerender(); return; }
  const rb = t.closest("[data-lbround]");
  if (rb) { lb.round = rb.dataset.lbround; rerender(); return; }
  if (t.closest("a")) return;
  const mm = t.closest("[data-match]");
  if (mm && !t.closest("a")) { location.hash = `#/match/${mm.dataset.match}`; return; }
  if (t.id === "share") {
    const code = encodePicks(pred.picks);
    const url = `${location.origin}${location.pathname}#/predict/s=${code}${pred.name ? `&n=${encodeURIComponent(pred.name)}` : ""}`;
    const done = () => { $("#shareMsg").textContent = "Link copied."; };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, () => prompt("Copy this link", url));
    else prompt("Copy this link", url);
    return;
  }
  if (t.id === "h2hGo") {
    const a = pidByName($("#h2hA").value) || $("#h2hSelA").value, b = pidByName($("#h2hB").value) || $("#h2hSelB").value;
    if (a && b) location.hash = `#/h2h/${a}/${b}`;
    return;
  }
  if (t.id === "reset") { if (confirm("Clear all your picks?")) { pred.picks = {}; savePicks(); rerender(); } return; }
  if (t.id === "autofill") { autofill(); rerender(); return; }
  if (t.id === "copyShared" && pred.shared) {
    if (!Object.keys(pred.picks).length || confirm("Replace your own picks with these?")) {
      pred.picks = { ...pred.shared.picks }; savePicks(); location.hash = "#/predict";
    }
  }
});
document.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-pick]")) { e.preventDefault(); e.target.click(); }
});
document.addEventListener("change", e => {
  if (e.target.id !== "h2hSelA" && e.target.id !== "h2hSelB") return;
  const side = e.target.id.slice(-1), p = player(e.target.value);
  $(`#h2h${side}`).value = p ? p.name : "";
  const a = $("#h2hSelA").value, b = $("#h2hSelB").value;
  if (a && b && a !== b) location.hash = `#/h2h/${a}/${b}`;
});
document.addEventListener("input", e => {
  if (e.target.id === "psearch") {
    playerQuery = e.target.value;
    const pos = e.target.selectionStart;
    $("#view").innerHTML = renderPlayers();
    const inp = $("#psearch"); inp.focus(); inp.setSelectionRange(pos, pos);
  }
  if (e.target.id === "pname") { pred.name = e.target.value; savePicks(); }
});
// Chart tooltips
document.addEventListener("pointermove", e => {
  const tip = $("#tip");
  const hit = e.target.closest && e.target.closest("[data-tip]");
  document.querySelectorAll(".bar.hot").forEach(b => b.classList.remove("hot"));
  if (!hit) { tip.hidden = true; return; }
  const bar = hit.closest("svg").querySelector(`.bar[data-i="${hit.dataset.i}"]`);
  if (bar) bar.classList.add("hot");
  tip.textContent = hit.dataset.tip;
  tip.hidden = false;
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  tip.style.left = `${x}px`; tip.style.top = `${e.clientY + 14}px`;
});

/* ------------------------------------------------------------------ Player card image */
const COUNTRY_NAMES = {"ENG": "England", "SCO": "Scotland", "WAL": "Wales", "NIR": "Northern Ireland", "IRL": "Ireland", "NED": "Netherlands", "BEL": "Belgium", "GER": "Germany", "AUT": "Austria", "SUI": "Switzerland", "POL": "Poland", "CZE": "Czech Republic", "SVK": "Slovakia", "HUN": "Hungary", "CRO": "Croatia", "SRB": "Serbia", "SLO": "Slovenia", "LTU": "Lithuania", "LAT": "Latvia", "EST": "Estonia", "FIN": "Finland", "SWE": "Sweden", "NOR": "Norway", "DEN": "Denmark", "ISL": "Iceland", "FRA": "France", "ESP": "Spain", "POR": "Portugal", "ITA": "Italy", "GRE": "Greece", "ROU": "Romania", "BUL": "Bulgaria", "UKR": "Ukraine", "GIB": "Gibraltar", "AUS": "Australia", "NZL": "New Zealand", "USA": "United States", "CAN": "Canada", "BRA": "Brazil", "ARG": "Argentina", "JPN": "Japan", "CHN": "China", "HKG": "Hong Kong", "PHI": "Philippines", "IND": "India", "BHR": "Bahrain", "RSA": "South Africa", "KEN": "Kenya", "SGP": "Singapore", "THA": "Thailand", "MAS": "Malaysia", "KOR": "South Korea", "TPE": "Chinese Taipei", "ISR": "Israel", "GUY": "Guyana", "JAM": "Jamaica", "MEX": "Mexico", "UZB": "Uzbekistan", "KAZ": "Kazakhstan", "BIH": "Bosnia and Herzegovina", "LUX": "Luxembourg", "MLT": "Malta", "CYP": "Cyprus", "TUR": "Turkey", "IDN": "Indonesia", "VIE": "Vietnam", "PER": "Peru", "CHI": "Chile", "COL": "Colombia", "FRO": "Faroe Islands", "MDA": "Moldova", "GEO": "Georgia", "ARM": "Armenia", "MGL": "Mongolia", "MAC": "Macau", "NEP": "Nepal", "PAK": "Pakistan", "SRI": "Sri Lanka", "URU": "Uruguay", "VEN": "Venezuela"};
function loadImg(src) {
  return new Promise(res => {
    if (!src) return res(null);
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
    setTimeout(() => res(null), 6000);
  });
}
function fitText(ctx, text, maxW, size, weight = 800) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${CARD_FONT}`; s -= 2; } while (ctx.measureText(text).width > maxW && s > 20);
}
const CARD_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
async function drawCard(pid, withPhoto = true) {
  const p = player(pid), prof = (state.profiles || {})[pid] || {};
  const t = playerTotals()[pid];
  const W = 1080, H = 1350, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  // background
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#2b0f63"); g.addColorStop(1, "#123a8f");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#2fd27a"; ctx.fillRect(0, 0, W, 14); ctx.fillRect(0, H - 14, W, 14);
  // dartboard rings, faint, top right
  ctx.save(); ctx.globalAlpha = 0.07; ctx.strokeStyle = "#fff";
  for (let r = 60; r < 520; r += 70) { ctx.lineWidth = r % 140 ? 18 : 6; ctx.beginPath(); ctx.arc(W - 40, 120, r, 0, Math.PI * 2); ctx.stroke(); }
  ctx.restore();
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.font = `600 34px ${CARD_FONT}`;
  ctx.fillText("World Darts Championship", 72, 104);
  const tw = ctx.measureText("World Darts Championship ").width;
  ctx.fillStyle = "#2fd27a"; ctx.fillText("2026/27", 72 + tw, 104);
  // photo or initials
  const px = 72, py = 160, ps = 300;
  const im = withPhoto ? await loadImg(prof.thumbnail) : null;
  ctx.save(); roundRect(ctx, px, py, ps, ps, 28); ctx.clip();
  if (im) {
    const s = Math.max(ps / im.width, ps / im.height);
    const iw = im.width * s, ih = im.height * s;
    ctx.drawImage(im, px + (ps - iw) / 2, py + Math.min(0, (ps - ih) / 4), iw, ih);
  } else {
    ctx.fillStyle = "rgba(255,255,255,.12)"; ctx.fillRect(px, py, ps, ps);
    ctx.fillStyle = "#fff"; ctx.font = `800 120px ${CARD_FONT}`; ctx.textAlign = "center";
    ctx.fillText(p.name.split(/\s+/).map(w => w[0]).slice(0, 2).join(""), px + ps / 2, py + ps / 2 + 42);
    ctx.textAlign = "left";
  }
  ctx.restore();
  ctx.strokeStyle = "#2fd27a"; ctx.lineWidth = 6; roundRect(ctx, px, py, ps, ps, 28); ctx.stroke();
  // name block
  const nx = px + ps + 44, nw = W - nx - 60;
  const parts = p.name.split(/\s+/);
  const first = parts.length > 1 ? parts.slice(0, -1).join(" ") : "", last = parts[parts.length - 1];
  ctx.fillStyle = "#fff";
  fitText(ctx, first, nw, 54, 600); ctx.fillText(first, nx, py + 70);
  fitText(ctx, last.toUpperCase(), nw, 92); ctx.fillText(last.toUpperCase(), nx, py + 160);
  const nick = prof.nickname ? prof.nickname.split(",")[0].replace(/^["“]|["”]$/g, "").trim() : "";
  if (nick) { ctx.fillStyle = "#2fd27a"; fitText(ctx, `“${nick}”`, nw, 40, 600); ctx.fillText(`“${nick}”`, nx, py + 214); }
  ctx.fillStyle = "rgba(255,255,255,.8)"; ctx.font = `500 32px ${CARD_FONT}`;
  const sub = [COUNTRY_NAMES[p.country] || p.country, p.seed ? `Seed ${p.seed}` : null].filter(Boolean).join("  ·  ");
  ctx.fillText(sub, nx, py + 274);
  // status pill
  const statusTxt = p.status === "champion" ? "WORLD CHAMPION" : p.status === "out" ? `OUT IN THE ${(ROUND_NAME[p.eliminated_in] || "").toUpperCase()}` : "STILL IN";
  ctx.font = `800 30px ${CARD_FONT}`;
  const sw = ctx.measureText(statusTxt).width + 48;
  ctx.fillStyle = p.status === "out" ? "rgba(255,255,255,.16)" : "#2fd27a";
  roundRect(ctx, 72, 510, sw, 58, 29); ctx.fill();
  ctx.fillStyle = p.status === "out" ? "#fff" : "#06210f"; ctx.fillText(statusTxt, 96, 550);
  const pz = prize(pid);
  if (pz) {
    ctx.fillStyle = "rgba(255,255,255,.85)"; ctx.font = `600 30px ${CARD_FONT}`; ctx.textAlign = "right";
    ctx.fillText(`Prize money ${money(pz.banked)}`, W - 72, 550); ctx.textAlign = "left";
  }
  // stat tiles
  const tiles = t ? [
    ["Average", fmt(t.avg)], ["Best match avg", fmt(t.best)], ["Won–lost", `${t.won}–${t.played - t.won}`],
    ...(SR_ACTIVE() && t.has.n180 ? [["180s", String(t.n180)], ["Checkout %", fmt(t.coPct, 1)], ["High checkout", String(t.coHi ?? "–")]] : []),
  ] : [];
  const cols = 3, tw2 = (W - 144 - 2 * 24) / cols, th = 150;
  tiles.forEach(([k, v], i) => {
    const x = 72 + (i % cols) * (tw2 + 24), y = 610 + Math.floor(i / cols) * (th + 24);
    ctx.fillStyle = "rgba(255,255,255,.09)"; roundRect(ctx, x, y, tw2, th, 20); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.font = `600 26px ${CARD_FONT}`; ctx.fillText(k.toUpperCase(), x + 26, y + 46);
    ctx.fillStyle = "#fff"; ctx.font = `800 64px ${CARD_FONT}`; ctx.fillText(v, x + 26, y + 120);
  });
  if (!tiles.length) { ctx.fillStyle = "rgba(255,255,255,.8)"; ctx.font = `500 34px ${CARD_FONT}`; ctx.fillText("First match still to come.", 72, 680); }
  // results
  let y = 610 + Math.ceil(tiles.length / cols) * (th + 24) + 40;
  const ms = allMatches().filter(m => m.p.includes(pid) && m.status === "done");
  ctx.font = `600 30px ${CARD_FONT}`;
  for (const m of ms.slice(-4)) {
    const s = m.p.indexOf(pid), won = m.winner === s;
    ctx.fillStyle = won ? "#2fd27a" : "#ff8a8a"; ctx.font = `800 30px ${CARD_FONT}`;
    ctx.fillText(won ? "W" : "L", 72, y);
    ctx.fillStyle = "#fff"; ctx.font = `600 30px ${CARD_FONT}`;
    const opp = player(m.p[1 - s]);
    const line = `${ROUND_SHORT[m.round]}  ${m.score[s]}–${m.score[1 - s]} v ${opp ? opp.name : "?"}`;
    ctx.fillText(line, 118, y);
    const a = stat(m, s, "avg");
    if (has(a)) { ctx.textAlign = "right"; ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillText(`avg ${fmt(a)}`, W - 72, y); ctx.textAlign = "left"; }
    y += 52;
  }
  const nx2 = allMatches().find(m => m.p.includes(pid) && (m.status === "scheduled" || m.status === "live") && m.p[0] && m.p[1]);
  if (nx2 && p.status !== "out") {
    const opp = player(nx2.p[1 - nx2.p.indexOf(pid)]);
    const when = nx2.date ? niceDate(nx2.date, { weekday: "short", day: "numeric", month: "short" }) : "";
    y = Math.max(y + 10, tiles.length ? 0 : 760);
    ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.font = `600 26px ${CARD_FONT}`; ctx.fillText("NEXT", 72, y);
    ctx.fillStyle = "#fff"; ctx.font = `700 38px ${CARD_FONT}`;
    fitText(ctx, `${ROUND_NAME[nx2.round]} v ${opp ? opp.name : "?"}`, W - 144, 38, 700);
    ctx.fillText(`${ROUND_NAME[nx2.round]} v ${opp ? opp.name : "?"}`, 72, y + 50);
    if (when) { ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.font = `500 30px ${CARD_FONT}`; ctx.fillText(`${when}${nx2.time ? `, ${nx2.time}` : ""}`, 72, y + 94); }
  }
  // footer
  ctx.fillStyle = "rgba(255,255,255,.7)"; ctx.font = `500 26px ${CARD_FONT}`;
  ctx.fillText(`${location.host}${location.pathname}`.replace(/\/$/, ""), 72, H - 56);
  ctx.textAlign = "right";
  ctx.fillText(`Darts Champs · unofficial fan dashboard${im ? " · Photo: Wikimedia Commons" : ""}`, W - 72, H - 56);
  ctx.textAlign = "left";
  return c;
}
function canvasBlob(c) { return new Promise((res, rej) => { try { c.toBlob(b => b ? res(b) : rej(new Error("empty")), "image/png"); } catch (e) { rej(e); } }); }
async function openCard(pid) {
  const p = player(pid);
  if (!p) return;
  box(`<h3 style="margin-top:0">Player card</h3><p class="note">Making the image…</p>`);
  let c = await drawCard(pid), blob;
  try { blob = await canvasBlob(c); } catch { c = await drawCard(pid, false); blob = await canvasBlob(c); } // photo blocked by the browser
  const url = URL.createObjectURL(blob);
  const fname = `${pid}-world-championship-card.png`;
  const file = typeof File === "function" ? new File([blob], fname, { type: "image/png" }) : null;
  const canShare = file && navigator.canShare && navigator.canShare({ files: [file] });
  box(`<h3 style="margin-top:0">${esc(p.name)} card</h3>
    <img src="${url}" alt="Player card for ${esc(p.name)}" style="width:100%;border-radius:10px;display:block">
    <div class="toolbar" style="margin-top:12px">
      ${canShare ? `<button class="btn primary" id="cardShare">Share</button>` : ""}
      <a class="btn ${canShare ? "" : "primary"}" href="${url}" download="${fname}">Download image</a>
    </div>`);
  const sh = $("#cardShare");
  if (sh) sh.onclick = () => navigator.share({ files: [file], title: `${p.name} at the World Darts Championship` }).catch(() => {});
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-card]");
  if (b) openCard(b.dataset.card);
});

function themeNow() { return document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"); }
function themeIcon() { const b = $("#themeBtn"); if (b) b.textContent = themeNow() === "dark" ? "☀" : "☾"; }
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  themeIcon();
  try { localStorage.setItem("pdcwc-theme", t); } catch { /* private mode */ }
}
document.addEventListener("click", e => {
  if (!e.target.closest("#themeBtn")) return;
  setTheme(themeNow() === "dark" ? "light" : "dark");
});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

window.addEventListener("hashchange", route);
(async function init() {
  try {
    await load();
  } catch (err) {
    $("#view").innerHTML = `<p class="empty">Couldn't load the data. Try again in a minute.</p>`;
    console.error(err);
    return;
  }
  renderTopbar(); renderFooter(); themeIcon();
  await route();
  // Pick up new results without a reload while the page is open.
  setInterval(async () => {
    const before = state.site.generated_at;
    try { await load(); } catch { return; }
    if (state.site.generated_at !== before && !document.querySelector("#modal:not([hidden])") && document.activeElement?.tagName !== "INPUT") {
      renderTopbar(); renderFooter(); route();
    }
  }, 2 * 60 * 1000);
})();

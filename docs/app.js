"use strict";
/* Dashboard Bazaar Hunter. Jedyne źródło danych to data.json zapisany przez skaner. */

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => v === null || v === undefined || v === "" || !isFinite(v) ? null : Number(v);
const tc = v => num(v) === null ? "?" : Math.round(v).toLocaleString("pl-PL", { useGrouping: "always" });
const signed = v => num(v) === null ? "?" : (v > 0 ? "+" : v < 0 ? "−" : "") + tc(Math.abs(v));
const when = s => s ? new Date(s).toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "?";
const day = s => s ? new Date(s).toLocaleDateString("pl-PL") : "?";
const MONTHS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
const month = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(2, 4)}`;
const PARTS = { price_gap: "Okazja cenowa", sword: "Sword", charm: "Charm", boss: "Boss points", level: "Level", gems: "Gemy", mastery: "Mastery", potential: "Potencjał", transfer: "Transfer" };
const auctionUrl = id => `https://www.tibia.com/charactertrade/?subtopic=currentcharactertrades&page=details&auctionid=${Number(id)}`;

function load_(key, fallback) {
  try { return JSON.parse(localStorage.getItem("bh." + key)) ?? fallback; } catch { return fallback; }
}
function save_(key, value) {
  try { localStorage.setItem("bh." + key, JSON.stringify(value)); } catch { /* tryb prywatny */ }
}

let DATA = null;
let loadError = "";
const ui = {
  filters: load_("filters", {}), watch: load_("watch", { add: [], remove: [] }),
  compare: load_("compare", []), sort: load_("sort", "score"), band: null, strong: true,
};

/* ---------- dane ---------- */
function repository() {
  if (location.hostname.endsWith(".github.io")) {
    const owner = location.hostname.split(".")[0];
    return `${owner}/${location.pathname.split("/")[1] || location.hostname}`;
  }
  return document.querySelector("meta[name=repository]")?.content || DATA?.repository || null;
}

async function readData(url) {
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), 12000);
  try {
    const r = await fetch(url, {cache: "no-store", headers: url.startsWith("https://api.github.com/") ? {Accept:"application/vnd.github.raw+json"} : {}, credentials: "same-origin", signal: request.signal});
    if (!r.ok) throw new Error(r.status === 404 ? "brak" : `HTTP ${r.status}`);
    const data = await r.json();
    if (data.schema !== 1 || !Array.isArray(data.auctions) || !data.status?.last_ok ||
        !Number.isFinite(Date.parse(data.generated_at))) throw new Error("nieznany format danych");
    if (!DATA || Date.parse(data.generated_at) >= Date.parse(DATA.generated_at)) DATA = data;
  } finally { clearTimeout(timer); }
}

async function loadData() {
  const repo = repository();
  const url = repo ? `https://raw.githubusercontent.com/${repo}/bazaar-data/data.json` : "data.json";
  try {
    try {
      await readData(`${url}?v=${Math.floor(Date.now()/300000)}`);
    } catch (error) {
      if (!repo) throw error;
      await readData(`https://api.github.com/repos/${repo}/contents/data.json?ref=bazaar-data`);
    }
    loadError = "";
    save_("lastScan", DATA);
  } catch (e) {
    loadError = e.message;
    if (!DATA) {
      const saved = load_("lastScan", null);
      if (saved?.schema === 1 && Array.isArray(saved.auctions) && saved.status?.last_ok) DATA = saved;
      if (document.querySelector("meta[name=repository]")) {
        try { await readData("initial.json"); } catch { /* use the last valid scan */ }
      }
    }
  }
}

const watched = () => new Set([...(DATA?.criteria.watch_ids || []), ...ui.watch.add].filter(id => !ui.watch.remove.includes(id)));
const live = () => (DATA?.auctions || []).filter(a => new Date(a.end_utc) > new Date());
const find = id => (DATA?.auctions || []).find(a => a.id === id);
const budget = () => "budget" in ui.filters ? num(ui.filters.budget) : num(DATA?.criteria.budget_tc);
const total = a => a.bid === null ? null : a.bid + (a.extra_cost || 0);
const underMax = a => a.max_bid !== null && a.bid !== null && a.bid <= a.max_bid;

function matches(a) {
  const f = ui.filters, limit = budget();
  const atLeast = (value, min) => num(min) === null || (value !== null && value >= +min);
  return (limit === null || (total(a) !== null && total(a) <= limit))
    && atLeast(a.level, f.levelMin) && (num(f.levelMax) === null || a.level <= +f.levelMax)
    && atLeast(a.sword, f.sword) && atLeast(a.charm, f.charm) && atLeast(a.boss, f.boss)
    && (!f.transfer || a.transfer === "TAK") && (!f.below || underMax(a));
}

const SORTS = {
  score: ["Ocena", (a, b) => b.score - a.score],
  gap: ["Różnica %", (a, b) => (b.gap_pct ?? -1e9) - (a.gap_pct ?? -1e9)],
  end: ["Koniec", (a, b) => a.end_utc.localeCompare(b.end_utc)],
  bid: ["Najtańsze", (a, b) => (a.bid ?? 1e12) - (b.bid ?? 1e12)],
  boss: ["Boss points", (a, b) => (b.boss ?? -1) - (a.boss ?? -1)],
  charm: ["Charm points", (a, b) => (b.charm ?? -1) - (a.charm ?? -1)],
  sword: ["Sword", (a, b) => (b.sword ?? 0) - (a.sword ?? 0)],
};

/* ---------- klocki ---------- */
function left(end) {
  const min = Math.floor((new Date(end) - Date.now()) / 60000);
  if (min <= 0) return "zakończona";
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`;
  return `${Math.floor(min / 1440)} d ${Math.floor(min % 1440 / 60)} h`;
}

function ring(score) {
  const c = 2 * Math.PI * 22, color = score >= 60 ? "var(--good)" : score >= 40 ? "var(--warn)" : "var(--dim)";
  return `<svg class="ring" viewBox="0 0 52 52" role="img" aria-label="Ocena ${Number(score)} na 100">
    <circle cx="26" cy="26" r="22" fill="none" stroke="var(--line)" stroke-width="5"/>
    <circle cx="26" cy="26" r="22" fill="none" stroke="${color}" stroke-width="5" stroke-linecap="round"
      stroke-dasharray="${c * score / 100} ${c}" transform="rotate(-90 26 26)"/>
    <text x="26" y="31" text-anchor="middle">${Math.round(score)}</text></svg>`;
}

function badges(a) {
  const t = { TAK: ["good", "✓ transfer"], NIE: ["bad", "✕ brak transferu"], "?": ["warn", "? transfer"] }[a.transfer] || ["", a.transfer];
  let out = `<span class="badge ${t[0]}">${esc(t[1])}</span>`;
  out += a.value === null ? `<span class="badge warn">brak wyceny</span>` : `<span class="badge">dane: ${esc(a.confidence)}</span>`;
  if (underMax(a)) out += `<span class="badge good">poniżej maks.</span>`;
  else if (a.max_bid !== null) out += `<span class="badge bad">powyżej maks.</span>`;
  return out;
}

const gapText = a => a.gap_tc === null ? "?" : `<span class="${a.gap_tc >= 0 ? "good" : "bad"}">${signed(a.gap_tc)} (${a.gap_pct > 0 ? "+" : ""}${Math.round(a.gap_pct)}%)</span>`;

function starButton(id) {
  const on = watched().has(id);
  return `<button class="star ${on ? "on" : ""}" data-watch="${Number(id)}" aria-pressed="${on}" aria-label="Obserwuj">${on ? "★" : "☆"}</button>`;
}

function compareButton(id) {
  const on = ui.compare.includes(id);
  return `<button class="${on ? "on" : ""}" data-compare="${Number(id)}" aria-pressed="${on}">${on ? "✓ w porównaniu" : "+ porównaj"}</button>`;
}

function card(a) {
  return `<article class="card">
    <div class="row between"><div class="row">${ring(a.score)}<div>
      <a class="name" href="#a/${Number(a.id)}">${esc(a.name)}</a>
      <div class="small dim">${Number(a.level)} lvl · sword ${esc(a.sword ?? "?")} · ${esc(a.world)}</div>
      <div>${badges(a)}</div></div></div>${starButton(a.id)}</div>
    <div class="skills"><span>Charm <b>${tc(a.charm)}</b></span><span>Boss <b>${tc(a.boss)}</b></span><span>Z transferem <b>${tc(total(a))} TC</b></span></div>
    <div class="nums">
      <div><small>${a.bid_type === "Current Bid" ? "Aktualny bid" : "Minimalna oferta"}</small><b>${tc(a.bid)} TC</b></div>
      <div><small>Wartość szacowana</small><b>${a.value === null ? "–" : tc(a.value) + " TC"}</b></div>
      <div><small>Maks. zakup</small><b>${a.max_bid === null ? "–" : tc(a.max_bid) + " TC"}</b></div>
      <div><small>Różnica po kosztach</small><b>${a.gap_tc === null ? "–" : gapText(a)}</b></div>
    </div>
    <div class="row between wrap"><span class="small dim">⏱ ${left(a.end_utc)} · ${when(a.end_utc)}</span>
      <span class="row">${compareButton(a.id)}<a class="btn" href="#a/${Number(a.id)}">Szczegóły</a></span></div>
  </article>`;
}

const empty = text => `<div class="card empty">${text}</div>`;

function filterForm() {
  const f = ui.filters, field = (key, label, value) => `<label>${label}<input type="number" inputmode="numeric" min="0" data-filter="${key}" value="${esc(value ?? "")}" placeholder="dowolnie"></label>`;
  return `<div class="form">${field("budget", "Budżet TC (z transferem)", budget())}${field("levelMin", "Level od", f.levelMin)}
    ${field("levelMax", "Level do", f.levelMax)}${field("sword", "Sword min.", f.sword)}${field("charm", "Charm min.", f.charm)}
    ${field("boss", "Boss points min.", f.boss)}
    <label class="check"><input type="checkbox" data-filter="transfer" ${f.transfer ? "checked" : ""}>Tylko potwierdzony transfer</label>
    <label class="check"><input type="checkbox" data-filter="below" ${f.below ? "checked" : ""}>Tylko poniżej maks.</label></div>
    <button data-reset>Wyczyść filtry</button>`;
}

/* ---------- widoki ---------- */
function ranking() {
  const all = live(), shown = all.filter(matches).sort(SORTS[ui.sort][1]);
  shown.sort((a, b) => (a.transfer === "NIE") - (b.transfer === "NIE"));
  const soon = all.filter(a => new Date(a.end_utc) - Date.now() < 864e5).length;
  const options = Object.entries(SORTS).map(([k, [label]]) => `<option value="${k}" ${k === ui.sort ? "selected" : ""}>Sortuj: ${label}</option>`).join("");
  return `<div class="kpis">
    <div class="kpi"><b>${all.length}</b><small>trwające aukcje</small></div>
    <div class="kpi"><b>${shown.length}</b><small>pasuje do filtrów</small></div>
    <div class="kpi"><b>${all.filter(underMax).length}</b><small>poniżej maks. oferty</small></div>
    <div class="kpi"><b>${soon}</b><small>kończy się w 24 h</small></div></div>
    <div class="source"><span>EK ${Number(DATA.criteria.level_from)}–${Number(DATA.criteria.level_to)} · sword ${Number(DATA.criteria.min_sword)}+ · ${esc(DATA.criteria.target_world)}</span>
      <a href="https://exivatrade.com/" target="_blank" rel="noopener">Exiva Trade</a></div>
    <details class="card" ${load_("open", false) ? "open" : ""} id="filters"><summary>Filtry i budżet</summary>${filterForm()}</details>
    <div class="row between wrap" style="margin-bottom:12px"><h2>Ranking aukcji</h2><select data-sort style="width:auto">${options}</select></div>
    ${shown.length ? `<div class="grid">${shown.map(card).join("")}</div>`
      : empty(all.length ? "Żadna aukcja nie pasuje do filtrów." : "Skaner nie ma teraz żadnej trwającej aukcji pasującej do kryteriów.")}`;
}

function ruler(a) {
  if (a.value === null) return "";
  const points = [a.value_low, a.value_high, a.bid, a.max_bid].filter(v => v !== null);
  const max = Math.max(...points) * 1.08 || 1, at = v => `${Math.max(0, Math.min(100, 100 * v / max))}%`;
  const mark = (v, color, width = 3) => v === null ? "" : `<div class="bar" style="left:calc(${at(v)} - ${width / 2}px);width:${width}px;background:${color};top:-4px;bottom:-4px"></div>`;
  return `<div class="wf" style="grid-template-columns:1fr"><div class="track" style="margin:8px 0">
    <div class="bar" style="left:${at(a.value_low)};width:calc(${at(a.value_high)} - ${at(a.value_low)});background:rgba(51,140,237,.35)"></div>
    ${mark(a.value, "var(--blue)")}${mark(a.max_bid, "var(--accent)")}${mark(a.bid, "#fff", 4)}</div></div>
    <div class="legend"><span><i style="background:#fff"></i>bid</span><span><i style="background:var(--accent)"></i>maks. zakup</span>
    <span><i style="background:var(--blue)"></i>wartość i przedział</span><span>skala od 0 do ${tc(max)} TC</span></div>`;
}

function structure(a) {
  if (!a.structure) return `<p class="dim">Brak wyceny, więc nie ma czego rozkładać.</p>`;
  const s = a.structure;
  let run = s.baseline;
  const rows = s.steps.map(step => { const from = run; run += step.delta; return { ...step, from, to: run }; });
  const max = Math.max(s.baseline, s.final, ...rows.map(r => r.to)) || 1;
  const line = (label, from, to, color, text) => `<div class="wf"><span>${esc(label)}</span>
    <div class="track"><div class="bar" style="left:${100 * Math.min(from, to) / max}%;width:${100 * Math.abs(to - from) / max}%;background:${color}"></div></div>
    <span class="v">${text}</span></div>`;
  return line("Typowa podobna", 0, s.baseline, "var(--dim)", tc(s.baseline))
    + rows.map(r => line(r.label, r.from, r.to, r.delta >= 0 ? "var(--blue)" : "var(--bad)", signed(r.delta))).join("")
    + line("Szacunek modelu", 0, s.final, "var(--accent)", tc(s.final))
    + `<p class="small dim" style="margin-top:8px">Niebieski podnosi, czerwony obniża. Cechy podmieniane są po kolei, więc podział jest przybliżony.</p>`;
}

function money(a) {
  const line = (k, v) => `<div class="line"><span class="dim">${k}</span><b>${v}</b></div>`;
  let out = line(a.bid_type === "Current Bid" ? "Aktualny bid" : "Minimalna oferta", `${tc(a.bid)} TC`)
    + line("Koszty dodatkowe", esc(a.cost_note));
  if (a.value === null) return out + `<p class="warn" style="margin-top:10px">Brak wyceny: ${esc(a.reason)}</p>`;
  const margin = DATA.safety_margin[a.confidence] ?? 0;
  return out + line("Wartość rynkowa", `${tc(a.value)} TC`) + line("Przedział", `${tc(a.value_low)} – ${tc(a.value_high)} TC`)
    + line("Różnica po kosztach", gapText(a)) + line("Zapas bezpieczeństwa", `${Math.round(margin * 100)}%`)
    + line("Maks. zakup = dół przedziału − zapas − transfer", a.max_bid === null ? "nie kupować" : `${tc(a.max_bid)} TC`)
    + line("Odsprzedaż zwraca się poniżej", `${tc(a.resale_breakeven)} TC`)
    + `<p class="small dim" style="margin-top:8px">${esc(a.reason)}</p>`;
}

function salesTable(sales) {
  if (!sales?.length) return `<p class="dim">Brak.</p>`;
  return `<div class="scroll"><table><tr><th>Postać</th><th>Cena TC</th><th>Lvl</th><th>Sword</th><th>Charm</th><th>Data</th></tr>
    ${sales.map(s => `<tr><td class="who">${esc(s.name)}</td><td><b>${tc(s.price)}</b></td><td>${Number(s.level)}</td><td>${esc(s.sword)}</td><td>${tc(s.charm)}</td><td>${day(s.end)}</td></tr>`).join("")}</table></div>`;
}

function detail(id) {
  const a = live().find(x => x.id === id);
  if (!a) return empty(`Tej aukcji nie ma wśród trwających. <a href="#ranking">Wróć do rankingu</a>`);
  const stat = (k, v) => `<div><small>${k}</small><b>${v}</b></div>`;
  const weights = DATA.score_weights, sum = Object.values(weights).filter(v => typeof v === "number").reduce((x, y) => x + y, 0);
  const score = Object.entries(PARTS).map(([key, label]) => {
    const got = a.parts[key], max = 100 * weights[key] / sum;
    return `<div class="wf"><span>${label}</span><div class="track"><div class="bar" style="left:0;width:${got === undefined ? 0 : 100 * got / max}%;background:var(--blue)"></div></div>
      <span class="v">${got === undefined ? "brak" : `${got} / ${Math.round(max)}`}</span></div>`;
  }).join("");
  const list = (title, items) => items?.length ? `<p style="margin-top:8px"><span class="dim">${title}:</span> ${items.map(esc).join(", ")}</p>` : "";
  return `<p style="margin-bottom:10px"><a href="#ranking">Ranking</a></p>
    <div class="card"><div class="row between"><div class="row">${ring(a.score)}<div><h2 style="margin:0">${esc(a.name)}</h2>
      <div class="dim small">${esc(a.vocation)} · ${Number(a.level)} lvl · ${esc(a.world)} · koniec za ${left(a.end_utc)} (${when(a.end_utc)})</div>
      <div>${badges(a)}</div></div></div>${starButton(a.id)}</div>
      ${a.notes ? `<p class="small warn" style="margin-top:8px">${esc(a.notes)}</p>` : ""}
      <div class="row wrap" style="margin-top:10px"><a class="btn primary" href="${auctionUrl(a.id)}" target="_blank" rel="noopener">Otwórz na tibia.com</a>${compareButton(a.id)}</div></div>
    <div class="two"><div class="card"><h3>Cena i maksymalna oferta</h3>${ruler(a)}${money(a)}</div>
      <div class="card"><h3>Struktura wyceny (TC)</h3>${structure(a)}</div></div>
    <div class="two"><div class="card"><h3>Ocena ${a.score} / 100</h3>${score}
      <p class="small dim">Transfer: ${esc(a.transfer_info)}</p>
      <p class="small dim">Odczyt ceny w Exiva Trade · ${when(a.source_at)}</p>
      <p class="small dim">Brak danych o gemach, mastery i questach. Wycena jest orientacyjna.</p></div>
      <div class="card"><h3>Postać</h3><div class="nums" style="grid-template-columns:repeat(2,1fr)">
      ${stat("Sword", esc(a.sword ?? "?"))}${stat("Magic / shielding", `${esc(a.magic ?? "?")} / ${esc(a.shielding ?? "?")}`)}
      ${stat("Charm points", tc(a.charm))}${stat("Boss points", tc(a.boss))}
      ${stat("Gemy (greater)", `${esc(a.gems ?? "?")} (${esc(a.greater_gems ?? "?")})`)}${stat("Mastery / proficiencies", `${esc(a.mastery ?? "?")} / ${esc(a.proficiencies ?? "?")}`)}
      ${stat("Ukończone quest lines", esc(a.quests ?? "?"))}${stat("Outfity / mounty", `${esc(a.outfits ?? "?")} / ${esc(a.mounts ?? "?")}`)}</div>
      ${list("Potencjał, nieukończone ważne questy", a.missing_quests)}${list("Brak informacji o questach", a.unknown_quests)}
      ${a.braki ? `<p class="small warn">Nie odczytano: ${esc(a.braki)}</p>` : ""}</div></div>
    <div class="card"><h3>Historia bidów</h3><div class="chart" data-chart="bids" data-id="${Number(a.id)}"></div>${historyTable(a.bid_history)}</div>
    <div class="card"><h3>Najbliższe transakcje (sprzedane)</h3>${salesTable(a.comps)}</div>
    <div class="card"><h3>Oferty niesprzedane (nie wchodzą do wyceny)</h3>${a.asking
      ? `<p>${tc(a.asking.n)} podobnych postaci nie znalazło kupca. Mediana żądanej ceny: <b>${tc(a.asking.median)} TC</b>.</p>` : `<p class="dim">Brak podobnych.</p>`}</div>
    ${a.previous_sales.length ? `<div class="card"><h3>Wcześniejsze sprzedaże tej nazwy</h3>${salesTable(a.previous_sales)}</div>` : ""}`;
}

function historyTable(history) {
  if (!history?.length) return `<p class="dim">Brak odczytów.</p>`;
  return `<div class="scroll"><table><tr><th>Odczyt skanera</th><th>Rodzaj</th><th>TC</th></tr>
    ${[...history].reverse().slice(0, 20).map(h => `<tr><td>${when(h.t)}</td><td>${h.type === "Current Bid" ? "bid" : h.type === "Winning Bid" ? "cena końcowa" : "minimum"}</td><td><b>${tc(h.bid)}</b></td></tr>`).join("")}</table></div>`;
}

const COMPARE = [
  ["Ocena", a => a.score, "max"], ["Bid / minimum", a => a.bid, "min"], ["Wartość", a => a.value, "max"],
  ["Maks. zakup", a => a.max_bid, "max"], ["Różnica %", a => a.gap_pct, "max", v => `${Math.round(v)}%`],
  ["Koszty", a => a.extra_cost, "min"], ["Level", a => a.level, "max"], ["Sword", a => a.sword, "max"],
  ["Magic", a => a.magic, "max"], ["Charm", a => a.charm, "max"], ["Boss points", a => a.boss, "max"],
  ["Greater gems", a => a.greater_gems, "max"], ["Gemy", a => a.gems, "max"], ["Mastery", a => a.mastery, "max"],
  ["Quest lines", a => a.quests, null], ["Outfity", a => a.outfits, "max"], ["Mounty", a => a.mounts, "max"],
  ["Transfer", a => a.transfer, null, v => esc(v)], ["Dane", a => a.confidence, null, v => esc(v)],
  ["Koniec za", a => left(a.end_utc), null, v => v],
];

function compare() {
  const chosen = ui.compare.map(find).filter(Boolean);
  const rest = live().filter(a => !ui.compare.includes(a.id)).sort(SORTS.score[1]);
  const picker = chosen.length < 3 && rest.length ? `<select data-add style="margin-bottom:12px"><option value="">+ dodaj postać do porównania (maks. 3)</option>
    ${rest.map(a => `<option value="${Number(a.id)}">${esc(a.name)} · ${Number(a.level)} · sword ${esc(a.sword)} · ${tc(a.bid)} TC</option>`).join("")}</select>` : "";
  if (!chosen.length) return `<h2>Porównywarka</h2>${picker}${empty("Wybierz postacie z listy albo przyciskiem „+ porównaj” w rankingu.")}`;
  const rows = COMPARE.map(([label, get, better, format = tc]) => {
    const values = chosen.map(get), known = values.filter(v => typeof v === "number");
    const best = better && known.length > 1 && new Set(known).size > 1 ? Math[better](...known) : null;
    return `<tr><td>${label}</td>${values.map(v => `<td class="${v === best && best !== null ? "best" : ""}">${v === null || v === undefined ? "–" : format(v)}</td>`).join("")}</tr>`;
  }).join("");
  return `<h2>Porównywarka</h2>${picker}<div class="card scroll"><table class="compare"><tr><th></th>
    ${chosen.map(a => `<th><a href="#a/${Number(a.id)}">${esc(a.name)}</a><br><button data-compare="${Number(a.id)}" aria-label="Usuń z porównania">✕</button></th>`).join("")}</tr>${rows}</table>
    <p class="small dim" style="margin-top:8px">Złotym kolorem zaznaczona jest lepsza wartość.</p></div>`;
}

function closedTable(items) {
  return `<div class="scroll"><table><tr><th>Postać</th><th>TC</th><th>Wynik</th><th>Lvl</th><th>Sword</th><th>Koniec</th></tr>
    ${items.map(c => `<tr><td class="who"><a href="${auctionUrl(c.id)}" target="_blank" rel="noopener">${esc(c.name)}</a></td><td><b>${tc(c.bid)}</b>${c.sold ? "" : " (żądane)"}</td>
    <td>${c.sold ? '<span class="good">sprzedana</span>' : c.status === "cancelled" ? "anulowana" : "niesprzedana"}</td><td>${Number(c.level)}</td><td>${esc(c.sword ?? "?")}</td><td>${day(c.end)}</td></tr>`).join("")}</table></div>`;
}

function watchList() {
  const ids = [...watched()];
  const running = ids.map(find).filter(a => a && new Date(a.end_utc) > new Date());
  const done = (DATA.closed || []).filter(c => ids.includes(c.id));
  const gone = ids.filter(id => !running.some(a => a.id === id) && !done.some(c => c.id === id));
  return `<h2>Obserwowane aukcje</h2>
    ${running.length ? `<div class="grid">${running.map(card).join("")}</div>` : empty(ids.length ? "Żadna z obserwowanych nie trwa." : "Kliknij ☆ przy aukcji, aby ją obserwować.")}
    ${done.length ? `<div class="card" style="margin-top:12px"><h3>Zakończone</h3>${closedTable(done)}</div>` : ""}
    ${gone.length ? `<div class="card" style="margin-top:12px"><p class="dim">Bez danych w skanerze (czeka na wynik albo wypadła z kryteriów):</p>
      ${gone.map(id => `<div class="line"><a href="${auctionUrl(id)}" target="_blank" rel="noopener">aukcja ${Number(id)}</a><button data-watch="${Number(id)}">Usuń</button></div>`).join("")}</div>` : ""}
    <p class="small dim" style="margin-top:12px">Gwiazdki zapisują się na tym urządzeniu. Discord wysyła alerty według ustawień skanera.</p>`;
}

function marketView() {
  const m = DATA.market;
  if (!m || !m.bands.length) return empty("Brak danych rynkowych. Skaner nie zdołał pobrać archiwum sprzedaży.");
  const band = m.bands.find(b => b.label === ui.band) || m.bands.find(b => b.label.startsWith("800")) || m.bands[0];
  ui.band = band.label;
  const key = ui.strong ? "sword123" : "all";
  const mine = DATA.closed || [];
  return `<h2>Ceny historyczne</h2>
    <p class="small dim" style="margin-bottom:10px">Knighty, ${tc(m.transactions)} transakcji od level 300. Archiwum do ${day(m.archive_until)}. Bieżący miesiąc może być niepełny.</p>
    <div class="chips">${m.bands.map(b => `<button class="${b.label === band.label ? "on" : ""}" data-band="${esc(b.label)}">lvl ${esc(b.label)}</button>`).join("")}
      <button class="${ui.strong ? "on" : ""}" data-strong>sword 123+</button></div>
    <div class="card"><h3>Mediana miesięczna, TC</h3>
      <div class="legend"><span><i style="background:var(--blue)"></i>transakcje (pas: środkowe 50%)</span><span><i style="background:var(--orange)"></i>oferty niesprzedane</span></div>
      <div class="chart" data-chart="market"></div>
      <div class="scroll"><table><tr><th>Miesiąc</th><th>Sprz.</th><th>Mediana</th><th>Niesp.</th><th>Żądane</th></tr>
      ${[...band.series[key]].reverse().map(r => { const u = band.asking[key].find(x => x.month === r.month);
        return `<tr><td>${month(r.month)}</td><td>${tc(r.n)}</td><td><b>${tc(r.median)}</b></td><td>${u ? tc(u.n) : "–"}</td><td>${u ? tc(u.median) : "–"}</td></tr>`; }).join("")}</table></div></div>
    <div class="card"><h3>Sword a cena, ostatnie 90 dni (transakcje)</h3>${bySword(band.by_sword)}</div>
    <div class="card"><h3>Ostatnie sprzedaże, sword 123+</h3>${salesTable(band.recent)}</div>
    ${band.exiva ? `<div class="card"><h3>Punkt odniesienia: Exiva Trade</h3><p>Mediana wszystkich EK ${esc(band.label)} bez względu na skille: <b>${tc(band.exiva.median)} TC</b> (${tc(band.exiva.n)} sprzedaży, ${esc(band.exiva.as_of)}).
      <a href="https://exivatrade.com/" target="_blank" rel="noopener">exivatrade.com</a>, CC BY 4.0.</p></div>` : ""}
    <div class="card"><h3>Zakończone aukcje widziane przez Twój skaner</h3>${mine.length ? closedTable(mine.slice(0, 50)) : `<p class="dim">Jeszcze żadna się nie zakończyła od uruchomienia skanera.</p>`}</div>`;
}

function bySword(rows) {
  if (!rows.length) return `<p class="dim">Za mało sprzedaży.</p>`;
  const max = Math.max(...rows.map(r => r.median));
  return rows.map(r => `<div class="wf"><span>sword ${esc(r.label)} <span class="dim">(${tc(r.n)})</span></span>
    <div class="track"><div class="bar" style="left:0;width:${100 * r.median / max}%;background:var(--blue)"></div></div><span class="v">${tc(r.median)}</span></div>`).join("");
}

// niezapisane poprawki w formularzu; znikają, gdy kryteria w repozytorium się zmienią
function draft() {
  const d = load_("scanner", null), base = JSON.stringify(DATA.criteria);
  return d?.base === base ? d : { base, values: {} };
}

function scannerSettings() {
  const c = { ...DATA.criteria, ...draft().values };
  const int = (v, fallback) => num(v) === null ? fallback : Math.round(+v);
  return {
    _opis: "Kryteria wyszukiwania i budżet. Najwygodniej zmieniać z dashboardu (zakładka Ustawienia).",
    target_world: String(c.target_world || "Celesta").trim(),
    level_from: int(c.level_from, 700), level_to: int(c.level_to, 1000), min_sword: int(c.min_sword, 0),
    budget_tc: null, watch_ids: [],
  };
}

function settingsProblem(s) {
  if (s.level_from < 8 || s.level_to < s.level_from) return "Sprawdź zakres leveli.";
  if (s.min_sword < 0 || s.min_sword > 150) return "Sword powinien być między 0 a 150.";
  if (s.budget_tc !== null && s.budget_tc <= 0) return "Budżet musi być dodatni albo pusty.";
  if (!/^[A-Za-z]+$/.test(s.target_world)) return "Nazwa świata to same litery.";
  return "";
}

function settings() {
  const s = scannerSettings(), repo = repository(), problem = settingsProblem(s);
  const json = JSON.stringify(s, null, 2);
  const input = (key, label, type = "number") => `<label>${label}<input type="${type}" data-scanner="${key}" value="${esc(s[key] ?? "")}" ${key === "budget_tc" ? 'placeholder="bez limitu"' : ""}></label>`;
  const edit = file => repo && /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}/edit/main/${file}` : null;
  return `<h2>Ustawienia</h2>
    <div class="card"><h3>Filtry widoku i budżet (tylko to urządzenie, działa od razu)</h3>${filterForm()}</div>
    <div class="card"><h3>Kryteria skanera i alertów</h3>
      <p class="small dim" style="margin-bottom:10px">Ta strona nie może sama zapisać zmian w repozytorium i nie prosi o hasło ani token. Skopiuj ustawienia i wklej je na GitHubie. Zadziałają przy następnym przebiegu.</p>
      <div class="form">${input("target_world", "Świat docelowy", "text")}${input("level_from", "Szukaj od level")}${input("level_to", "do level")}${input("min_sword", "Sword min. (0 = dowolny)")}</div>
      <p class="small" style="margin-bottom:8px">Budżet i obserwowane zostają na tym urządzeniu. Plik na GitHubie zawiera wyłącznie publiczne kryteria.</p>
      ${problem ? `<p class="bad">${problem}</p>` : `<ol style="margin:0 0 10px 18px" class="small"><li>Skopiuj.</li><li>Otwórz plik na GitHubie, zaznacz całą treść i wklej.</li><li>Kliknij „Commit changes”.</li></ol>
      <div class="row wrap"><button class="primary" data-copy>1. Kopiuj ustawienia</button>
      ${edit("settings.json") ? `<a class="btn" href="${esc(edit("settings.json"))}" target="_blank" rel="noopener">2. Otwórz settings.json</a>` : ""}</div>
      <details style="margin-top:10px"><summary class="small">Pokaż treść</summary><textarea rows="11" readonly>${esc(json)}</textarea></details>`}</div>
    <div class="card"><h3>Koszty i wagi oceny</h3>
      <div class="line"><span class="dim">Transfer / express</span><b>${tc(DATA.costs.transfer)} / ${tc(DATA.costs.express_transfer)} TC</b></div>
      ${Object.entries(PARTS).map(([k, label]) => `<div class="line"><span class="dim">${label}</span><b>${esc(DATA.score_weights[k])}</b></div>`).join("")}
      ${edit("weights.json") ? `<p style="margin-top:10px"><a href="${esc(edit("weights.json"))}" target="_blank" rel="noopener">Zmień wagi w weights.json</a></p>` : ""}</div>`;
}

/* ---------- wykresy ---------- */
function niceMax(v) {
  const step = 10 ** Math.floor(Math.log10(v || 1));
  return Math.ceil(v / step * 1.05) * step;
}
const short = v => v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(Math.round(v));

function frame(el, top) {
  const w = Math.max(260, el.clientWidth), h = 220, pad = { l: 40, r: 10, t: 10, b: 24 };
  const y = v => pad.t + (h - pad.t - pad.b) * (1 - v / top);
  const grid = [0, .25, .5, .75, 1].map(f => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(top * f)}" y2="${y(top * f)}" stroke="var(--line)"/>
    <text x="${pad.l - 6}" y="${y(top * f) + 4}" text-anchor="end">${short(top * f)}</text>`).join("");
  return { w, h, pad, y, grid };
}

function hover(el, xs, text) {
  const tip = $("#tip"), svg = $("svg", el);
  const show = e => {
    const px = e.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    xs.forEach((x, i) => { if (Math.abs(x - px) < Math.abs(xs[best] - px)) best = i; });
    tip.textContent = text(best);
    tip.style.display = "block";
    tip.style.left = `${Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 14)}px`;
  };
  svg.addEventListener("pointermove", show);
  svg.addEventListener("pointerdown", show);
  svg.addEventListener("pointerleave", () => { tip.style.display = "none"; });
}

function marketChart(el) {
  const band = DATA.market.bands.find(b => b.label === ui.band), key = ui.strong ? "sword123" : "all";
  const sold = band.series[key], asking = band.asking[key];
  const months = [...new Set([...sold, ...asking].map(r => r.month))].sort();
  if (!months.length) { el.innerHTML = `<p class="dim">Za mało sprzedaży w tym przedziale.</p>`; return; }
  const f = frame(el, niceMax(Math.max(...sold.map(r => r.q3), ...asking.map(r => r.median))));
  const x = i => f.pad.l + 14 + (months.length === 1 ? 0 : i * (f.w - f.pad.l - f.pad.r - 28) / (months.length - 1));
  const pos = r => x(months.indexOf(r.month));
  const path = (rows, get) => rows.map((r, i) => `${i ? "L" : "M"}${pos(r)},${f.y(get(r))}`).join("");
  const area = sold.length > 1 ? path(sold, r => r.q3) + [...sold].reverse().map(r => `L${pos(r)},${f.y(r.q1)}`).join("") + "Z" : "";
  const dots = (rows, color) => rows.map(r => `<circle cx="${pos(r)}" cy="${f.y(r.median)}" r="4" fill="${color}" stroke="var(--card)" stroke-width="2"/>`).join("");
  const every = Math.ceil(months.length / Math.max(1, Math.floor((f.w - 60) / 52)));
  el.innerHTML = `<svg viewBox="0 0 ${f.w} ${f.h}" height="${f.h}" role="img" aria-label="Mediana cen miesięcznie">${f.grid}
    <path d="${area}" fill="var(--blue)" opacity=".18"/>
    <path d="${path(sold, r => r.median)}" fill="none" stroke="var(--blue)" stroke-width="2"/>${dots(sold, "var(--blue)")}
    <path d="${path(asking, r => r.median)}" fill="none" stroke="var(--orange)" stroke-width="2" stroke-dasharray="6 4"/>${dots(asking, "var(--orange)")}
    ${months.map((m, i) => i % every ? "" : `<text x="${x(i)}" y="${f.h - 6}" text-anchor="middle">${month(m)}</text>`).join("")}</svg>`;
  hover(el, months.map((_, i) => x(i)), i => {
    const s = sold.find(r => r.month === months[i]), a = asking.find(r => r.month === months[i]);
    return `${month(months[i])}\n${s ? `sprzedane: ${tc(s.median)} TC (${s.n})` : "sprzedane: za mało"}\n${a ? `niesprzedane: ${tc(a.median)} TC (${a.n})` : ""}`;
  });
}

function bidChart(el) {
  const a = find(+el.dataset.id), rows = a.bid_history.filter(h => h.bid !== null);
  if (rows.length < 2) { el.innerHTML = `<p class="dim small">Wykres pojawi się po pierwszej zmianie, którą zobaczy skaner.</p>`; return; }
  const t = rows.map(r => +new Date(r.t)), t0 = t[0], t1 = Math.max(Date.parse(DATA.generated_at), t[t.length - 1]) || t0 + 1;
  const f = frame(el, niceMax(Math.max(...rows.map(r => r.bid), a.max_bid || 0)));
  const x = v => f.pad.l + 6 + (v - t0) / Math.max(1, t1 - t0) * (f.w - f.pad.l - f.pad.r - 12);
  let d = `M${x(t[0])},${f.y(rows[0].bid)}`;
  for (let i = 1; i < rows.length; i++) d += `H${x(t[i])}V${f.y(rows[i].bid)}`;
  d += `H${x(t1)}`;
  const limit = a.max_bid === null ? "" : `<line x1="${f.pad.l}" x2="${f.w - f.pad.r}" y1="${f.y(a.max_bid)}" y2="${f.y(a.max_bid)}" stroke="var(--accent)" stroke-dasharray="5 4"/>
    <text x="${f.w - f.pad.r}" y="${f.y(a.max_bid) - 5}" text-anchor="end">maks. zakup</text>`;
  el.innerHTML = `<svg viewBox="0 0 ${f.w} ${f.h}" height="${f.h}" role="img" aria-label="Historia bidów">${f.grid}${limit}
    <path d="${d}" fill="none" stroke="var(--blue)" stroke-width="2"/>
    ${rows.map((r, i) => `<circle cx="${x(t[i])}" cy="${f.y(r.bid)}" r="4" fill="var(--blue)" stroke="var(--card)" stroke-width="2"/>`).join("")}
    <text x="${f.pad.l}" y="${f.h - 6}">${when(rows[0].t)}</text><text x="${f.w - f.pad.r}" y="${f.h - 6}" text-anchor="end">${when(t1)}</text></svg>`;
  hover(el, t.map(x), i => `${when(rows[i].t)}\n${tc(rows[i].bid)} TC`);
}

/* ---------- ramka ---------- */
function header() {
  const banner = [];
  if (!DATA) { $("#freshness").textContent = "Brak danych"; $("#banner").innerHTML = ""; return; }
  const last = DATA.status.last_ok;
  const age = last ? Math.round((Date.now() - new Date(last)) / 60000) : null;
  $("#freshness").textContent = last ? `Ostatni skan ${when(last)} (${age < 60 ? `${age} min` : `${Math.round(age / 60)} h`} temu)` : "Skaner nie wykonał jeszcze udanego skanu";
  if (!DATA.status.fresh) banner.push("Ostatni skan się nie udał. Widzisz starsze dane.");
  else if (age > 240) banner.push("Dane mają ponad 4 godziny. Sprawdź zakładkę Actions na GitHubie.");
  if (!DATA.status.valuation) banner.push("Wycena jest niedostępna, więc aukcje nie mają cen szacowanych.");
  if (loadError) banner.push("Brak nowego odczytu z GitHuba. Wyświetlam ostatni zapisany skan.");
  $("#banner").innerHTML = banner.map(t => `<div class="note">${esc(t)}</div>`).join("");
}

function render() {
  const route = location.hash.slice(1) || "ranking";
  header();
  $("#tip").style.display = "none";
  document.querySelectorAll("#nav a").forEach(a => a.classList.toggle("on", a.hash === `#${route}`));
  if (!DATA) {
    view.innerHTML = empty(loadError === "brak" || !loadError
      ? "<h2>Skaner nie zapisał jeszcze danych</h2><p>Uruchom w GitHub Actions workflow „Bazaar Hunter Live” w trybie <b>run</b>, poczekaj kilka minut i odśwież stronę. Nic tu nie jest udawane: bez danych strona zostaje pusta.</p>"
      : `<h2>Nie udało się wczytać danych</h2><p>${esc(loadError)}</p>`);
    return;
  }
  const views = { ranking, compare, watch: watchList, market: marketView, settings };
  view.innerHTML = route.startsWith("a/") ? detail(+route.slice(2)) : (views[route] || ranking)();
  view.querySelectorAll("[data-chart]").forEach(el => (el.dataset.chart === "market" ? marketChart : bidChart)(el));
  $("#filters")?.addEventListener("toggle", e => save_("open", e.target.open));
}

function toggle(list, id) {
  return list.includes(id) ? list.filter(x => x !== id) : [...list, id];
}

view.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.watch) {
    const id = +d.watch, on = watched().has(id);
    ui.watch.add = ui.watch.add.filter(x => x !== id);
    ui.watch.remove = ui.watch.remove.filter(x => x !== id);
    (on ? ui.watch.remove : ui.watch.add).push(id);
    save_("watch", ui.watch);
  } else if (d.compare) {
    const id = +d.compare;
    ui.compare = toggle(ui.compare.filter(find), id).slice(-3);
    save_("compare", ui.compare);
  } else if (d.band) ui.band = d.band;
  else if ("strong" in d) ui.strong = !ui.strong;
  else if ("reset" in d) { ui.filters = {}; save_("filters", ui.filters); }
  else if ("copy" in d) {
    const text = JSON.stringify(scannerSettings(), null, 2) + "\n";
    navigator.clipboard.writeText(text).then(() => { b.textContent = "✓ Skopiowano"; },
      () => { b.textContent = "Nie udało się, skopiuj z pola niżej"; });
    return;
  } else return;
  render();
});

view.addEventListener("change", e => {
  const el = e.target, d = el.dataset;
  if (d.filter) {
    ui.filters[d.filter] = el.type === "checkbox" ? el.checked : el.value;
    save_("filters", ui.filters);
  } else if ("sort" in d) { ui.sort = el.value; save_("sort", ui.sort); }
  else if ("add" in d && el.value) { ui.compare = [...ui.compare.filter(find), +el.value].slice(-3); save_("compare", ui.compare); }
  else if (d.scanner) { const s = draft(); s.values[d.scanner] = el.value; save_("scanner", s); }
  else return;
  render();
});

addEventListener("hashchange", () => { render(); scrollTo(0, 0); });
let width = innerWidth;
addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; render(); } });
addEventListener("scroll", () => { $("#tip").style.display = "none"; }, { passive: true });

async function refresh() {
  const before = DATA?.generated_at;
  await loadData();
  const typing = ["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName);
  const rankingOpen = ["", "#ranking"].includes(location.hash) && !document.querySelector("#filters[open]");
  if (!typing && (DATA?.generated_at !== before || !before || rankingOpen || location.hash === "#watch" ||
      (location.hash.startsWith("#a/") && !live().some(a => location.hash === `#a/${a.id}`)))) render();
  else header();
}
addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(refresh, 5 * 60000);
$("#reload").addEventListener("click", async e => {
  const b = e.currentTarget;
  b.disabled = true;
  b.textContent = "Wczytuję…";
  try { await refresh(); } finally { b.disabled = false; b.textContent = "Odśwież"; }
});
loadData().then(render);

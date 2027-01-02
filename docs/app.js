"use strict";
/* Dashboard Bazaar Hunter. Skan i prywatne ustawienia wyświetlania. */

const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = v => v === null || v === undefined || v === "" || !isFinite(v) ? null : Number(v);
const tc = v => num(v) === null ? "?" : Math.round(v).toLocaleString("pl-PL", { useGrouping: "always" });
const signed = v => num(v) === null ? "?" : (v > 0 ? "+" : v < 0 ? "−" : "") + tc(Math.abs(v));
const when = s => s ? new Date(s).toLocaleString("pl-PL", { timeZone:"Europe/Warsaw", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "?";
const day = s => s ? new Date(s).toLocaleDateString("pl-PL",{timeZone:"Europe/Warsaw"}) : "?";
const MONTHS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
const month = m => `${MONTHS[+m.slice(5) - 1]} ${m.slice(2, 4)}`;
const PARTS = { price_gap: "Okazja cenowa", sword: "Sword", charm: "Charm", boss: "Boss points", free_quests: "Soul War i Primal", level: "Level", transfer: "Celesta / transfer", quests: "Liczba questów", gems: "Gemy", collections: "Outfity, mounty, store", mastery: "Mastery", potential: "Potencjał" };
const auctionUrl = id => `https://www.tibia.com/charactertrade/?subtopic=currentcharactertrades&page=details&auctionid=${Number(id)}`;

function load_(key, fallback) {
  try { return JSON.parse(localStorage.getItem("bh." + key)) ?? fallback; } catch { return fallback; }
}
function save_(key, value) {
  try { localStorage.setItem("bh." + key, JSON.stringify(value)); } catch { /* tryb prywatny */ }
}

let DATA = null;
// A confirmed restriction may outlast one failed public fetch. Never cache portal prices this way.
const verifiedPro = new Map();
let loadError = "";
const ui = {
  weapon:load_("weapon","axe")==="sword"?"sword":"axe",
  wait: load_("wait", false), compact: load_("compact",false), returnTo:"ranking",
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

function validScan(data) {
  if (data?.schema!==1 || !Number.isFinite(Date.parse(data.status?.last_ok)) ||
      !Number.isFinite(Date.parse(data.generated_at)) || !data.criteria || !data.costs ||
      !data.score_weights || !data.safety_margin || !Array.isArray(data.auctions)) return false;
  if (data.axe_auctions!==undefined && !Array.isArray(data.axe_auctions)) return false;
  const ids=new Set();
  for(const a of data.axe_auctions||[]){
    if(!a?.id || a.weapon!=="axe" || !Number.isInteger(a.axe) || a.axe<(data.criteria.min_axe??123) ||
       ids.has(a.id) || !a.transfer_kind || !Number.isFinite(Date.parse(a.end_utc)) ||
       !a.parts || !Array.isArray(a.bid_history) || !Array.isArray(a.previous_sales)) return false;
    ids.add(a.id);
  }
  ids.clear();
  for (const a of data.auctions) {
    if (!a?.id || a.weapon==="axe" || ids.has(a.id) || !a.transfer_kind || !Number.isFinite(Date.parse(a.end_utc)) ||
        !a.parts || !Array.isArray(a.bid_history) || !Array.isArray(a.previous_sales)) return false;
    ids.add(a.id);
  }
  return true;
}

const snapshotTime = d => Date.parse(d?.status?.attempt_at || d?.generated_at);
async function readData(url) {
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), 12000);
  try {
    const r = await fetch(url, {cache: "no-store", headers: url.startsWith("https://api.github.com/") ? {Accept:"application/vnd.github.raw+json"} : {}, credentials: "same-origin", signal: request.signal});
    if (!r.ok) throw new Error(r.status === 404 ? "brak" : `HTTP ${r.status}`);
    const data = await r.json();
    if (!validScan(data)) throw new Error("nieznany format danych");
    for(const a of [...data.auctions,...(data.axe_auctions||[])]) {
      if(a.exevo_quote?.access==="pro" && Number.isFinite(Date.parse(a.exevo_quote.at)))
        verifiedPro.set(a.id,{at:a.exevo_quote.at,end:a.end_utc,name:a.name});
      else if(a.exevo_quote?.tc) verifiedPro.delete(a.id);
    }
    if (!DATA || snapshotTime(data) >= snapshotTime(DATA)) DATA = data;
  } finally { clearTimeout(timer); }
}

async function loadData(fresh = false) {
  const repo = repository();
  const url = repo ? `https://raw.githubusercontent.com/${repo}/bazaar-data/data.json` : "data.json";
  try {
    try {
      // Ręczne odświeżenie pyta najpierw API GitHuba, bo plik raw bywa opóźniony o kilka minut.
      await readData(fresh && repo ? `https://api.github.com/repos/${repo}/contents/data.json?ref=bazaar-data`
        : `${url}?v=${Math.floor(Date.now()/300000)}`);
    } catch (error) {
      if (!repo) throw error;
      await readData(fresh ? `${url}?v=${Date.now()}`
        : `https://api.github.com/repos/${repo}/contents/data.json?ref=bazaar-data`);
    }
    loadError = "";
    save_("lastScan", DATA);
  } catch (e) {
    loadError = e.message;
    if (!DATA) {
      const saved = load_("lastScan", null);
      if (validScan(saved)) DATA=saved;
      if (document.querySelector("meta[name=repository]")) {
        try { await readData("initial.json"); } catch { /* use the last valid scan */ }
      }
    }
  }
}

const watched = () => new Set([...(DATA?.criteria.watch_ids || []), ...ui.watch.add].filter(id => !ui.watch.remove.includes(id)));
const plTime = (iso, precise = false) => iso ? new Date(iso).toLocaleString("pl-PL", {
  timeZone:"Europe/Warsaw", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit",
  ...(precise ? {second:"2-digit", timeZoneName:"short"} : {})
}) : "Brak terminu";
const coins = v => num(v) === null ? "–" : tc(v) + " TC";
// Old snapshots contain only Sword. Never re-label them while a fresh scan loads.
const hasAxe = () => Array.isArray(DATA?.axe_auctions);
const weapon = () => hasAxe() && ui.weapon==="axe" ? "axe" : "sword";
const weaponOf = a => a?.weapon==="axe" ? "axe" : a?.weapon==="sword" ? "sword" : weapon();
const skillName = (w=weapon()) => w==="axe" ? "Axe" : "Sword";
const skillOf = a => a[weaponOf(a)];
const skillMin = (w=weapon()) => num(DATA?.criteria?.["min_"+w]) ?? (w==="axe"?123:120);
const weaponMarket = () => weapon()==="axe" ? DATA.axe_market : DATA.market;
const baseRows = (w=weapon()) => ((w==="axe"?DATA?.axe_auctions:DATA?.auctions)||[])
  .filter(a=>Date.parse(a.end_utc)>Date.now());
const allWeapons = () => [...new Map([...baseRows(weapon()==="axe"?"sword":"axe"),...baseRows()].map(a=>[a.id,a])).values()];
function weaponBar(){
  if(!hasAxe()) return '<p class="hint">Skan obejmuje tylko Sword. Axe pojawi się po pobraniu nowych danych.</p>';
  const glyphs={
    axe:'<path d="m4 20 12-16m-4 4 5 4 4-2a11 11 0 0 1-7 9l-1-5-4-3M5 18l2 2"/>',
    sword:'<path d="m8 13 9-10 4-1-1 5-10 9M4 11l9 9m-6-4-4 4 1 1 5-4"/>'
  };
  return `<div class="weaponBar" role="group" aria-label="Skill rycerza">${["axe","sword"].map(w=>
    `<button type="button" data-weapon="${w}" aria-pressed="${weapon()===w}">
    <svg viewBox="0 0 24 24" aria-hidden="true">${glyphs[w]}</svg>
    <span>${skillName(w)} ${skillMin(w)}+</span><b>${baseRows(w).length}</b></button>`).join("")}</div>`;
}
const budget = () => num(ui.filters.budget);
const total = a => a.total_tc ?? null;

const canWait = a => a.transfer_kind === "express" && a.waiting != null;
const offerCap = a => budget() === null || a.extra_cost == null || a.transfer !== "TAK"
  ? null : Math.max(0, Math.floor(budget() - a.extra_cost));
const toView = row => {
  // A previous-format snapshot always assumed a regular transfer. Do not reuse those costs.
  const a = !row.transfer_kind ? {...row, transfer_kind:"unknown", transfer:"?", extra_cost:null,
    max_bid:null, gap_tc:null, gap_pct:null, total_tc:null, cost_note:"Brak terminu transferu"} : row;
  return ui.wait && canWait(a) ? {...a, ...a.waiting, deferred:true, original:a} : a;
};
const live = () => baseRows().map(toView);
const find = id => {
  const row=baseRows().find(a=>a.id===id) || baseRows(weapon()==="axe"?"sword":"axe").find(a=>a.id===id);
  return row && toView(row);
};
const kind = a => a.deferred ? "Po odczekaniu" : ({
  home:"Na miejscu", regular:"Zwykły", express:"Express", unknown:"Brak terminu", blocked:"Brak transferu"
})[a.transfer_kind] || "Brak terminu";
const routeText = a => a.transfer_kind === "blocked" ? "Transfer zablokowany" :
  a.transfer_kind === "unknown" ? `${tc(DATA.costs.transfer)} lub ${tc(DATA.costs.express_transfer)} TC` :
  `${kind(a)} · ${coins(a.extra_cost)}`;
const questState = (a,q) => (a.quest_lines || []).some(x => x.toLowerCase() === q.toLowerCase()) ?
  "Ukończony" : (a.missing_quests || []).includes(q) ? "Brak na liście" : "Brak danych";

function matches(a, beforeGroup=false) {
  const f = ui.filters, limit = budget();
  const atLeast = (value, min) => num(min) === null || (value != null && value >= +min);
  const fees = a.transfer_kind === "unknown" ? DATA.costs.express_transfer : a.extra_cost;
  return (limit === null || (fees != null && a.bid != null && a.bid + fees <= limit))
    && atLeast(a.level, f.levelMin) && (num(f.levelMax) === null || a.level <= +f.levelMax)
    && atLeast(skillOf(a), f[weapon()]) && atLeast(a.charm, f.charm) && atLeast(a.boss, f.boss)
    && (!f.transfer || a.transfer === "TAK") && (beforeGroup || ((!f.below || group(a)==="worth") && (!f.ending || soon(a)) && (!f.express || canWait(a))))
    && (!f.regular || (a.transfer==="TAK" && ["regular","home"].includes(a.transfer_kind)))
    && (!f.unknown || a.transfer_kind==="unknown")
    && (!f.preferred || a.level >= 800)
    && (!f[weapon()+"124"] || skillOf(a) >= 124)
    && (!f.charms10 || a.charm >= 10000)
    && (!f.quests || ["Primal Ordeal","Soul War"].some(q => questState(a,q)==="Brak na liście"))
    && (!f.name || (a.name+" "+a.world).toLowerCase().includes(f.name.trim().toLowerCase()));
}

function priceMode() {
  const wait = ui.wait;
  const destination = DATA.criteria.target_world === "Celesta" ? "Celestę" : esc(DATA.criteria.target_world);
  return `<div class="modeBox"><div><strong>Transfer na ${destination}</strong>
    <div class="hint">${wait ? "Przy blokadzie liczę koszt po odczekaniu." : "Jeśli blokada potrwa dłużej niż aukcja, liczę Express."}</div></div>
    <div class="seg" role="group" aria-label="Kiedy przenosisz postać">
      <button data-mode="now" aria-pressed="${!wait}">Po zakupie</button>
      <button data-mode="wait" aria-pressed="${wait}">Mogę poczekać</button>
    </div></div>`;
}

function routeHint(a) {
  if (a.transfer_kind === "blocked") return esc(a.transfer_info);
  if (a.transfer_kind === "unknown") return "Brak terminu. W budżecie rezerwuję " + coins(DATA.costs.express_transfer) + ".";
  if (a.transfer === "?") return "Sprawdź zgodność światów.";
  if (a.transfer_kind === "home") return "Postać jest na świecie docelowym.";
  if (a.regular_at && canWait(a)) return `Zwykły od ${plTime(a.regular_at)}`;
  if (a.regular_at && Date.parse(a.regular_at)>Date.now()) return "Blokada minie przed końcem aukcji.";
  return "Dostępny po zakupie.";
}

function overall(a) {
  if (a.transfer_kind === "unknown" && a.bid != null)
    return `${tc(a.bid + DATA.costs.transfer)}–${coins(a.bid + DATA.costs.express_transfer)}`;
  return coins(total(a));
}

function routeBlock(a) {
  const original = a.original || a;
  const waiting = original.waiting;
  const costBox = (label,s,selected) => `<div class="scenario ${selected?"selected":""}">
    <div>${label}</div><b>${coins(s.total_tc)}</b>
    <div>Transfer ${coins(s.extra_cost)}</div><div>Limit z wyceny <strong>${coins(s.max_bid)}</strong></div>
    ${offerCap(original)!==null?`<div>Limit z budżetu <strong>${coins(offerCap({...original, extra_cost:s.extra_cost}))}</strong></div>`:""}</div>`;
  return `<section class="card routePanel"><h3>Transfer · ${esc(a.world)} / ${esc(DATA.criteria.target_world)}</h3>
    ${canWait(a) ? `<div class="options">
      ${costBox("Express po zakupie",original,!ui.wait)}
      ${costBox("Zwykły po odczekaniu",waiting,ui.wait)}</div>
      <p class="unlock">Zwykły transfer od <b>${plTime(a.regular_at,true)}</b>. Oszczędzasz ${coins(original.extra_cost - waiting.extra_cost)}.</p>` :
      `<div class="line"><b>${routeText(a)}</b><b>${overall(a)}</b></div>
      <p class="hint">${a.regular_at && a.transfer_kind==="regular" ? "Zwykły transfer od "+plTime(a.regular_at,true)+". "+routeHint(a) : routeHint(a)}</p>`}
    ${a.transfer_kind!=="blocked"?`<p class="hint">${esc(a.transfer_info)}</p>`:""}
    ${offerCap(a)!==null?`<div class="line"><span>${a.max_bid==null?"Limit bidu z budżetu":"Niższy z limitów bidu (budżet i wycena)"}</span><b>${coins(Math.min(offerCap(a),a.max_bid??Infinity))}</b></div>`:""}
    ${a.wiki_at?`<p class="hint">Opis · <a target="_blank" rel="noopener" href="https://tibia-wiki.com/en/CharacterBazaar/${Number(a.id)}">Tibia-Wiki</a> · ${when(a.wiki_at)}</p>`:""}
    <p class="hint">Cena · Exiva Trade · ${when(a.source_at)}. Sprawdź bieżący bid i możliwość transferu w Tibii.</p>
    </section>`;
}

function characterData(a) {
  const tag = t => `<span class="statTag">${esc(t)}</span>`;
  const panel = (name,items,content) => !Array.isArray(items) ? "" :
    `<details class="card fold"><summary>${name} <span>${items.length}</span></summary>${content}</details>`;
  const weapons = [...(a.weapon_list || [])].sort((a,b)=>Number(b.mastery)-Number(a.mastery));
  const gems = [...(a.gem_list || [])].sort((a,b)=>Number(b.gem.startsWith("Greater"))-Number(a.gem.startsWith("Greater")));
  const what = [["Gemy",a.gem_list],["Mastery",a.weapon_list],["Charmy",a.charm_list],["Questy",a.quest_lines]].filter(x=>!x[1]).map(x=>x[0]);
  const quests = ["Soul War","Primal Ordeal","Rotten Blood"];
  return `<div class="two"><section class="card"><h3>Questy do sprawdzenia</h3>
    ${quests.map(q=>`<div class="line"><span>${q}</span><b class="${questState(a,q)==="Brak na liście"?"warn":""}">${questState(a,q)}</b></div>`).join("")}
    <p class="hint">Brak wpisu na liście ukończonych questów nie potwierdza dostępności nagrody.</p></section>
    <section class="card"><h3>Rozwój postaci</h3>
    <div class="line"><span>Charm points · wolne / wydane</span><b>${tc(a.charm_free)} / ${tc(a.charm_spent)}</b></div>
    <div class="line"><span>Animus Masteries</span><b>${tc(a.animus)}</b></div>
    <div class="line"><span>Bonus promotion points</span><b>${tc(a.promotion)}</b></div>
    <div class="line"><span>Prey · stałe sloty / karty</span><b>${tc(a.prey_slots)} / ${tc(a.prey_wildcards)}</b></div>
    </section></div>
    ${what.length ? `<p class="note">Brak szczegółów w źródle · ${what.join(", ")}. Skaner ponowi odczyt.</p>` : ""}
    ${panel("Charmy i ich poziomy",a.charm_list,`<div class="tags">${(a.charm_list||[]).map(c=>tag(c.name+" · "+c.grade+" · "+c.type)).join("")}</div>`)}
    ${panel("Gemy i bonusy",a.gem_list,gems.map(g=>`<div class="gem"><b class="${g.gem.startsWith("Greater")?"warn":""}">${esc(g.gem)}</b><div>${g.mods.map(esc).join(" · ")}</div></div>`).join(""))}
    ${panel("Biegłość broni i mastery",a.weapon_list,weapons.map(w=>`<div class="line"><span>${esc(w.weapon)}</span><b>${w.mastery?"Mastery · ":""}${Number(w.level)}/${Number(w.max_level)}</b></div>`).join(""))}
    ${panel("Ukończone questy",a.quest_lines,`<div class="tags">${(a.quest_lines||[]).map(tag).join("")}</div>`)}`;
}


const SORTS = {
  fit: ["Mój EK · dopasowanie", (a,b)=>fitOrder(a,b)],
  score: ["Ocena", (a, b) => b.score - a.score],
  room: ["Zapas do limitu", (a,b) => (room(b)??-Infinity)-(room(a)??-Infinity)],
  gap: ["Różnica %", (a, b) => (b.gap_pct ?? -1e9) - (a.gap_pct ?? -1e9)],
  end: ["Koniec", (a, b) => a.end_utc.localeCompare(b.end_utc)],
  allIn: ["Koszt z transferem", (a,b) => (total(a) ?? 1e12) - (total(b) ?? 1e12)],
  bid: ["Cena aukcji", (a, b) => (a.bid ?? 1e12) - (b.bid ?? 1e12)],
  boss: ["Boss points", (a, b) => (b.boss ?? -1) - (a.boss ?? -1)],
  charm: ["Charm points", (a, b) => (b.charm ?? -1) - (a.charm ?? -1)],
  sword: ["Skill", (a, b) => (skillOf(b) ?? 0) - (skillOf(a) ?? 0)],
};

/* ---------- klocki ---------- */
function left(end) {
  const min = Math.ceil((new Date(end) - Date.now()) / 60000);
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

const gapText = a => a.gap_tc === null ? "?" : `<span class="${a.gap_tc >= 0 ? "good" : "bad"}">${signed(a.gap_tc)} (${a.gap_pct > 0 ? "+" : ""}${Math.round(a.gap_pct)}%)</span>`;

function starButton(id) {
  const on = watched().has(id);
  return `<button class="star ${on ? "on" : ""}" data-watch="${Number(id)}" aria-pressed="${on}" aria-label="Obserwuj">${on ? "★" : "☆"}</button>`;
}

function compareButton(id) {
  const on = ui.compare.includes(id);
  if (!on && ui.compare.filter(find).length >= 3)
    return '<a class="btn" href="#compare">Porównanie 3/3</a>';
  return `<button class="${on ? "on" : ""}" data-compare="${Number(id)}" aria-pressed="${on}">${on ? "✓ w porównaniu" : "+ porównaj"}</button>`;
}

// Wspólny limit dla rankingu, porównywarki i szczegółów.
// Nie wyznaczamy progu zakupu, gdy brakuje wyceny lub potwierdzonego transferu.
function bidLimit(a) {
  if (a.transfer !== "TAK" || ["unknown","blocked"].includes(a.transfer_kind) || a.extra_cost == null || a.max_bid == null || a.value == null) return null;
  return Math.min(a.max_bid, a.market_bid ?? Infinity, offerCap(a) ?? Infinity);
}
const room = a => bidLimit(a) == null || a.bid == null ? null : bidLimit(a) - a.bid;
const underMax = a => room(a) != null && room(a) >= 0;
// Druga kwota: ile wychodzi z cen podobnych sprzedanych postaci po odjęciu transferu.
const marketLimit = a => bidLimit(a) == null ? null : (a.market_bid ?? null);
const fairPrice = a => room(a) != null && room(a) < 0 && marketLimit(a) != null && a.bid <= marketLimit(a);
const policy = () => ({premium_pct:15, scan_minutes:90, price_minutes:240, last_6h_minutes:90, last_hour_minutes:30, min_score:45, ...DATA?.policy});
function priceAgeLimit(end, now=Date.now()) {
  const hours=(Date.parse(end)-now)/3600000, p=policy();
  return 60000*(hours<=1?p.last_hour_minutes:hours<=6?p.last_6h_minutes:p.price_minutes);
}
const stale = (t,limit) => !Number.isFinite(Date.parse(t)) || Date.parse(t)-Date.now()>600000 || Date.now()-Date.parse(t)>limit;
const sourceOld = a => !!loadError || !DATA.status.fresh || stale(a.source_at,priceAgeLimit(a.end_utc)) ||
  stale(DATA.status.last_ok,policy().scan_minutes*60000);
function priceStamp(a){
  const at=Date.parse(a.source_at);
  if(!Number.isFinite(at)) return "Brak godziny odczytu";
  const mins=Math.max(0,Math.floor((Date.now()-at)/60000));
  return "Cena z "+(mins>=1440||day(at)!==day(Date.now())?when(at):scanTime(at));
}
const soon = a => Date.parse(a.end_utc) - Date.now() <= 86400000;
const endsIn = a => `<time datetime="${esc(a.end_utc)}" data-ends="${esc(a.end_utc)}" class="${soon(a)?"warn":""}">${left(a.end_utc)}</time>`;
const cheaper = a => offerCap(a) != null && a.max_bid != null && offerCap(a) < Math.min(a.max_bid, a.market_bid ?? Infinity);
const stat = (title, value) => `<span>${title} <b>${value == null ? "–" : tc(value)}</b></span>`;
const mainStats = a => `<div class="stats">${stat(skillName(weaponOf(a)),skillOf(a))}${stat("Charm",a.charm)}${stat("Boss",a.boss)}${stat("Greater",a.greater_gems)}${stat("Mastery",a.mastery)}</div>`;
const priceType = a => a.bid_type === "Current Bid" ? "Bid" : "Minimum";
const noBids = a => a.bid_type === "Minimum Bid" ? "bez ofert" : "";
// Próg sprawdzony na archiwum: wycena ponad 15% nad podobnymi częściej bywała mocno zawyżona.

const above = a => a.value != null && a.similar?.median > 0 ? a.value / a.similar.median - 1 : null;
const uncertain = a => a.value!=null && a.similar?.median>0 && 100*a.value > (100+policy().premium_pct)*a.similar.median;
function similarInfo(a) {
  const parts = [];
  if (a.similar) parts.push(`sprzedane za <b>${coins(a.similar.median)}</b> <small>(${tc(a.similar.n)}${a.similar.days ? `, ${tc(a.similar.days)} dni` : ""})</small>`);
  if (a.asking) parts.push(`bez kupca przy <b>${coins(a.asking.median)}</b> <small>(${tc(a.asking.n)})</small>`);
  if (!parts.length) return "";
  return `<div class="similar ${uncertain(a) ? "doubt" : ""}">
    <div>Podobne postacie · mediana</div><div>${parts.join(" · ")}</div>
    ${uncertain(a) ? `<div class="why">Nasza wycena jest o ${Math.round(100 * above(a))}% wyższa od sprzedanych. Takie wyceny częściej były zawyżone.</div>` : ""}</div>`;
}
function verdict(a) {
  if (a.transfer === "NIE") return ["no", "Transfer niedostępny"];
  if (a.transfer_kind === "unknown") return ["check", "Brak terminu transferu"];
  if (a.transfer !== "TAK") return ["check", "Sprawdź zgodność światów"];
  if (a.bid == null) return ["check","Brak ceny"];
  const cap=offerCap(a);
  if (cap != null && a.bid>cap) return ["no", `${coins(a.bid-cap)} ponad budżet`];
  if (room(a) === null) return ["check","Brak wiarygodnej wyceny"];
  // Bid może tylko rosnąć, więc stary odczyt powyżej limitu nadal jest powyżej limitu.
  if (fairPrice(a)) return sourceOld(a) ? ["check","Sprawdź aktualną cenę"] : ["fair","W cenie rynkowej"];
  if (room(a) < 0) return marketLimit(a) != null && marketLimit(a) >= bidLimit(a)
    ? ["no",`${coins(a.bid - marketLimit(a))} ponad rynek`] : ["no",`${coins(-room(a))} ponad limit`];
  if (sourceOld(a)) return ["check","Sprawdź aktualną cenę"];
  if (room(a) === 0) return ["check","Na granicy limitu"];
  if (a.confidence === "słaba") return ["check","Słabe oparcie w danych"];
  return uncertain(a) ? ["check",`Zapas ${coins(room(a))} · niepewny`] : ["yes",`Zapas ${coins(room(a))}`];
}
const statusLine = a => { const [tone, label] = verdict(a); return `<span class="status ${tone}">${label}</span>`; };
// To, co podnosi wartość poza liczbami: questy z itemami i brak kosztu transferu.
// 2 duże gemy, 5 dużych gemów, 22 duże gemy
const largeGems = n => n===1 ? "1 duży gem" : `${n} ${n%10>=2 && n%10<=4 && !(n%100>=12 && n%100<=14) ? "duże gemy" : "dużych gemów"}`;
function perks(a) {
  const free = ["Soul War","Primal Ordeal"].filter(q => questState(a,q) === "Brak na liście");
  const out = [];
  if (free.length) out.push(free.map(q => q.replace(" Ordeal","")).join(" i ") + " · sprawdź nagrodę");
  if (a.greater_gems >= 10) out.push(largeGems(Number(a.greater_gems)));
  if (a.world === DATA.criteria?.target_world) out.push("Już na " + (a.world === "Celesta" ? "Celeście" : esc(a.world)));
  return out.length ? `<div class="perks">${out.map(x => `<span>${x}</span>`).join("")}</div>` : "";
}
function flags(a) {
  const out = [];
  if (a.value == null && a.reason) out.push(esc(a.reason));
  if (a.value != null && a.confidence === "słaba") out.push("Mało porównań lub rozbieżne ceny");
  if (!a.wiki_at) out.push("Niepełny opis postaci");
  if (a.store_items >= 50) out.push("Bardzo dużo rzeczy ze store: tu wycena myli się bardziej, często w dół");
  if (sourceOld(a)) out.push(a.source_at ? "Cena z "+when(a.source_at) : "Brak daty odczytu ceny");
  return out.length ? `<p class="flags">${out.join(" · ")}</p>` : "";
}

/* Miarka ceny: zielone pole to ceny do limitu, kropka to cena teraz. */
function rail(a) {
  const limit = bidLimit(a), price = a.bid, market = marketLimit(a);
  if (limit == null || price == null) return "";
  const max = Math.max(price, limit, market || 0, a.value || 0, a.value_target || 0) * 1.06 || 1;
  const at = v => (100 * v / max).toFixed(1) + "%";
  const zone = market > limit
    ? `<i class="fairZone" style="left:${at(limit)};width:${at(market - limit)}"></i><i class="edge market" style="left:${at(market)}"></i>` : "";
  const state = price <= limit ? "ok" : price <= (market ?? -1) ? "fair" : "over";
  return `<div class="rail ${state}" role="img" aria-label="Cena ${tc(price)} TC, okazja do ${tc(limit)} TC${market == null ? "" : ", rynkowo do " + tc(market) + " TC"}">
    <i class="safe" style="width:${at(limit)}"></i>${zone}<i class="edge" style="left:${at(limit)}"></i><i class="dot" style="left:${at(price)}"></i></div>`;
}
const coinsBig = v => num(v) === null ? "–" : `${tc(v)}<i> TC</i>`;
function decision(a) {
  const limit = bidLimit(a), market = marketLimit(a);
  return `<div class="decide">
    <div class="limitBox"><small>Okazja do</small><b>${coinsBig(limit)}</b>${cheaper(a) ? "<em>z Twojego budżetu</em>" : ""}</div>
    <div class="marketBox"><small>Rynkowo do</small><b>${coinsBig(market)}</b>${market == null ? "" : `<em>${a.similar ? "model i " + tc(a.similar.n) + " podobnych" : "z modelu, mało podobnych"}</em>`}</div></div>
    <div class="priceRow"><span>${a.bid_type === "Current Bid" ? "Teraz" : "Minimum"}${noBids(a) ? ` <em class="nobids">${noBids(a)}</em>` : ""}</span><b>${coinsBig(a.bid)}</b></div>
    ${rail(a)}
    <div class="verdictRow"><small class="stamp">${priceStamp(a)}</small>${statusLine(a)}</div>
    ${market != null && market < a.max_bid && !cheaper(a) ? `<p class="doubtLine">Podobne postacie obniżyły limit. Celuj w niższą z obu kwot.</p>` : ""}`;
}
// Za ile aukcja pewnie pójdzie (świat postaci), niezależnie od tego, ile warto Ci dać.
// Na archiwum: knighty 680-800 ze swordem 125+ szły od czerwca drożej niż szacunek modelu.
const highSword = a => weaponOf(a)==="sword" && a.sword >= 125 && a.level <= 800;
function forecast(a) {
  if (a.value == null) return "";
  const passed = a.bid != null && a.bid > a.value;
  const isOffer=passed && a.bid_type==="Current Bid";
  const note = passed ? (isOffer ? `Bid jest powyżej prognozy ${coins(a.value)}.` :
    `Minimum ${coins(a.bid)} jest powyżej prognozy. Brak potwierdzonej oferty.`)
    : `Przedział z testu historycznego · ${tc(a.value_low)} do ${coins(a.value_high)}.`;
  return `<div class="forecast"><div><span>Przewidywana cena na aukcji</span>
    <b>${isOffer ? "co najmniej " + coins(a.bid) : "ok. " + coins(a.value)}</b></div>
    <p>${note}${highSword(a) ? " Wysoki sword przy tym levelu: ostatnio takie postacie często szły drożej." : ""}</p></div>`;
}
// Wartość po przeniesieniu na świat docelowy (na własnym świecie pokazuje ją prognoza wyżej).
function worth(a) {
  if (a.value == null) return "";
  const target = DATA.criteria?.target_world || "Celesta";
  const there = target === "Celesta" ? "na Celeście" : "na " + esc(target);
  const item = (label, value) => `<div><dt>${label}</dt><dd>${coins(value)}</dd></div>`;
  if (a.world === target || a.value_target == null) return "";
  return `<dl class="worth">${item("Wartość " + there, a.value_target)}</dl>`;
}
function costLine(a) {
  const alt = a.original || a;
  const altText = canWait(a)
    ? `<p class="hint">${routeHint(a)}<br>${a.deferred ? "Po zakupie z Expressem " + coins(alt.total_tc) : "Po odczekaniu " + coins(a.waiting.total_tc)}</p>`
    : (a.transfer !== "TAK" || (a.regular_at && Date.parse(a.regular_at) > Date.now())) ? `<p class="hint">${routeHint(a)}</p>` : "";
  return `<p class="cost"><span>Z transferem <b>${overall(a)}</b></span><span class="${canWait(a) && !a.deferred || a.transfer !== "TAK" ? "warn" : ""}">${routeText(a)}</span></p>${altText}`;
}
// Na karcie tylko portale, które dały kwotę. Reszta jest w szczegółach i w Wycenach.
function portals(a) {
  const found = ["exiva", "exevo"].map(key => [key, quote(a, key)]).filter(([, q]) => q.tc || q.low);
  if (!found.length) return "";
  return `<p class="portals">${found.map(([key, q]) =>
    `<a href="${quoteLink(a, key)}" ${outside}><span class="${key}">${QUOTES[key]}</span> ${quoteText(q, true)} ↗</a>`).join("")}</p>`;
}

/* Independent prices for a single listing. No budget or scoring inputs here. */
const QUOTES = {own:"Nasz model", exiva:"Exiva Trade", exevo:"Exevo Pan"};
const exivaLabels = {cheap:"Tanio", arbitrage:"Bardzo tanio", expensive:"Drogo", fair:"Cena rynkowa", uncertain:"Mało danych"};
const priceNumber = v => Number.isSafeInteger(v) && v>0 ? v : null;
const quoteLink = (a,key) => key==="exevo"
  ? "https://www.exevopan.com/?nicknameFilter="+encodeURIComponent(a.name)
  : key==="exiva" ? "https://exivatrade.com/app.html#auction="+Number(a.id) : "#a/"+Number(a.id);
const outside = 'target="_blank" rel="noopener noreferrer"';
const quoteKey = (a,provider) => `${Number(a.id)}.${provider}`;
const localPrices = load_("portalPrices", {});
const imported = localPrices && typeof localPrices==="object" && !Array.isArray(localPrices) ? localPrices : {};
function quote(a,key) {
  if(key==="own") return {tc:priceNumber(a.value), low:priceNumber(a.value_low),
    high:priceNumber(a.value_high), at:DATA.generated_at};
  const source=a[key+"_quote"] || {};
  const seen=verifiedPro.get(a.id);
  if(key==="exevo" && !source.access && !source.tc && seen && seen.end===a.end_utc &&
      seen.name===a.name && Date.now()-Date.parse(seen.at)<48*3600000 &&
      Date.now()>=Date.parse(seen.at) && !imported[quoteKey(a,key)])
    return {access:"pro",at:seen.at,previous:true};
  const v=source.access ? null : priceNumber(source.tc);
  const local=imported[quoteKey(a,key)];
  const saved=!v && priceNumber(local?.tc) && local.end===a.end_utc &&
    local.name===a.name && Number.isFinite(Date.parse(local.at)) && Date.parse(local.at)<=Date.now()+60000;
  const bounds=priceNumber(source.low) && priceNumber(source.high) && source.low<source.high;
  return {tc:saved?local.tc:v, saved:!!saved, synced:!!saved && local.method==="sync", access:source.access,
    low:bounds?source.low:null, high:bounds?source.high:null,
    label:key==="exiva" && Object.hasOwn(exivaLabels,source.label)?exivaLabels[source.label]:"",
    at:saved?local.at:source.at};
}

function quoteText(q,short=false) {
  if(q.tc) return tc(q.tc);
  if(q.low && q.high) {
    if(short && q.low%1000===0 && q.high%1000===0) return `${tc(q.low/1000)}–${tc(q.high/1000)} tys.`;
    return `${tc(q.low)}–${tc(q.high)}`;
  }
  if(q.access==="pro") return "Tylko Pro";
  if(q.access==="account") return "Zaloguj się";
  if(q.access==="plan") return "Płatny plan";
  return "Brak danych";
}
function quoteNote(q,key,a) {
  if(key==="own") return q.tc?esc(a.confidence || "Wycena"):"Brak wyceny";
  if(q.synced) return "Sync "+when(q.at);
  if(q.saved) return "Zapis lokalny";
  if(q.previous) return "Sprawdzono "+day(q.at).slice(0,5);
  if(q.label) return esc(q.label);
  if(q.tc) return "Wycena";
  if(q.low) return "Przedział";
  return "Otwórz ↗";
}
function miniQuotes(a,extended=false) {
  return `<div class="qCells">${Object.keys(QUOTES).map(key=>{
    const q=quote(a,key), label=QUOTES[key], tip=quoteText(q);
    const amount=q.tc || q.low;
    return `<a class="qCell ${key} ${amount?"":"qEmpty"}" href="${quoteLink(a,key)}" ${key==="own"?"":outside}
      title="${esc(label+" · "+tip+(amount?" TC":"")+" · "+a.name)}">
      <span>${label}${key==="own"?"":' <i aria-hidden="true">↗</i>'}</span>
      <b>${quoteText(q,!extended || innerWidth<950)}</b>${extended || q.saved ? `<small>${quoteNote(q,key,a)}</small>`:""}</a>`;
  }).join("")}</div>`;
}
function quoteRows(rows) {
  return `<div class="qList">${rows.map(a=>`<article class="card qEntry" data-aid="${Number(a.id)}">
    <div class="qPerson"><div><a class="name" href="#a/${Number(a.id)}">${esc(a.name)}</a>
      <small>${Number(a.level)} lvl · ${skillName(weaponOf(a))} ${tc(skillOf(a))} · ${esc(a.world)}</small></div>
      <div class="qBid"><small>${priceType(a)}</small><b>${coins(a.bid)}</b></div></div>
    ${miniQuotes(a,true)}
    <div class="qTail"><small>Koniec za ${endsIn(a)}</small>${starButton(a.id)}</div></article>`).join("")}</div>`;
}
function quoteIntro() {
  return `<section class="card qIntro">
    <div><h3>Wartość w TC · bez transferu</h3><p>Wyceny portali nie wpływają na ranking, limit bidu ani alerty.</p></div>
    <details class="fold"><summary>Jak czytać ceny?</summary>
      <p>Pod naszą kwotą widać pewność wyceny. Exiva Trade podaje kwotę lub przedział oraz własną ocenę ceny aukcji. Naciśnij nazwę portalu, żeby sprawdzić szczegóły. Dokładna wycena może wymagać konta w Exiva lub Exevo Pro.</p>
      <p>„Brak danych” oznacza brak odczytu. Kwotę widoczną po zalogowaniu możesz wkleić prywatnie w szczegółach postaci.</p>
    </details>${exevoSetup()}${bulkForm()}</section>`;
}
function quoteDetail(a) {
  const sources=Object.entries(QUOTES).map(([key,title])=>{
    const q=quote(a,key), self=key==="own", amount=q.tc||q.low;
    const label=self?title:`<a href="${quoteLink(a,key)}" ${outside}>${title} ↗</a>`;
    const notes=[];
    if(q.tc && q.low && q.high) notes.push(`${tc(q.low)}–${tc(q.high)} TC`);
    if(!q.tc && q.low) notes.push("Przedział");
    if(self && q.tc) notes.push(esc(a.confidence || "Model własny"));
    if(q.label) notes.push(esc(q.label));
    if(q.synced) notes.push("Sync z Exevo");
    else if(q.saved) notes.push("Zapis lokalny");
    else if(q.previous) notes.push("Ostatni odczyt");
    else if(q.access==="account") notes.push("Dokładna cena po zalogowaniu");
    else if(q.access==="plan") notes.push("Kwota w płatnym planie");
    if(!amount && !q.access) notes.push(self?"Brak naszej wyceny":"Nie udało się odczytać ceny");
    if(Number.isFinite(Date.parse(q.at))) notes.push(q.access==="pro" && !q.saved?day(q.at):when(q.at));
    const delta=!self && q.tc && priceNumber(a.value) ? q.tc-a.value : null;
    return `<div class="qSource ${key}">
      <div>${label}</div><b>${quoteText(q)}${amount?" TC":""}</b>
      <small>${notes.join(" · ")}</small>
      ${delta==null?"":`<small class="qDiff">${signed(delta)} TC względem naszej</small>`}
    </div>`;
  }).join("");
  return `<section class="card qDetail"><div class="row between"><h3>Wyceny postaci</h3><a href="#wyceny">Wszystkie wyceny</a></div>
    <div class="qSources">${sources}</div>
    <p class="hint">Porównanie bez kosztu transferu. Ceny z portali nie zmieniają limitu, punktacji ani alertów.</p>
    ${priceForm(a)}</section>`;
}
function priceForm(a) {
  const fields=["exiva","exevo"].map(key=>{
    const q=quote(a,key);
    if(q.tc && !q.saved) return "";
    return `<label>${QUOTES[key]} · TC<input inputmode="numeric" autocomplete="off" maxlength="24"
      data-price="${key}" placeholder="Wklej kwotę" value="${q.saved?q.tc:""}"></label>`;
  }).join("");
  if(!fields) return "";
  return `<details class="qEdit"><summary>Wklej wycenę z konta</summary>
    <p class="hint">Wklej samą kwotę widoczną w portalu dla ${esc(a.name)}. Zapis zostaje w tej przeglądarce do końca aukcji. Puste pole usuwa zapis.</p>
    <form data-prices="${Number(a.id)}"><div class="form">${fields}</div>
    <button class="primary" type="submit">Zapisz na tym urządzeniu</button><p class="warn" role="status"></p></form></details>`;
}
function parsePortalTC(text) {
  const s=text.trim().replace(/\s*TC$/i,"").trim();
  if(!/^(?:\d{1,9}|\d{1,3}([,.\s])\d{3}(?:\1\d{3})?)$/.test(s)) return null;
  return priceNumber(Number(s.replace(/[,\s.]/g,"")));
}
/* Decode only visible, labelled prices. Never retain the clipboard text. */
function exevoListPage(page) {
  const c=DATA.criteria;
  return `https://www.exevopan.com/?vocation=1&skillKey=${weapon()}&minLevel=${Number(c.level_from)}&minSkill=${Number(skillMin())}&maxLevel=${Number(c.level_to)}&currentPage=${page}`;
}
/* This function runs only as a user-invoked browser bookmark on Exevo Pan.
   It reads rendered cards and uses the ordinary Next page button. */
async function captureExevo(target) {
  if(!/^(www\.)?exevopan\.com$/i.test(location.hostname) || !/^\/(?:[a-z]{2}\/?)?$/i.test(location.pathname)){
    alert("Otwórz listę aukcji Exevo Pan i uruchom zakładkę na tej stronie.");return;
  }
  if(document.getElementById("bh-exevo-sync-progress")) return;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const output=new Map(), conflict=new Set(), visited=new Set(), seen=new Set(), locked=new Set();
  const status=document.createElement("div");
  status.id="bh-exevo-sync-progress";
  status.setAttribute("role","status");
  status.style.cssText="position:fixed;top:10px;left:8px;right:8px;z-index:2147483647;padding:12px;background:#172a3d;color:white;border:1px solid #8ac5ff;border-radius:8px;font:14px system-ui;text-align:center";
  document.body.appendChild(status);
  const norm=s=>String(s||"").replace(/[\u200b\u200e\u200f\u2060\ufeff]/g,"").replace(/\s+/g," ").trim();
  const label=/^(?:Estimated price|Szacowana cena|Szacunkowa cena|Szacowana wartość|Wycena)\s*:/i;
  const visible=e=>e&&e.getClientRects().length&&(!e.checkVisibility||e.checkVisibility({visibilityProperty:true}));
  function amount(raw){
    const s=norm(raw).replace(/^(?:Tibia Coin(?:s)?|TC)\s*/i,"").replace(/\s*(?:Tibia Coin(?:s)?|TC)$/i,"").trim();
    if(!/^(?:[1-9]\d{0,8}|[1-9]\d{0,2}([ ,.])\d{3}(?:\1\d{3})?)$/.test(s)) return null;
    return Number(s.replace(/[ ,.]/g,""));
  }
  function estimate(card){
    // Use the rendered price row, not the card's line breaks. Safari can join
    // adjacent flex elements, add currency labels or split a grouped number.
    let foundLabel=false,isLocked=false;
    for(const el of card.querySelectorAll("span,div,p,a,label,strong")){
      if(!visible(el)) continue;
      const value=norm(el.innerText);
      if(!label.test(value)||value.length>100) continue;
      foundLabel=true;
      const direct=amount(value.replace(label,""));
      if(direct) return {tc:direct,state:"price"};
      if(/exclusive for|Exevo Pro|wyłącznie|tylko dla/i.test(value)) isLocked=true;
      // The label may be its own span, with amount in an adjacent coin element.
      if(value.replace(label,"").trim()!=="") continue;
      let row=el.parentElement;
      for(let up=0;row&&row!==card&&up<3;up++,row=row.parentElement){
        if(!visible(row)) break;
        const rowText=norm(row.innerText);
        if(!label.test(rowText)||rowText.length>100) break;
        const tail=rowText.replace(label,"");
        const tc=amount(tail);
        if(tc) return {tc,state:"price"};
        if(/exclusive for|Exevo Pro|wyłącznie|tylko dla/i.test(tail)){isLocked=true;break;}
        // No other card fields are allowed here; do not walk into skills/bids.
        if(/\b(?:bid|sword|axe|invested|magic|level|charm|boss)\b/i.test(tail)) break;
      }
    }
    return {tc:null,state:isLocked?"locked":foundLabel?"unread":"missing"};
  }
  function cards(){
    const out=new Map();
    for(const card of document.querySelectorAll("article")){
      if(!card.getClientRects().length) continue;
      const found=new Set();
      for(const a of card.querySelectorAll("a[href]")){
        try{
          const u=new URL(a.href),id=u.searchParams.get("auctionid");
          if(/^(www\.)?tibia\.com$/i.test(u.hostname)&&u.pathname.startsWith("/charactertrade/")&&/^[1-9]\d{0,11}$/.test(id||"")) found.add(Number(id));
        }catch{}
      }
      if(found.size===1) out.set([...found][0],card);
    }
    return out;
  }
  function pageKey(c=cards()){return [...c.keys()].sort((a,b)=>a-b).join(",");}
  // The actual Exevo paginator controls character-grid and has four arrows.
  const scope=()=>document.querySelector?.('#grid-header [aria-controls="character-grid"]')||
    document.querySelector?.('[aria-controls="character-grid"]')||null;
  const enabled=b=>b&&!b.disabled&&b.getAttribute("aria-disabled")!=="true";
  const scroll=(el,block)=>el?.scrollIntoView?.({block,inline:"nearest",behavior:"auto"});
  const fold=s=>norm(s).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  const labels={
    first:/^(?:(?:go to )?first(?: page)?|(?:idz do |przejdz do )?pierwszej strony|pierwsza strona|ir para a primeira pagina|ir a la primera pagina)$/,
    next:/^(?:(?:go to )?next(?: page)?|(?:idz do |przejdz do )?(?:kolejnej|nastepnej) strony|(?:kolejna|nastepna) strona|ir para a proxima pagina|ir a la pagina siguiente)$/
  };
  function button(kind){
    const box=scope();
    const found=box?[...box.querySelectorAll('button,a[href],[role="button"]')]:
      [...document.querySelectorAll('button[aria-label],button[title],a[aria-label],[role="button"][aria-label]')];
    const controls=found.filter(visible);
    const matches=controls.filter(b=>[b.getAttribute("aria-label"),b.getAttribute("title"),b.textContent].some(v=>labels[kind].test(fold(v))));
    // Prefer the actual enabled control over a duplicate disabled copy.
    if(matches.length) return matches.find(enabled)||matches[0];
    // The verified four-arrow group: first, previous, next, last. Only use
    // positions inside the paginator explicitly linked to this auction grid.
    if(box&&controls.length===4) return controls[kind==="first"?0:2];
    return null;
  }
  function range(){
    const header=scope()||document.getElementById("grid-header");
    const m=norm(header?.innerText).match(/(\d[\d,.]*)\s*[-–—]\s*(\d[\d,.]*)\s*(?:of|z|de)\s*(\d[\d,.]*)/i);
    if(!m) return null;
    const [start,end,total]=m.slice(1).map(x=>Number(x.replace(/[,.]/g,"")));
    return start>0&&end>=start&&total>=end?{start,end,total}:null;
  }
  function expected(){const r=range();return r?r.end-r.start+1:null;}
  let pages=0,partial=false,stop="";
  async function waitPage(previous=null,wanted=null){
    let last="",stable=0;
    for(let i=0;i<60;i++){
      await sleep(500);
      const c=cards(),key=pageKey(c),r=range();
      if(!key||key===previous?.key||visited.has(key)) continue;
      if(wanted!==null&&r&&r.start!==wanted) continue;
      if(wanted!==null&&previous?.r&&!r) continue;
      if(previous?.ids&&!([...c.keys()].some(id=>!previous.ids.has(id)))) continue;
      stable=key===last?stable+1:0;last=key;
      if(stable>=2) return key;
    }
    return null;
  }
  async function navigation(kind){
    for(let i=0;i<12;i++){
      let b=button(kind);
      if(enabled(b)){
        scroll(b,"center");
        await sleep(250);
        // A React re-render after scrolling can replace the button.
        b=button(kind);
        if(enabled(b)) return b;
      }
      await sleep(350);
    }
    return button(kind);
  }
  function snapshot(ids){
    const c=cards();
    return {key:pageKey(c),r:range(),ids:new Set([...(ids||[]),...c.keys()])};
  }
  async function revealPrice(id,card){
    let q=estimate(card);
    if(q.tc) return q;
    // Render the actual card and then the estimate row within the phone viewport.
    scroll(card,"start");
    await sleep(450);
    let scrolledLabel=false;
    for(let i=0;i<12;i++){
      const current=cards().get(id);
      if(current){
        if(!scrolledLabel){
          const el=[...current.querySelectorAll("span,div,p,a,label,strong")].filter(e=>
            typeof e.scrollIntoView==="function"&&label.test(norm(e.textContent||e.innerText))&&!norm(e.textContent||e.innerText).replace(label,"").trim()&&visible(e)).at(-1);
          if(el){scroll(el,"center");scrolledLabel=true;}
        }
        q=estimate(current);
        if(q.tc) return q;
        // Wait for the account-dependent price to finish appearing even if the
        // initial placeholder says PRO. No hidden or inaccessible values read.
        if(q.state==="locked"&&i>=8) return q;
      }
      await sleep(450);
    }
    return q;
  }
  function record(id,q){
    if(q.tc){
      if(output.has(id)&&output.get(id)!==q.tc) conflict.add(id);
      output.set(id,q.tc);locked.delete(id);
    }else if(q.state==="locked"&&!output.has(id)) locked.add(id);
  }
  async function scanPage(){
    const pageSeen=new Set(),done=new Set(),failed=new Set();
    const planned=expected();
    let idle=0;
    // Discover cards, including any that mount only after scrolling the list.
    for(let sweep=0;sweep<10;sweep++){
      const current=cards();
      const todo=[...current].filter(([id])=>!pageSeen.has(id));
      for(const [id,card] of todo){
        if(!seen.has(id)&&seen.size>=200){partial=true;stop="limit";return pageSeen;}
        seen.add(id);pageSeen.add(id);
        status.textContent="Bazaar Hunter v3.1: strona "+pages+" · aukcja "+pageSeen.size+(planned?"/"+planned:"")+" · ceny "+output.size+". Nie zamykaj Safari.";
        const q=await revealPrice(id,card);
        record(id,q);
        if(q.tc||q.state==="locked") done.add(id);else failed.add(id);
      }
      if(planned&&pageSeen.size>=planned) break;
      if(!todo.length){if(++idle>=2) break;}else idle=0;
      const tail=[...cards().values()].at(-1);
      if(!tail) break;
      scroll(tail,"end");
      await sleep(650);
      // CSS visibility and virtualization may expose more cards after real scrolling.
      if(typeof window==="object"&&window.scrollBy) window.scrollBy({top:Math.max(300,window.innerHeight*0.75),behavior:"auto"});
      await sleep(500);
    }
    // One targeted retry, only for cards whose prices haven't rendered.
    for(const id of failed){
      const card=cards().get(id);
      if(!card||done.has(id)) continue;
      status.textContent="Bazaar Hunter v3.1: ponawiam nieodczytane ceny · strona "+pages+" · ceny "+output.size;
      const q=await revealPrice(id,card);
      record(id,q);
      if(q.tc||q.state==="locked") done.add(id);
    }
    if(planned&&pageSeen.size<planned) partial=true;
    return pageSeen;
  }
  try{
    status.textContent="Bazaar Hunter v3.1: czekam na listę aukcji…";
    let key=await waitPage();
    if(!key){alert("Brak kart aukcji. Poczekaj na załadowanie listy i spróbuj ponownie.");return;}
    const start=range();
    if((start&&start.start>1)||(!start&&enabled(button("first")))){
      const first=await navigation("first");
      if(enabled(first)){
        const before=snapshot();
        first.click();
        const k=await waitPage(before,1);
        if(k) key=k;else {partial=true;stop="first";}
      }else {partial=true;stop="first";}
    }else if(!start&&Number(new URL(location.href).searchParams.get("currentPage")||1)>1){
      partial=true;stop="first";
    }
    while(pages<30){
      if(!key||visited.has(key)){partial=true;stop="repeat";break;}
      visited.add(key);pages++;
      const scanned=await scanPage();
      const r=range();
      if(r&&r.end>=r.total) break;
      if(pages>=30||seen.size>=200){partial=true;stop="limit";break;}
      const next=await navigation("next");
      if(!next){partial=true;stop="missing";break;}
      if(!enabled(next)){
        // A disabled arrow is normal only when the range confirms the last
        // page, or the real paginator has no range to read.
        if(r&&r.end<r.total){partial=true;stop="disabled";}
        break;
      }
      const before=snapshot(scanned),wanted=before.r?before.r.end+1:null;
      status.textContent="Bazaar Hunter v3.1: przechodzę do strony "+(pages+1)+"…";
      next.click();
      const changed=await waitPage(before,wanted);
      if(!changed){partial=true;stop="timeout";break;}
      key=changed;
    }
    for(const id of conflict) output.delete(id);
    const entries=[...output.entries()].slice(0,200);
    const dest=new URL(target);
    dest.hash="ep-sync="+encodeURIComponent(JSON.stringify({v:3,t:Date.now(),pages,partial,seen:seen.size,locked:locked.size,stop,entries}));
    location.assign(dest.href);
  }catch{
    alert("Synchronizacja v3.1 nie powiodła się. Sprawdź, czy lista i ceny są widoczne.");
  }finally{status.remove();}
}

function bookmarkCode() {
  // Put the function call INSIDE void so JavaScript URLs always have undefined as
  // the completion result. Preserve newlines and URL-encode the executable body.
  const address=new URL(location.href);
  address.hash="";address.search="";
  const body=captureExevo.toString().split("\n").map(line=>line.trim()).filter(line=>!line.startsWith("//")).join("\n");
  return "javascript:"+encodeURIComponent("void ("+body+")("+JSON.stringify(address.href)+")");
}
let pendingExevo=null, syncFeedback=null;
function decodeExevoFragment(hash,now=Date.now()) {
  try{
    if(!hash.startsWith("#ep-sync=") || hash.length>16000) return null;
    const o=JSON.parse(decodeURIComponent(hash.slice(9)));
    if(![1,2,3].includes(o.v) || !Number.isSafeInteger(o.t) || o.t>now+60000 || now-o.t>30*60000 ||
       !Number.isInteger(o.pages) || o.pages<1 || o.pages>(o.v===3?30:8) || !Array.isArray(o.entries) ||
       o.entries.length>200 || typeof o.partial!=="boolean") return null;
    if(o.v===1&&!o.entries.length) return null;
    if(o.v>=2 && (!Number.isInteger(o.seen)||o.seen<1||o.seen>2000||o.seen<o.entries.length||!Number.isInteger(o.locked)||o.locked<0||o.locked>o.seen)) return null;
    const values=new Map();
    for(const pair of o.entries){
      if(!Array.isArray(pair) || pair.length!==2) return null;
      const [id,tc]=pair;
      if(!Number.isSafeInteger(id)||id<1||id>=1e12||!priceNumber(tc)||tc>999999999||values.has(id)) return null;
      values.set(id,tc);
    }
    return {t:o.t,pages:o.pages,partial:o.partial,seen:o.v>=2?o.seen:values.size,locked:o.v>=2?o.locked:0,stop:["first","repeat","limit","missing","disabled","timeout"].includes(o.stop)?o.stop:"",values};
  }catch{return null;}
}
function takeExevoFragment(){
  if(!location.hash.startsWith("#ep-sync=")) return;
  pendingExevo=decodeExevoFragment(location.hash);
  history.replaceState(null,"","#wyceny");
  syncFeedback=pendingExevo?{text:"Dopasowuję wyceny do aktualnych aukcji…"}:{error:true,text:"Import wygasł lub ma nieprawidłowy format. Uruchom synchronizację ponownie."};
}
function syncEntries(payload,rows,existing) {
  const next={...existing};
  const at=new Date(payload.t).toISOString();
  let matched=0,saved=0;
  for(const a of rows){
    const value=payload.values.get(a.id);
    if(!value) continue;
    matched++;
    if(!a.exevo_quote?.access && priceNumber(a.exevo_quote?.tc)) continue;
    const key=quoteKey(a,"exevo");
    if(next[key] && Date.parse(next[key].at)>payload.t) continue;
    next[key]={tc:value,name:a.name,at,end:a.end_utc,method:"sync"};
    saved++;
  }
  return {next,matched,saved};
}
function finishExevo(){
  if(!pendingExevo || !DATA) return false;
  const p=pendingExevo;
  pendingExevo=null;
  const {next,matched,saved}=syncEntries(p,allWeapons(),imported);
  // Safari and the Home Screen can open this callback with different local filters.
  if(hasAxe() && matched && !baseRows().some(a=>p.values.has(a.id))){
    ui.weapon=weapon()==="axe"?"sword":"axe";
    save_("weapon",ui.weapon);
  }
  const missing=Math.max(0,p.seen-p.values.size);
  const reasonStop={first:"Nie udało się wrócić na pierwszą stronę.",repeat:"Lista powtórzyła tę samą stronę.",limit:"Osiągnięto limit importu.",missing:"Nie znaleziono strzałki następnej strony.",disabled:"Strzałka była nieaktywna przed końcem listy.",timeout:"Następna strona nie załadowała się w 30 sekund."}[p.stop]||"";
  const report=`Strony: ${p.pages} · aukcje: ${p.seen} · odczytane ceny: ${p.values.size} · dopasowane: ${matched}.${missing?" Brakujące ceny: "+missing+(p.locked?" (PRO zablokowane: "+p.locked+")":"")+".":""}`+(reasonStop?" "+reasonStop:"");
  if(!matched){
    const reason=p.values.size?"Ceny znalezione, ale nie pasują do aktualnych aukcji w panelu. Otwórz listę Exevo z filtrami panelu.":p.locked===p.seen?"Exevo pokazało tylko ceny zablokowane dla PRO. Zaloguj się i sprawdź, czy widzisz kwoty.":"Nie odczytano liczb przy Estimated price. Jeśli widzisz kwoty, wyślij komunikat do sprawdzenia.";
    syncFeedback={error:true,text:report+" "+reason+(p.partial?" Odczyt częściowy.":"")};return true;
  }
  try{
    localStorage.setItem("bh.portalPrices",JSON.stringify(next));
    for(const key of Object.keys(imported)) delete imported[key];
    Object.assign(imported,next);
    const available=baseRows().filter(a=>quote(a,"exevo").tc).length;
    syncFeedback={error:!!(p.partial||missing||available<baseRows().length),text:`Exevo Pan · ${report} Zapisano lokalnie: ${saved}. W panelu: ${available}/${baseRows().length} wycen.${p.partial?" Odczyt częściowy (nie cała lista).":""}`};
  }catch{syncFeedback={error:true,text:"Przeglądarka zablokowała zapis. Włącz pamięć lokalną i spróbuj ponownie."};}
  return true;
}
function exevoSetup(){
  const rows=baseRows(), available=rows.filter(a=>quote(a,"exevo").tc).length;
  return `<section class="epPanel">
    <div class="row between"><b>Exevo Pan PRO</b><span class="epCount">${available} / ${rows.length} wycen</span></div>
    ${syncFeedback?`<p role="status" class="epResult ${syncFeedback.error?"warn":"good"}">${esc(syncFeedback.text)}</p>`:""}
    <a class="btn primary" href="${esc(exevoListPage(1))}" ${outside}>Otwórz listę Exevo PRO</a>
    <button data-ep-copy>Skopiuj kod zakładki v3.1</button>
    <p id="ep-copy-status" role="status"></p>
    <details class="fold epSetup"><summary>Zakładka synchronizacji · wersja 3.1</summary>
      <p>Zaktualizuj kod do wersji 3.1. Uruchom zakładkę raz na całej liście: sama przewinie karty, poczeka na ceny, przejdzie strony (maks. 30 stron / 200 aukcji) i wróci do panelu.</p>
      <ol><li>Jeśli nie masz zakładki, dodaj tę stronę do zakładek Safari z nazwą „Sync Exevo”.</li><li>Edytuj dodaną zakładkę i podmień całe pole adresu na skopiowany kod.</li><li>Otwórz listę Exevo PRO powyżej, zaloguj się i wybierz język angielski.</li><li>Na liście uruchom „Sync Exevo” tylko raz. Nie musisz otwierać poszczególnych aukcji. Poczekaj w aktywnym Safari, aż panel otworzy się sam.</li></ol>
      <details><summary>Pokaż kod (ręczne kopiowanie)</summary><textarea data-ep-code readonly rows="3">${esc(bookmarkCode())}</textarea></details>
      <p>Używaj tego samego Safari do wycen i dashboardu. Zapis cen jest lokalny. Synchronizacja działa po uruchomieniu zakładki, bez pracy w tle.</p>
    </details>
  </section>`;
}


function bulkForm() {
  const pages=Array.from({length:Math.max(1,Math.ceil(baseRows().length/10))},(_,i)=>
    `<a href="${exevoListPage(i+1)}" ${outside}>Strona ${i+1} ↗</a>`).join(" ");
  return `<details class="qImport"><summary>Import z Exevo Pan</summary>
    <p>Jeśli widzisz kwoty w Exevo Pan, skopiuj tekst kart z angielskiej wersji listy i wklej poniżej. Panel dopasuje postacie po nazwie i levelu. Przed zapisem sprawdź wyniki.</p>
    <div class="qLinks">${pages}</div>
    <form data-bulk="exevo">
      <label>Tekst z listy aukcji<textarea rows="3" maxlength="160000" placeholder="Wklej karty z polem Estimated price"></textarea></label>
      <div role="status"></div>
      <button class="primary" type="submit" disabled>Zapisz wyceny lokalnie</button>
    </form></details>`;
}
function exevoMatches(text,rows) {
  const found=new Map(), skip=new Set();
  const lines=text.split(/\r?\n/).map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean);
  let current=null;
  for(let i=0;i<lines.length;i++) {
    const level=lines[i].match(/^Level (\d+) [-–] (.*)$/i);
    if(level) {
      const name=lines[i-1]==="Go to character page"?lines[i-2]:lines[i-1];
      const candidates=rows.filter(a=>a.name===name && a.level===+level[1]);
      current=/^(?:Elite )?Knight$/i.test(level[2]) && candidates.length===1 ? candidates[0] : null;
      continue;
    }
    const label=lines[i].match(/^Estimated price:\s*(.*)$/i);
    if(!current || !label) continue;
    const a=current;
    current=null;
    const raw=(label[1]||lines[i+1]||"").replace(/^Tibia Coin\s+/,"");
    const amount=parsePortalTC(raw);
    const q=quote(a,"exevo");
    if(!amount || (q.tc && !q.saved)) continue;
    if(found.has(a.id) && found.get(a.id).amount!==amount) skip.add(a.id);
    found.set(a.id,{a,amount});
  }
  return [...found.values()].filter(x=>!skip.has(x.a.id));
}
view.addEventListener("input",e=>{
  const form=e.target.form;
  if(!form?.dataset.bulk) return;
  const matches=exevoMatches(e.target.value,allWeapons());
  $('button',form).disabled=!matches.length;
  $('[role="status"]',form).innerHTML=matches.length?
    matches.map(({a,amount})=>`<div class="row between"><span>${esc(a.name)} · ${Number(a.level)}</span><b>${coins(amount)}</b></div>`).join(""):
    "Brak pasujących kwot. Sprawdź język strony i czy widać liczby przy Estimated price.";
});
function persistQuotes(next,error) {
  try { localStorage.setItem("bh.portalPrices",JSON.stringify(next)); }
  catch {error.textContent="Przeglądarka zablokowała zapis.";return;}
  for(const key of Object.keys(imported)) delete imported[key];
  Object.assign(imported,next);
  render();
}


view.addEventListener("submit",e=>{
  const form=e.target;
  if(form.dataset.bulk) {
    e.preventDefault();
    const matches=exevoMatches($('textarea',form).value,allWeapons());
    if(!matches.length) return;
    const next={...imported};
    for(const {a,amount} of matches)
      next[quoteKey(a,"exevo")]={tc:amount,name:a.name,at:new Date().toISOString(),end:a.end_utc};
    persistQuotes(next,$('[role="status"]',form));
    return;
  }
  if(!form.dataset.prices) return;
  e.preventDefault();
  const a=find(Number(form.dataset.prices));
  const error=$('[role="status"]',form);
  if(!a){error.textContent="Aukcja jest już nieaktywna.";return;}
  const next={...imported};
  for (const field of form.querySelectorAll("input[data-price]")) {
    const key=quoteKey(a,field.dataset.price);
    if(!field.value.trim()){delete next[key];continue;}
    const amount=parsePortalTC(field.value);
    if(!amount){error.textContent="Wklej jedną pełną kwotę w TC, np. 12 500.";field.focus();return;}
    if(next[key]?.tc!==amount) next[key]={tc:amount,name:a.name,at:new Date().toISOString(),end:a.end_utc};
  }
  persistQuotes(next,error);
});
for(const [key,q] of Object.entries(imported)) {
  if(!(Date.parse(q?.end)>Date.now())) delete imported[key];
}
save_("portalPrices",imported);


function card(a) {
  const tone = verdict(a)[0];
  return `<article class="card listing tone-${tone}" data-aid="${Number(a.id)}">
    <div class="head"><div class="who">
      <a class="name" href="#a/${Number(a.id)}">${esc(a.name)}</a>
      <div class="sub">${Number(a.level)} lvl · ${esc(a.world)} · ocena ${Math.round(a.score)}/100</div></div>
      ${starButton(a.id)}</div>
    <div class="endRow"><span>Koniec za ${endsIn(a)}</span><span>${when(a.end_utc)}</span></div>
    ${decision(a)}
    ${forecast(a)}
    ${uncertain(a) ? `<p class="doubtLine">Podobne postacie sprzedawały się typowo za ${coins(a.similar.median)}. Nasza wycena może być zawyżona.</p>` : ""}
    ${worth(a)}
    ${mainStats(a)}
      ${perks(a)}
    ${costLine(a)}
    ${portals(a)}
    ${flags(a)}
    <div class="actions">${compareButton(a.id)}<a class="btn details" href="#a/${Number(a.id)}">Szczegóły</a></div>
  </article>`;
}

function compact(a) {
  const skill=(label,n)=>`<span>${label} <b>${n==null?"–":tc(n)}</b></span>`;
  const fee=a.transfer==="NIE"?"Transfer niedostępny":a.transfer_kind==="home"?"Na miejscu":
    a.extra_cost==null?"Koszt nieznany":`${kind(a)} +${coins(a.extra_cost)}`;
  return `<article class="compact tone-${verdict(a)[0]}" data-aid="${Number(a.id)}">
    <a class="shortRow" href="#a/${Number(a.id)}">
      <span class="person"><strong>${esc(a.name)}</strong><small>${Number(a.level)} lvl · ${esc(a.world)} · ${priceStamp(a).toLowerCase()}</small></span>
      <span class="shortStats">${skill(skillName(weaponOf(a)),skillOf(a))}${skill("Charm",a.charm)}${skill("Boss",a.boss)}</span>
      <span class="shortCost"><small>${priceType(a)}</small><strong>${coins(a.bid)}</strong></span>
      <span class="shortLimit"><small>Okazja do</small><strong>${coins(bidLimit(a))}</strong></span>
      <span class="shortTime"><small>Koniec za</small>${endsIn(a)}</span>
      <span class="shortVerdict">${statusLine(a)}${marketLimit(a)==null?"":`<small>Rynek do <b>${coins(marketLimit(a))}</b></small>`}</span>
      <span class="shortTotal"><small>${fee}</small>${a.transfer==="NIE"?"":`<span>Razem <b>${overall(a)}</b></span>`}</span>
    </a>${starButton(a.id)}</article>`;
}

const empty = text => `<div class="card empty">${text}</div>`;

function filterForm() {
  const f = ui.filters, field = (key, label, value) => `<label>${label}<input type="number" inputmode="numeric" min="${key===weapon()?skillMin():0}" data-filter="${key}" value="${esc(value ?? "")}" placeholder="${key===weapon()?skillMin()+"+":"dowolnie"}"></label>`;
  const check = (key,label) => `<label class="check"><input type="checkbox" data-filter="${key}" ${f[key] ? "checked" : ""}>${label}</label>`;
  return `<div class="form"><label>Postać lub świat<input type="search" data-filter="name" placeholder="Szukaj" value="${esc(f.name||"")}"></label>
    ${field("budget", "Budżet z transferem (TC)", budget())}${field("levelMin", "Level od", f.levelMin)}
    ${field("levelMax", "Level do", f.levelMax)}${field(weapon(), skillName()+" min.", f[weapon()])}${field("charm", "Charm min.", f.charm)}
    ${field("boss", "Boss points min.", f.boss)}
    ${check("transfer","Znany koszt i zgodne światy")}${check("unknown","Tylko bez terminu transferu")}
    ${check("quests","Brak Soul War lub Primal na liście ukończonych")}</div>
    <div class="row wrap"><button data-reset>Usuń filtry i budżet</button><button data-apply class="primary">Pokaż wyniki</button></div>`;
}

// Trzy grupy w domyślnym widoku: najpierw to, na co warto patrzeć.
function group(a) {
  const tone = verdict(a)[0];
  if (tone === "no") return "over";
  if (tone === "fair") return "fair";
  return tone==="yes" ? "worth" : "check";
}
const GROUPS = [["worth", "Warto licytować", "Okazja: cena mieści się w ostrożnym limicie."],
  ["fair", "W cenie rynkowej", "Nie okazja, ale cena nie przekracza typowej wartości."],
  ["check", "Do sprawdzenia", "Cena na granicy, niepewna wycena lub niepełne dane."],
  ["over", "Poza limitem", "Przekroczony limit, budżet lub niedostępny transfer."]];

// Zdarzenia obejmują aktywne EK. Godzina to odczyt, nie chwila licytacji.
const activity={kind:"all",hours:24,scope:"all"};
function movements(rows,hours,now=Date.now()){
  const start=now-hours*3600000,events=[];
  for(const a of rows){
    if(!(Date.parse(a.end_utc)>now)) continue;
    let previous=null;
    const history=(a.bid_history||[]).filter(h=>h && ["Minimum Bid","Current Bid"].includes(h.type) &&
      priceNumber(h.bid) && Number.isFinite(Date.parse(h.t))).slice().sort((x,y)=>Date.parse(x.t)-Date.parse(y.t));
    const first=Date.parse(a.first_seen);
    if(first>=start&&first<=now) events.push({a,time:first,kind:"new",bid:history[0]?.bid??null,type:history[0]?.type});
    for(const h of history){
      const time=Date.parse(h.t);
      if(previous && time>=start && time<=now){
        const opening=previous.type==="Minimum Bid" && h.type==="Current Bid";
        const delta=h.bid-previous.bid;
        if(opening||delta!==0) events.push({a,time,kind:"bid",opening,delta,from:previous.bid,bid:h.bid,type:h.type});
      }
      previous=h;
    }
  }
  return events.sort((x,y)=>y.time-x.time || x.a.name.localeCompare(y.a.name,"pl"));
}
// Personal criteria are soft preferences. They do not train the model or alter a price.
const EK_DEFAULT={min:800,max:900,sword:123,axe:123,charm:10000,boss:0};
const radar={tab:"top", profile:{...EK_DEFAULT,...load_("ek",{})}, all:false, only:false};
const homeRadar=()=>load_("homeRadar",false)===true;
function fit(a,profile=radar.profile){
  const checks=[
    ["Level",a.level,a.level>=profile.min && a.level<=profile.max],
    [skillName(weaponOf(a)),skillOf(a),skillOf(a)>=profile[weaponOf(a)]],
    ["Charm",a.charm,a.charm>=profile.charm],
    ["Boss",a.boss,profile.boss>0?a.boss>=profile.boss:null]
  ];
  const passed=checks.filter(i=>i[2]===true).length, required=checks.filter(i=>i[2]!==null).length;
  return {checks,passed,required,match:passed===required};
}
function fitOrder(a,b){
  return fit(b).passed-fit(a).passed || (b.boss??-1)-(a.boss??-1) ||
    (skillOf(b)??-1)-(skillOf(a)??-1) || (b.charm??-1)-(a.charm??-1) || SORTS.end[1](a,b);
}
function profileForm(){
  const p=radar.profile;
  const field=(k,title,max,min=0)=>`<label>${title}<input type="number" inputmode="numeric" name="${k}" min="${min}" max="${max}" required value="${Number(p[k])}"></label>`;
  return `<form id="ekPrefs">
    <div class="form">${field("min","Level od",5000,1)}${field("max","Level do",5000,1)}
    ${field(weapon(),skillName()+" od",200,skillMin())}${field("charm","Charm od",1000000)}${field("boss","Boss od (0 = dowolnie)",1000000)}
    <label>Budżet z transferem (TC)<input type="number" name="budget" inputmode="numeric" min="1" max="9999999" placeholder="Bez limitu" value="${budget()??""}"></label></div>
    <p class="hint">Mój EK pokazuje liczbę spełnionych kryteriów. Przy remisie wyżej jest postać z większą liczbą boss points. Budżet i tryb transferu są wspólne z rankingiem.</p>
    <p class="hint">Skaner obejmuje lvl ${tc(DATA.criteria.level_from)}–${tc(DATA.criteria.level_to)}, ${skillName()} ${tc(skillMin())}+.</p>
    <p data-pref-error class="bad small" role="alert"></p>
    <div class="row wrap"><button type="submit" class="primary">Zapisz profil</button><button type="button" data-ek-reset>Przywróć kryteria</button></div></form>`;
}
function fitGrid(a){
  const info=fit(a);
  return `<div class="fitGrid">${info.checks.map(([k,v,ok])=>
    `<div><span>${k}</span><b class="${ok===false?"miss":""}">${v==null?"–":tc(v)}${ok===false&&v!=null?'<small aria-label="poza kryterium"> *</small>':""}</b></div>`).join("")}</div>`;
}
function questOpportunity(a){
  const names=["Soul War","Primal Ordeal"];
  const absent=names.filter(q=>questState(a,q)==="Brak na liście");
  const unknown=names.filter(q=>questState(a,q)==="Brak danych");
  const label=xs=>xs.map(q=>q.replace(" Ordeal","")).join(" i ");
  return [absent.length?label(absent)+" poza listą · sprawdź nagrodę":"",
    unknown.length?label(unknown)+" · brak danych":""].filter(Boolean).join(" / ");
}
function personalDetail(a){
  const f=fit(a);
  const missing=f.checks.filter(row=>row[2]===false).map(row=>row[0].toLowerCase());
  return `<section class="card myMatch"><div class="matchHead"><h3>Mój EK · ${f.passed}/${f.required}</h3><a href="#radar">Radar</a></div>
    ${fitGrid(a)}
    <p class="hint">${missing.length?"Poza preferencjami lub brak danych · "+missing.join(", "):"Spełnia wybrane kryteria postaci."}</p>
    <p class="hint">${questOpportunity(a)||"Soul War i Primal są na liście ukończonych."}</p></section>`;
}
function radarSets(now=Date.now()){
  const rows=live().filter(a=>budget()==null || (total(a)!=null && total(a)<=budget()));
  const clean=rows.filter(a=>a.transfer==="TAK" && a.extra_cost!=null && a.bid!=null);
  const matching=clean.filter(a=>fit(a).match);
  const scope=radar.only?matching:rows;
  const rank={worth:0,fair:1,check:2,over:3};
  const picks=(radar.only?matching.slice():clean.filter(a=>group(a)!=="over"))
    .sort((a,b)=>rank[group(a)]-rank[group(b)] || fitOrder(a,b));
  const ending=scope.filter(a=>Date.parse(a.end_utc)-now<=21600000).sort(SORTS.end[1]);
  const fresh=scope.filter(a=>Date.parse(a.first_seen)>=now-86400000 && Date.parse(a.first_seen)<=now)
    .sort((a,b)=>Date.parse(b.first_seen)-Date.parse(a.first_seen));
  const moves=movements(scope,24,now).filter(e=>e.kind==="bid").sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||b.time-a.time);
  return {top:picks,ending,fresh,moves,matching:matching.sort(fitOrder)};
}
function radarCard(a){
  const f=fit(a),tone=verdict(a)[0],quest=questOpportunity(a);
  const route=routeText(a), label=a.transfer==="TAK"?"Razem":"Koszt";
  const stat=(l,v,cls="")=>`<div class="${cls}"><small>${l}</small><b>${coins(v)}</b></div>`;
  return `<article class="card radarCard tone-${tone}" data-aid="${Number(a.id)}">
    <div class="head"><div class="who"><a class="name" href="#a/${a.id}">${esc(a.name)}</a>
      <div class="sub">${esc(a.world)} · Mój EK ${f.passed}/${f.required}</div></div>
      <div class="rEnd"><small>Koniec za</small>${endsIn(a)}</div>${starButton(a.id)}</div>
    ${fitGrid(a)}
    <div class="rCosts">${stat(priceType(a),a.bid)}${stat(label,total(a))}${stat("Limit bidu",bidLimit(a),"rLimit")}</div>
    <div class="rRoute">${route} · ${priceStamp(a).toLowerCase()}</div>
    <div class="rAlert">${statusLine(a)}<a href="#a/${a.id}" aria-label="Szczegóły ${esc(a.name)}">Szczegóły ›</a></div>
    ${quest?`<p class="rQuest">${quest}</p>`:""}
  </article>`;
}
function radarView(){
  const sets=radarSets(), p=radar.profile;
  const labels={top:"Kandydaci",ending:"Do 6 h",fresh:"Nowe 24 h",moves:"Bidy 24 h"};
  const titles={top:"Najlepsze w limicie lub w cenie rynkowej",ending:"Najbliższy koniec",fresh:"Nowe w skanerze",moves:"Największe zmiany bidów"};
  const tab=radar.tab, all=sets[tab], shown=all.slice(0,radar.all?all.length:tab==="top"?3:12);
  const n=tab==="top"?shown.filter(a=>group(a)==="worth").length:0;
  const link=(name,id)=>`<button data-radar="${id}" class="metric" aria-pressed="${tab===id}"><span>${name}</span><b>${sets[id].length}</b></button>`;
  const tabHead=tab==="top"?(radar.all?"Kandydaci":"Top "+Math.min(3,all.length))+" · "+n+" "+(n===1?"okazja":n%10>=2&&n%10<=4&&!(n%100>=12&&n%100<=14)?"okazje":"okazji"):titles[tab];
  return `<section class="controls">
    <div class="metrics four" aria-label="Widok radaru">${Object.entries(labels).map(([k,v])=>link(v,k)).join("")}</div>
    ${rankingViews()}</section>
    <section class="radar">
    <details class="card fold radarPrefs"><summary><div>Mój EK <small>${p.min}–${p.max} lvl · ${skillName()} ${p[weapon()]}+ · ${tc(p.charm)} CP${p.boss?" · "+tc(p.boss)+" BP":""}</small></div><span>${budget()==null?"Bez limitu":coins(budget())}</span></summary>
      ${profileForm()}${priceMode()}
      <label class="check"><input type="checkbox" data-home-radar ${homeRadar()?"checked":""}>Otwieraj Radar na start</label>
    </details>
    <div class="radarTools"><label class="check"><input type="checkbox" data-fit-only ${radar.only?"checked":""}>Tylko pełne dopasowanie (${sets.matching.length})</label>
      <span class="dim small">${ui.wait?"Mogę poczekać":"Po zakupie"}</span></div>
    <h2>${all.length?tabHead:labels[tab]}</h2>
    ${tab==="top"?`<p class="hint">${radar.only?"Pełne dopasowanie obejmuje też drogie aukcje.":"Najpierw okazje. * oznacza wynik poza profilem."}</p>`:""}
    ${shown.length?tab==="moves"?shown.map(movement).join(""):`<div class="grid radarGrid">${shown.map(radarCard).join("")}</div>`:empty("Brak wyników w tym widoku. <a href='#ranking'>Zobacz ranking</a>")}
    ${all.length>(tab==="top"?3:12)?`<button class="rMore" data-radar-more>${radar.all?"Zwiń":"Pokaż wszystkie ("+all.length+")"}</button>`:""}
    <p class="hint">Radar korzysta z całego skanu i Twojego budżetu. Pozostałe filtry rankingu nie ograniczają tego widoku.</p>
    </section>`;
}

function rankingViews(){
  const prices=location.hash==="#wyceny",changes=location.hash==="#zmiany",onRadar=location.hash==="#radar";
  const style=(id,label,icon)=>`<button data-layout="${id}" aria-pressed="${!onRadar && !prices && !changes && ui.compact===(id==="list")}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${label}</span></button>`;
  const link=(hash,label,icon,on)=>`<a href="#${hash}" class="pricesLink ${on?"selected":""}" ${on?'aria-current="page"':""}><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${label}</a>`;
  return `<div class="toolbar"><div class="layout" role="group" aria-label="Widok rankingu">
    ${link("radar","Radar",'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 12 20 4"/>',onRadar)}
    ${style("cards","Karty",'<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>')}
    ${style("list","Lista",'<path d="M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12"/>')}
    ${link("wyceny","Wyceny",'<path d="M4 20V10m8 10V4m8 16v-7"/>',prices)}
    ${link("zmiany","Zmiany",'<path d="M3 11a9 9 0 1 1 2.8 7M3 5v6h6M12 7v5l3 2"/>',changes)}
    </div></div>`;
}
function movement(e){
  const a=e.a, change=e.kind==="bid";
  const label=!change?"Nowa w skanerze":e.opening?"Pierwszy bid":e.type==="Minimum Bid"?"Zmiana minimum":"Zmiana bidu";
  const price=e.opening && e.delta===0?`<strong>${coins(e.bid)}</strong> <span class="was">za minimum</span>`:change?`<span class="was">${tc(e.from)} <span aria-hidden="true">→</span></span> <strong>${coins(e.bid)}</strong>`:
    e.bid==null?"":`<span class="was">${e.type==="Current Bid"?"Bid":"Minimum"}</span> <strong>${coins(e.bid)}</strong>`;
  const delta=change&&e.delta!==0?`<b class="moveDelta">${signed(e.delta)} TC</b>`:"";
  return `<article class="movement" data-aid="${Number(a.id)}" data-event="${e.time}">
    <a href="#a/${Number(a.id)}">
      <span class="moveTop"><time datetime="${new Date(e.time).toISOString()}">${scanTime(e.time)}</time><span class="${change?"bidKind":"newKind"}">${label}</span></span>
      <span class="moveWho"><strong>${esc(a.name)}</strong><small>${Number(a.level)} lvl · ${esc(a.world)}</small></span>
      <span class="movePrice"><span>${price}</span>${delta}</span>
    </a>${starButton(a.id)}</article>`;
}
function changesView(){
  const ids=watched();
  const rows=live().filter(a=>activity.scope==="watch"?ids.has(a.id):activity.scope==="filtered"?matches(a):true);
  const items=movements(rows,activity.hours);
  const shown=items.filter(e=>activity.kind==="all"||e.kind===activity.kind);
  const metric=(kind,label)=>`<button class="metric" data-activity="${kind}" aria-pressed="${kind===activity.kind}"><span>${label}</span><b>${items.filter(e=>kind==="all"||e.kind===kind).length}</b></button>`;
  const opt=(key,label)=>`<option value="${key}" ${key===activity.scope?"selected":""}>${label}</option>`;
  let date="";
  const timeline=shown.map(e=>{
    const stamp=day(e.time);
    const heading=stamp!==date?`<h3 class="moveDay">${stamp===day(Date.now())?"Dzisiaj":stamp}</h3>`:"";
    date=stamp;
    return heading+movement(e);
  }).join("");
  return `<section class="controls">
    <div class="metrics" role="group" aria-label="Rodzaj zdarzenia">${metric("all","Wszystkie")}${metric("bid","Bidy")}${metric("new","Nowe EK")}</div>
    ${rankingViews()}
    </section>
    <section class="changes">
      <div class="moveTools">
        <select data-activity-scope aria-label="Zakres aukcji">${opt("all","Wszystkie EK")}${opt("filtered","Filtry rankingu")}${opt("watch","Obserwowane")}</select>
        <div class="seg" role="group" aria-label="Okres">
          ${[24,168].map(h=>`<button data-window="${h}" aria-pressed="${activity.hours===h}">${h===24?"24 h":"7 dni"}</button>`).join("")}
        </div>
      </div>
      <p class="hint">Aktywne aukcje · godziny odczytu skanera</p>
      ${timeline||empty(activity.scope==="watch"&&!ids.size?"Dodaj aukcję do obserwowanych, stukając gwiazdkę w rankingu.":"Brak zmian dla wybranego okresu i filtrów.")}
    </section>`;
}

function ranking() {
  const prices=location.hash==='#wyceny';
  const all=live(), filtered=all.filter(a=>matches(a,true));
  const slices={all:()=>true, below:a=>group(a)==="worth", ending:soon, express:canWait};
  const slice=Object.keys(slices).find(k=>k!=="all" && ui.filters[k]) || "all";
  const shown=filtered.filter(slices[slice]).sort((SORTS[ui.sort] || SORTS.score)[1]);
  shown.sort((a,b)=>(a.transfer==="NIE")-(b.transfer==="NIE"));
  const options=Object.entries(SORTS).map(([k,[label]])=>`<option value="${k}" ${k===ui.sort?"selected":""}>${k==="sword"?skillName():label}</option>`).join("");
  const toggle=(id,label)=>`<button data-quick="${id}" aria-pressed="${!!ui.filters[id]}">${label}</button>`;
  const n=Object.entries(ui.filters).filter(([k,v])=>!(k in slices) && !k.startsWith(weapon()==="axe"?"sword":"axe") && k!=="budget" && v!=="" && v!==false && v!=null).length;
  const kpi=(id,label)=>`<button class="metric" data-slice="${id}" aria-pressed="${id===slice}"><span>${label}</span><b>${filtered.filter(slices[id]).length}${id==="all"&&filtered.length!==all.length?`<small> / ${all.length}</small>`:""}</b></button>`;
  const grid=rows=>prices?quoteRows(rows):`<div class="${ui.compact?"shortList":"grid"}">${rows.map(ui.compact?compact:card).join("")}</div>`;
  const split=!prices && ui.sort==="score";
  const groups=split?GROUPS.map(([id,title,note])=>{
    const rows=shown.filter(a=>group(a)===id);
    if(!rows.length) return "";
    // Za drogie nie zasługują na pełną kartę: krótki wiersz wystarcza, żeby je przejrzeć.
    const body=id==="over"?`<div class="shortList">${rows.map(compact).join("")}</div>`:grid(rows);
    return `<h2 class="group ${id}">${title} <span>${rows.length}</span></h2><p class="groupNote">${note}</p>${body}`;
  }).join(""):"";
  const known=all.filter(a=>a.transfer==="TAK" && a.extra_cost!=null).length;
  const express=filtered.filter(canWait).length;
  return `<section class="controls">
    <div class="metrics ${express?"four":""}" role="group" aria-label="Wybierz grupę aukcji">${kpi("all",n||budget()!=null?"Po filtrach":"Wszystkie")}${kpi("below","Okazje")}${kpi("ending","Do 24 h")}${express?kpi("express",ui.wait?"Czekanie":"Express"):""}</div>
    ${rankingViews()}
    <details class="card" ${load_("open",false)?"open":""} id="filters"><summary>Filtry i sortowanie${n?" ("+n+")":""}<span>${budget()===null?"Bez limitu TC":coins(budget())}</span></summary>
      <label class="sortField">Kolejność<select aria-label="Sortowanie" data-sort>${options}</select></label>
      <div class="quick">${toggle("preferred","800+ lvl")}${toggle(weapon()+"124",skillName()+" 124+")}${toggle("charms10","10k+ charm")}${toggle("quests","SW / Primal poza listą")}${toggle("regular","Bez Expressu")}</div>
      ${presetPanel("ek")}
      ${prices?"":priceMode()}
      ${filterForm()}
    ${n || budget()!=null ? `<div class="filterNote"><span>Po filtrach ${filtered.length} z ${all.length}</span>${n?'<button data-clean>Usuń filtry</button>':""}${budget()!=null?'<button data-forget>Usuń budżet</button>':""}</div>`:""}
    </details></section>
    ${prices?quoteIntro():""}
    ${slice==="express"?'<p class="hint beforeList">Aukcje wymagające Expressu przy transferze od razu po zakupie.</p>':""}
    ${split && shown.length && !shown.some(a=>group(a)==="worth")?'<p class="nothing">Brak okazji dla tego wyboru.</p>':""}
    ${split?groups:shown.length?grid(shown):""}
    ${shown.length?"":empty(all.length?`Brak aukcji dla tego wyboru. <button data-clean>Pokaż wszystkie${budget()!=null?" w budżecie":""}</button>`:"Brak aktywnych aukcji w tym skanie.")}
    <details class="card info fold"><summary>Jak czytać ten panel?</summary>
      <p>Filtr <b>Okazje</b> pokazuje wyłącznie aukcje z dodatnim zapasem, aktualnym odczytem i co najmniej średnim oparciem w danych, bez ostrzeżenia o zawyżonej wycenie.</p>
      <p><b>Okazja do</b> to dolna granica naszej wyceny po odjęciu zapasu bezpieczeństwa i transferu. Liczymy ją od niższej z dwóch wartości: na świecie docelowym i na obecnym świecie postaci. Ograniczamy ją też do kwoty rynkowej i budżetu po transferze.</p>
      <p><b>Rynkowo do</b> to typowa cena po odjęciu transferu: niższa z dwóch kwot, szacunku modelu i mediany podobnych sprzedaży (level, ${skillName()}, charm) z ostatnich 45, 90 lub 180 dni archiwum. Same podobne sprzedaże z różnych światów częściej prowadziły do przepłacenia. Budżet ogranicza tylko Twój limit. Kwota rynkowa pozostaje niezależna.</p>
      <p>W ostatniej godzinie wymagamy ceny sprzed maksymalnie 30 min, do 6 godzin przed końcem do 90 min, wcześniej do 4 godzin. Po 90 min bez skanu zatrzymujemy oznaczanie okazji. Zapas pokazuje różnicę między limitem bidu a widoczną ceną.</p>
      <p>Na pasku zielone pole to okazja, żółte cena rynkowa, a kropka to cena teraz. „Niepewny” zapas oznacza, że nasza wycena jest ponad 15% wyższa od cen podobnych sprzedanych postaci. <a href="#market">Sprawdzian wyceny jest w zakładce Rynek</a>.</p>
      <p>Do kosztu wliczam transfer po zakończeniu aukcji. „Mogę poczekać” liczy zwykły transfer po odblokowaniu. „Bez Expressu” pokazuje postacie, które można przenieść po zakupie bez dopłaty, oraz te na miejscu.</p>
      <p>EK ${Number(DATA.criteria.level_from)}–${Number(DATA.criteria.level_to)} · ${skillName()} ${tc(skillMin())}+. Potwierdzony koszt i zgodne światy dla ${known} z ${all.length} aukcji. Wycena dla ${all.filter(a=>a.value!=null).length}.</p>
      <p>Bidy · <a href="https://exivatrade.com/" rel="noopener" target="_blank">Exiva Trade</a> · Opisy · <a href="https://tibia-wiki.com/en/CharacterBazaar" rel="noopener" target="_blank">Tibia-Wiki</a> · Światy · TibiaData</p>
    </details>`;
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
    + line("Transfer", routeText(a)) + line("Łącznie z transferem", overall(a));
  if (a.value === null) return out + `<p class="warn" style="margin-top:10px">Brak wyceny: ${esc(a.reason)}</p>`;
  const margin = DATA.safety_margin[a.confidence] ?? 0;
  return out + line(`Wartość na ${esc(a.world)}`, `${tc(a.value)} TC`) + line("Przedział", `${tc(a.value_low)} – ${tc(a.value_high)} TC`)
    + (a.value_target == null ? "" : line("Wartość po przeniesieniu (" + esc(DATA.criteria?.target_world || "Celesta") + ")", `${tc(a.value_target)} TC`)
      + `<p class="small dim">Limit i różnica liczą się od niższej z tych dwóch wartości.</p>`)
    + line("Różnica po kosztach", gapText(a)) + line("Zapas bezpieczeństwa", `${Math.round(margin * 100)}%`)
    + line("Limit z wyceny po odjęciu transferu", a.max_bid === null ? "brak danych lub transferu" : `${tc(a.max_bid)} TC`)
    + (offerCap(a)==null?"":line("Limit z budżetu po transferze",coins(offerCap(a))))
    + (a.market_bid == null ? "" : (a.similar ? line(`Mediana ${tc(a.similar.n)} podobnych sprzedaży z ${tc(a.similar.days)} dni (różne światy)`, coins(a.similar.median)) : "")
      + line("Rynkowo: niższa kwota (model lub podobne) minus transfer", coins(a.market_bid)))
    + line("Twój limit po wszystkich ograniczeniach", coins(bidLimit(a)))
    + line("Z wyceny po prowizji i opłacie za sprzedaż", `${tc(a.resale_breakeven)} TC`)
    + `<p class="small dim" style="margin-top:8px">${esc(a.reason)}</p>`;
}

function salesTable(sales, w=weapon()) {
  if (!sales?.length) return `<p class="dim">Brak.</p>`;
  return `<div class="scroll"><table><tr><th>Postać</th><th>Cena TC</th><th>Lvl</th><th>${skillName(w)}</th><th>Charm</th><th>Boss</th><th>Greater</th><th>Świat</th><th>Data</th></tr>
    ${sales.map(s => `<tr><td class="who">${esc(s.name)}</td><td><b>${tc(s.price)}</b></td><td>${Number(s.level)}</td><td>${tc(s[w])}</td><td>${tc(s.charm)}</td><td>${tc(s.boss)}</td><td>${tc(s.greater_gems)}</td><td>${esc(s.world||"–")}</td><td>${day(s.end)}</td></tr>`).join("")}</table></div>`;
}

function detail(id) {
  const a = find(id);
  if (!a) return empty(`Tej aukcji nie ma wśród trwających. <a href="#ranking">Wróć do rankingu</a>`);
  const stat = (k, v) => `<div><small>${k}</small><b>${v}</b></div>`;
  const weights = DATA.score_weights, sum = Object.values(weights).filter(v => typeof v === "number").reduce((x, y) => x + y, 0);
  const score = Object.entries(PARTS).filter(([key]) => key in weights).map(([key, label]) => {
    const got = a.parts[key==="sword"?weaponOf(a):key], max = 100 * weights[key] / sum;
    return `<div class="wf"><span>${key==="sword"?skillName(weaponOf(a)):label}</span><div class="track"><div class="bar" style="left:0;width:${got === undefined ? 0 : 100 * got / max}%;background:var(--blue)"></div></div>
      <span class="v">${got === undefined ? "brak" : `${got} / ${Math.round(max)}`}</span></div>`;
  }).join("");
  const list = (title, items) => items?.length ? `<p style="margin-top:8px"><span class="dim">${title}:</span> ${items.map(esc).join(", ")}</p>` : "";
  const fold = (title, body) => `<details class="card fold"><summary>${title}</summary>${body}</details>`;
  return `<p class="return"><a href="#${ui.returnTo}">‹ ${({ranking:"Ranking",radar:"Radar",wyceny:"Wyceny",zmiany:"Zmiany",compare:"Porównanie",watch:"Obserwowane"})[ui.returnTo]}</a></p>
    <div class="card heroDetail listing tone-${verdict(a)[0]}">
      <div class="head">${ring(a.score)}<div class="who"><h2>${esc(a.name)}</h2>
        <div class="sub">${esc(a.vocation)} · ${Number(a.level)} lvl · ${esc(a.world)}</div></div>${starButton(a.id)}</div>
      <div class="endRow"><span>Koniec za ${endsIn(a)}</span><span>${when(a.end_utc)}</span></div>
      ${decision(a)}
      ${verdict(a)[0]==="yes" && a.score<policy().min_score?`<p class="hint">Ocena ${Number(a.score)} pkt. Discord powiadamia o nowych okazjach od ${tc(policy().min_score)} pkt. Zmiany bidów są osobno.</p>`:""}
      ${forecast(a)}
      ${worth(a)}
      ${mainStats(a)}
      ${perks(a)}
      ${costLine(a)}
      ${flags(a)}
      <p class="hint">${a.bid_type==="Current Bid"?"Ostatni odczyt bidu":"Minimum ofertowe bez zarejestrowanego bidu"} · ${when(a.source_at)}. Cena może wzrosnąć.</p>
      <div class="actions">${compareButton(a.id)}<a class="btn primary" href="${auctionUrl(a.id)}" target="_blank" rel="noopener">Otwórz na tibia.com</a></div></div>
    ${personalDetail(a)}
    ${canWait(a)?priceMode():""}
    ${similarInfo(a) ? `<div class="card">${similarInfo(a)}</div>` : ""}
    ${quoteDetail(a)}
    ${routeBlock(a)}
    ${fold("Jak powstał limit", money(a))}
    ${fold("Z czego składa się wycena", structure(a))}
    ${fold("Ocena " + Math.round(a.score) + " na 100", score + `<p class="hint">Pokrycie danych w punktacji · ${tc(a.data_pct)}%. Wycena jest orientacyjna.</p>`)}
    ${fold("Postać w szczegółach", `<div class="nums">
      ${stat(skillName(weaponOf(a)), tc(skillOf(a)))}${stat("Magic / shielding", `${esc(a.magic ?? "?")} / ${esc(a.shielding ?? "?")}`)}
      ${stat("Charm points", tc(a.charm))}${stat("Boss points", tc(a.boss))}
      ${stat("Gemy (greater)", `${esc(a.gems ?? "?")} (${esc(a.greater_gems ?? "?")})`)}${stat("Mastery / proficiencies", `${esc(a.mastery ?? "?")} / ${esc(a.proficiencies ?? "?")}`)}
      ${stat("Ukończone quest lines", esc(a.quests ?? "?"))}${stat("Outfity / mounty", `${esc(a.outfits ?? "?")} / ${esc(a.mounts ?? "?")}`)}
      ${stat("Soul War", questState(a,"Soul War"))}${stat("Primal Ordeal", questState(a,"Primal Ordeal"))}
      ${stat("Rzeczy ze store", a.store == null ? "?" : tc(a.store))}</div>
      ${a.free_quests === 2 && weaponOf(a)==="sword" ? `<p class="hint">Knighty 700+ ze swordem 120+, bez obu wpisów na liście ukończonych questów, sprzedawały się średnio ok. 6% drożej, niż wynikało z pozostałych cech (przedział 1–11%). Tej premii nie doliczam do wyceny ani limitu.</p>` : ""}
      ${list("Brak na liście ukończonych", a.missing_quests)}${list("Brak informacji o questach", a.unknown_quests)}
      ${a.braki ? `<p class="small warn">Nie odczytano: ${esc(a.braki)}</p>` : ""}`)}
    ${characterData(a)}
    <div class="card"><h3>Historia bidów</h3><div class="chart" data-chart="bids" data-id="${Number(a.id)}"></div>${historyTable(a.bid_history)}</div>
    ${fold("Podobne sprzedane postacie", salesTable(a.comps,weaponOf(a)))}
    ${a.previous_sales.length ? fold("Wcześniejsze sprzedaże tej nazwy", salesTable(a.previous_sales,weaponOf(a))) : ""}`;
}

function historyTable(history) {
  if (!history?.length) return `<p class="dim">Brak odczytów.</p>`;
  return `<div class="scroll"><table><tr><th>Odczyt skanera</th><th>Rodzaj</th><th>TC</th></tr>
    ${[...history].reverse().slice(0, 20).map(h => `<tr><td>${when(h.t)}</td><td>${h.type === "Current Bid" ? "bid" : h.type === "Winning Bid" ? "cena końcowa" : "minimum"}</td><td><b>${tc(h.bid)}</b></td></tr>`).join("")}</table></div>`;
}

const COMPARE = [
  ["Okazja do", a => bidLimit(a), null], ["Rynkowo do", a => marketLimit(a), null], ["Bid / minimum", a => a.bid, "min"], ["Zapas TC", a=>room(a), "max", signed],
  ["Po transferze", a => a.value_target ?? (a.world === DATA.criteria?.target_world ? a.value : null), "max"],
  ["Ocena", a => a.score, "max"], ["Nasz model", a => a.value, "max"],
  ...["exiva","exevo"].map(key=>[QUOTES[key], a => a, null, a => {
    const q=quote(a,key);
    return `<a href="${quoteLink(a,key)}" ${outside}>${quoteText(q,true)} ↗</a><br><small>${quoteNote(q,key,a)}</small>`;
  }]),
  ["Podobne sprzedane", a => a.similar?.median, null], ["Bez kupca przy", a => a.asking?.median, null],
  ["Limit z wyceny", a=>a.max_bid,null], ["Różnica %", a => a.gap_pct, "max", v => `${Math.round(v)}%`],
  ["Transfer TC", a => a.extra_cost, "min"], ["Razem TC", a => total(a), "min"],
  ["Rodzaj", a => kind(a), null, esc], ["Zwykły od", a => a.transfer_kind==="home" ? "Na miejscu" : a.regular_at ? plTime(a.regular_at,true) : a.transfer_kind==="regular" ? "Od razu" : null, null, esc],
  ["Limit z budżetu", a => offerCap(a), null], ["Level", a => a.level, "max"], ["Axe", a => a.axe, "max"], ["Sword", a => a.sword, "max"],
  ["Magic", a => a.magic, "max"], ["Charm", a => a.charm, "max"], ["Boss points", a => a.boss, "max"],
  ["Duże gemy", a => a.greater_gems, "max"], ["Gemy", a => a.gems, "max"], ["Mastery", a => a.mastery, "max"],
  ["Soul War",a=>questState(a,"Soul War"),null,esc], ["Primal",a=>questState(a,"Primal Ordeal"),null,esc], ["Quest lines", a => a.quests, null], ["Outfity", a => a.outfits, "max"], ["Mounty", a => a.mounts, "max"],
  ["Zgodność", a => a.transfer, null, v => esc(v)], ["Dane", a => a.confidence, null, v => esc(v)],
  ["Koniec za", a => endsIn(a), null, v => v],
];

function compare() {
  const chosen = ui.compare.map(find).filter(Boolean);
  const rest = live().filter(a => !ui.compare.includes(a.id)).sort(SORTS.score[1]);
  const picker = chosen.length < 3 && rest.length ? `<select data-add style="margin-bottom:12px"><option value="">+ dodaj postać do porównania (maks. 3)</option>
    ${rest.map(a => `<option value="${Number(a.id)}">${esc(a.name)} · ${Number(a.level)} · ${skillName(weaponOf(a))} ${tc(skillOf(a))} · ${tc(a.bid)} TC</option>`).join("")}</select>` : "";
  if (!chosen.length) return `<h2>Porównywarka</h2>${picker}${empty("Wybierz postacie z listy albo przyciskiem „+ porównaj” w rankingu.")}`;
  const rows = COMPARE.map(([label, get, better, format = tc]) => {
    const values = chosen.map(get), known = values.filter(v => typeof v === "number");
    const best = better && known.length > 1 && new Set(known).size > 1 ? Math[better](...known) : null;
    return `<tr><td>${label}</td>${values.map(v => `<td class="${v === best && best !== null ? "best" : ""}">${v === null || v === undefined ? "–" : format(v)}</td>`).join("")}</tr>`;
  }).join("");
  return `<h2>Porównywarka</h2>${priceMode()}${picker}<div class="card scroll compareBox"><table class="compare"><tr><th></th>
    ${chosen.map(a => `<th><a href="#a/${Number(a.id)}">${esc(a.name)}</a><br><button data-compare="${Number(a.id)}" aria-label="Usuń z porównania">✕</button></th>`).join("")}</tr>${rows}</table>
    <p class="small dim" style="margin-top:8px">Złoty kolor wyróżnia najlepszy wynik w wierszu. Ujemny zapas oznacza przekroczony limit.</p></div>`;
}

function closedTable(items) {
  const result = c => c.status==="pending" ? '<span class="warn">Brak wyniku</span>'
    : c.status==="cancelled" ? "Anulowana" : c.sold ? '<span class="good">Sprzedana</span>' : "Niesprzedana";
  const amount = c => c.status==="pending" || c.status==="cancelled" || c.bid==null
    ? "–" : `<b>${tc(c.bid)}</b>${c.sold ? "" : " (minimum)"}`;
  return `<div class="scroll"><table><tr><th>Postać</th><th>TC</th><th>Wynik</th><th>Lvl</th><th>Skill</th><th>Koniec</th></tr>
    ${items.map(c => `<tr><td class="who"><a href="${auctionUrl(c.id)}" target="_blank" rel="noopener">${esc(c.name)}</a></td><td>${amount(c)}</td>
    <td>${result(c)}</td><td>${Number(c.level)}</td><td>${skillName(c.weapon||"sword")} ${tc(c[c.weapon||"sword"])}</td><td>${day(c.end)}</td></tr>`).join("")}</table></div>`;
}

function watchList() {
  const ids = [...watched()];
  const running = ids.map(find).filter(a => a && new Date(a.end_utc) > new Date());
  const done = (DATA.closed || []).filter(c => ids.includes(c.id));
  const gone = ids.filter(id => !running.some(a => a.id === id) && !done.some(c => c.id === id));
  return `<h2>Obserwowane aukcje</h2>${running.length ? priceMode() : ""}
    ${running.length ? `<div class="grid">${running.map(card).join("")}</div>` : empty(ids.length ? "Żadna z obserwowanych nie trwa." : "Kliknij ☆ przy aukcji, aby ją obserwować.")}
    ${done.length ? `<div class="card" style="margin-top:12px"><h3>Zakończone</h3>${closedTable(done)}</div>` : ""}
    ${gone.length ? `<div class="card" style="margin-top:12px"><p class="dim">Bez danych w skanerze (czeka na wynik albo wypadła z kryteriów):</p>
      ${gone.map(id => `<div class="line"><a href="${auctionUrl(id)}" target="_blank" rel="noopener">aukcja ${Number(id)}</a><button data-watch="${Number(id)}">Usuń</button></div>`).join("")}</div>` : ""}
    <p class="small dim" style="margin-top:12px">Gwiazdki zapisują się na tym urządzeniu. Discord wysyła alerty według ustawień skanera.</p>`;
}

/* Wycena zapamiętana przed końcem aukcji obok tego, co się faktycznie stało. */
const evaluation = {period:"all", segment:"all", count:15};
const pct = n => Number.isFinite(n) ? (100*n).toLocaleString("pl-PL",{maximumFractionDigits:1})+"%" : "–";
function accuracyStats(items) {
  const sold = items.filter(i => i.sold && i.price > 0 && i.value > 0);
  const diffs = sold.map(i => i.value / i.price - 1).sort((a, b) => a - b);
  const middle = list => list.length ? (list[Math.floor((list.length - 1) / 2)] + list[Math.ceil((list.length - 1) / 2)]) / 2 : null;
  const unsold = items.filter(i => i.sold===false && i.price>0 && i.value > 0);
  const withRange=sold.filter(i=>i.low>0 && i.high>=i.low);
  return {sold:sold.length, error:middle(diffs.map(Math.abs).sort((a,b)=>a-b)), bias:middle(diffs),
    close:diffs.filter(d=>Math.abs(d)<=0.2+1e-9).length, high:diffs.filter(d=>d>0.15+1e-9).length,
    withRange:withRange.length, inside:withRange.filter(i=>i.price>=i.low && i.price<=i.high).length,
    unsold:unsold.length, overpriced:unsold.filter(i=>i.price<i.value).length};
}
function collectedLine(){
  const c=DATA.collected;
  if(!c?.since&&!c?.scan) return "";
  const s=c.scan;
  return `<section class="card collection"><h3>Własna baza EK 700+</h3>
    <div class="summaryStats">${tile("Sprzedane",tc(c.sold))}${tile("Bez kupca",c.unsold==null?"–":tc(c.unsold))}${tile("W toku",tc(c.waiting))}</div>
    ${s?`<p class="hint">Odczyt ${when(s.seen_at)} · ${tc(s.pages)} str. · ${tc(s.candidates)} EK kończy się w 72 h · brakujące opisy ${tc(s.pending_details)}.</p>
    ${s.partial?'<p class="warn small">Odczyt listy jest częściowy.</p>':""}`:""}
    <p class="hint">${c.since?"Od "+day(c.since)+". ":""}${c.unknown||c.cancelled?"Bez wyniku: "+tc(c.unknown)+", anulowane: "+tc(c.cancelled)+". ":""}Te dane nie wpływają jeszcze na wycenę.</p></section>`;
}
function tile(label,value,title=""){
  return `<div><span>${label}</span><b>${value}</b>${title?`<small>${title}</small>`:""}</div>`;
}
function comparisonTest(){
  const t=weaponMarket()?.comparison_test;
  if(!t?.n || !t.baseline || !t.weighted) return "";
  const line=(name,v)=>`<tr><td>${name}</td><td>${pct(v.error)}</td><td>${pct(v.over)}</td></tr>`;
  return `<details class="card fold"><summary>Test doboru podobnych postaci</summary>
    <p class="hint">Porównanie na tych samych ${tc(t.n)} z ${tc(t.eligible)} sprzedaży EK 700–1500 · ${skillName()} 120+ z ostatnich 90 dni archiwum. Dla każdej użyto wyłącznie wcześniejszych dni.</p>
    <div class="scroll"><table><tr><th>Mediana</th><th>Błąd typowy</th><th>Zawyżone &gt;15%</th></tr>
      ${line("Obecna",t.baseline)}${line("Ważona",t.weighted)}</table></div>
    <p class="hint">Wariant ważony uwzględnia też świat, boss points, greater gemy i datę. Pomija tę samą nazwę i powtórki. To test mediany sprzedaży, niezależny od prognozy modelu i limitów.</p></details>`;
}
function accuracyCard(){
  const all=(DATA.accuracy||[]).filter(i=>(i.weapon||"sword")===weapon());
  const items=all.filter(i=>(evaluation.period==="all"||Date.parse(i.end)>=Date.now()-Number(evaluation.period)*86400000)
    && (evaluation.segment==="all" || (evaluation.segment==="ek"?i.level>=800&&i.level<=900&&i[weapon()]>=123:i.confidence===evaluation.segment)));
  const s=accuracyStats(items);
  const head='<section class="card accuracy"><h2>Sprawdzian naszej wyceny</h2>';
  if(!all.length) return head+'<p class="dim">Czekam na pierwsze wyniki. Porównuję ostatnią prognozę sprzed końca aukcji z potwierdzoną sprzedażą.</p></section>';
  const choose=(key,label,values)=>`<label>${label}<select data-evaluation="${key}">${Object.entries(values).map(([v,n])=>`<option value="${v}" ${evaluation[key]===v?"selected":""}>${n}</option>`).join("")}</select></label>`;
  const filters=`<div class="accuracyFilters">${choose("period","Koniec aukcji",{all:"Cała historia",7:"7 dni",30:"30 dni",90:"90 dni"})}
    ${choose("segment","Grupa",{all:"Wszystkie EK",ek:"800–900 · "+skillName()+" 123+",mocna:"Mocne dane",średnia:"Średnie dane",słaba:"Słabe dane"})}</div>`;
  if(!items.length) return head+filters+'<p class="hint">Brak rozstrzygniętych aukcji w tej grupie.</p></section>';
  const note=s.sold<10?"Za mało wyników do oceny trendu. Statystyki są wstępne.":
    Math.abs(s.bias)<0.05?"Mediana odchylenia mieści się w 5%.":`Typowo wyceniamy o ${pct(Math.abs(s.bias))} ${s.bias>0?"za wysoko":"za nisko"}.`;
  const metric=(label,n,total,color)=>`<div class="evalLine"><span>${label}</span><b>${n} / ${total}</b><div><i style="background:var(--${color});width:${total?100*n/total:0}%"></i></div></div>`;
  const row=i=>{
    const d=i.price>0 && i.sold?i.value/i.price-1:null;
    return `<tr><td class="who"><a href="${auctionUrl(i.id)}" target="_blank" rel="noopener">${esc(i.name)}</a>
      <small>${i.level?tc(i.level)+" lvl":""}${i[weapon()]?" · "+skillName()+" "+tc(i[weapon()]):""}${i.greater_gems==null?"":" · "+largeGems(Number(i.greater_gems))}</small></td>
      <td>${tc(i.value)}</td><td><b>${tc(i.price)}</b>${i.sold?"":"<br><small>bez kupca</small>"}</td>
      <td>${d!==null?`<span class="${Math.abs(d)<=.2?"good":"bad"}">${d>0?"+":""}${pct(d)}</span>`:"–"}</td></tr>`;
  };
  return head+filters+`<div class="summaryStats">${tile("Sprzedane",tc(s.sold))}${tile("Typowy błąd",pct(s.error))}${tile("Odchylenie",(s.bias>0?"+":"")+pct(s.bias))}</div>
    <p class="hint">${note}</p>
    ${s.sold?metric("Błąd do 20%",s.close,s.sold,"good"):""}
    ${s.withRange?metric("Sprzedaż w widełkach",s.inside,s.withRange,"blue"):""}
    ${s.sold?metric("Zawyżone o ponad 15%",s.high,s.sold,"warn"):""}
    ${s.unsold?`<p class="hint">Bez kupca mimo minimum niższego od prognozy · ${s.overpriced} z ${s.unsold} niesprzedanych.</p>`:""}
    <p class="hint">Typowy błąd to mediana bezwzględnych błędów procentowych. Odchylenie pokazuje kierunek, plus oznacza zawyżenie. Liczą się wyłącznie sprzedaże.</p>
    <div class="scroll"><table><tr><th>Postać</th><th>Nasza</th><th>Wynik TC</th><th>Błąd</th></tr>${items.slice(0,evaluation.count).map(row).join("")}</table></div>
    ${items.length>evaluation.count?'<button data-more-results>Pokaż kolejne wyniki</button>':""}</section>`;
}
function archiveInfo(m){
  if(!m?.archive_until) return "";
  const age=Math.floor((Date.now()-Date.parse(m.archive_until))/86400000);
  return `<p class="archiveAge ${age>=14?"warn":"dim"}">Archiwum do ${day(m.archive_until)} · ${tc(m.transactions)} transakcji${age>=14?" · opóźnienie "+age+" dni":""}</p>`;
}

function marketView() {
  const m = weaponMarket();
  if (!m || !m.bands.length) return accuracyCard() + collectedLine() + empty("Brak danych rynkowych. Skaner nie zdołał pobrać archiwum sprzedaży.");
  const band = m.bands.find(b => b.label === ui.band) || m.bands.find(b => b.label.startsWith("800")) || m.bands[0];
  ui.band = band.label;
  const key = ui.strong ? weapon()+"123" : "all";
  const mine = (DATA.closed||[]).filter(i=>(i.weapon||"sword")===weapon());
  return `${archiveInfo(m)}${accuracyCard()}${comparisonTest()}${collectedLine()}<h2>Ceny historyczne</h2>
    <p class="small dim" style="margin-bottom:10px">Knighty od 300 lvl. Bieżący miesiąc może być niepełny.</p>
    <div class="chips">${m.bands.map(b => `<button class="${b.label === band.label ? "on" : ""}" data-band="${esc(b.label)}">lvl ${esc(b.label)}</button>`).join("")}
      <button class="${ui.strong ? "on" : ""}" data-strong>${skillName()} 123+</button></div>
    <div class="card"><h3>Mediana miesięczna, TC</h3>
      <div class="legend"><span><i style="background:var(--blue)"></i>transakcje (pas: środkowe 50%)</span><span><i style="background:var(--orange)"></i>oferty niesprzedane</span></div>
      <div class="chart" data-chart="market"></div>
      <div class="scroll"><table><tr><th>Miesiąc</th><th>Sprz.</th><th>Mediana</th><th>Niesp.</th><th>Żądane</th></tr>
      ${[...band.series[key]].reverse().map(r => { const u = band.asking[key].find(x => x.month === r.month);
        return `<tr><td>${month(r.month)}</td><td>${tc(r.n)}</td><td><b>${tc(r.median)}</b></td><td>${u ? tc(u.n) : "–"}</td><td>${u ? tc(u.median) : "–"}</td></tr>`; }).join("")}</table></div></div>
    <div class="card"><h3>${skillName()} a cena, ostatnie 90 dni (transakcje)</h3>${bySkill(band["by_"+weapon()])}</div>
    <div class="card"><h3>Ostatnie sprzedaże, ${skillName()} 123+</h3>${salesTable(band.recent)}</div>
    ${band.exiva ? `<div class="card"><h3>Mediana grupy · Exiva Trade</h3><p>Mediana wszystkich EK ${esc(band.label)} bez względu na skille: <b>${tc(band.exiva.median)} TC</b> (${tc(band.exiva.n)} sprzedaży, ${esc(band.exiva.as_of)}).
      <a href="https://exivatrade.com/" target="_blank" rel="noopener">exivatrade.com</a>, CC BY 4.0.</p></div>` : ""}
    <div class="card"><h3>Zakończone aukcje widziane przez Twój skaner</h3>${mine.length ? closedTable(mine.slice(0, 50)) : `<p class="dim">Jeszcze żadna się nie zakończyła od uruchomienia skanera.</p>`}</div>`;
}

function bySkill(rows) {
  if (!rows.length) return `<p class="dim">Za mało sprzedaży.</p>`;
  const max = Math.max(...rows.map(r => r.median));
  return rows.map(r => `<div class="wf"><span>${skillName()} ${esc(r.label)} <span class="dim">(${tc(r.n)})</span></span>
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
    level_from: int(c.level_from, 700), level_to: int(c.level_to, 1500), min_sword: int(c.min_sword, 120),
    min_axe:int(c.min_axe,123), weapon:c.weapon==="sword"?"sword":"axe",
    budget_tc: null, watch_ids: [],
  };
}

function settingsProblem(s) {
  if (s.level_from < 8 || s.level_to < s.level_from) return "Sprawdź zakres leveli.";
  if (s.min_axe < 0 || s.min_axe > 150) return "Axe powinien być między 0 a 150.";
  if (s.min_sword < 0 || s.min_sword > 150) return "Sword powinien być między 0 a 150.";
  if (s.budget_tc !== null && s.budget_tc <= 0) return "Budżet musi być dodatni albo pusty.";
  if (!/^[A-Za-z]+$/.test(s.target_world)) return "Nazwa świata to same litery.";
  return "";
}

// Portable local settings. No scanner state, server configuration, credentials or raw pages.
const plainObject=v=>!!v && typeof v==="object"&&!Array.isArray(v);
const validInt=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
function readFilters(input){
  if(!plainObject(input)) throw Error("Niepoprawne filtry.");
  const clean={};
  for(const key of ["budget","levelMin","levelMax","sword","axe","charm","boss"]){
    const value=input[key];
    if(value==null||value==="") continue;
    if(!["string","number"].includes(typeof value)||!validInt(Number(value),0,99999999))
      throw Error("Sprawdź kwoty i poziomy w filtrach.");
    clean[key]=Number(value);
  }
  for(const key of ["transfer","unknown","regular","below","ending","express","preferred","sword124","axe124","charms10","quests"])
    if(input[key]===true) clean[key]=true;
  if(typeof input.name==="string"&&input.name) clean.name=input.name.slice(0,100);
  return clean;
}
function readFlipPrefs(input){
  if(!plainObject(input)) throw Error("Niepoprawny profil flipów.");
  const out={};
  for(const [k,min,max] of [["budget",57,10000],["extra",0,10000],["target",0,100000]]){
    if(input[k]===undefined) continue;
    if(!validInt(input[k],min,max)) throw Error("Sprawdź koszty flipów.");
    out[k]=input[k];
  }
  for(const [k,values] of Object.entries({basis:["low","mid"],voc:["all","EK","RP","ED","MS","EM"],
    horizon:["all","6","24","48"],show:["fit","all","priced","unknown"],sortBy:["end","gain","buy","roi","liquidity"]})){
    if(input[k]===undefined) continue;
    if(!values.includes(input[k])) throw Error("Sprawdź profil flipów.");
    out[k]=input[k];
  }
  return out;
}
function readPreset(p){
  if(!plainObject(p)||!["ek","flip"].includes(p.kind)||typeof p.label!=="string"||!p.label.trim()||p.label.length>36)
    throw Error("Nieprawidłowy profil wyszukiwania.");
  const common={label:p.label.trim(),kind:p.kind};
  if(p.kind==="flip") return {...common,values:readFlipPrefs(p.values)};
  return {...common,weapon:p.weapon==="axe"?"axe":"sword",values:readFilters(p.values),wait:p.wait===true,
    sort:typeof p.sort==="string"&&Object.hasOwn(SORTS,p.sort)?p.sort:"score"};
}
function presets(){
  try{return load_("presets",[]).slice(0,24).map(readPreset);}catch{return [];}
}
function presetPanel(kind){
  const options=presets().map((p,i)=>p.kind===kind?`<div><button data-use-preset="${i}">${esc(p.label)}</button>
    <button data-remove-preset="${i}" aria-label="Usuń profil ${esc(p.label)}">Usuń</button></div>`:"").join("");
  return `<details class="presets" data-presets="${kind}"><summary>Zapisane profile ${kind==="ek"?"EK":"flipów"}</summary>
    <div class="presetRows">${options}</div>
    <div class="row"><input type="text" data-preset-name maxlength="36" placeholder="Nazwa profilu" aria-label="Nazwa profilu">
    <button data-save-preset>Zapisz bieżące</button></div><p class="hint" role="status"></p></details>`;
}
function handlePreset(button){
  const box=button.closest("[data-presets]");
  if(!box) return;
  const kind=box.dataset.presets, list=presets(),d=button.dataset;
  let message="";
  try{
    if("usePreset" in d){
      const p=list[+d.usePreset];
      if(!p||p.kind!==kind) return;
      if(kind==="flip"){
        localStorage.setItem("bh.flipPrefs",JSON.stringify(p.values));
        Flips.applyPrefs(p.values);
      }else{
        saveLocalBatch({weapon:p.weapon,filters:p.values,sort:p.sort,wait:p.wait,open:false});
        Object.assign(ui,{weapon:p.weapon,filters:{...p.values},sort:p.sort,wait:p.wait});
        if(location.hash==="#settings") location.hash="ranking";
        render();
      }
      return;
    }
    if("removePreset" in d){
      const p=list[+d.removePreset];
      if(!p||p.kind!==kind||!confirm("Usunąć profil „"+p.label+"”?")) return;
      list.splice(+d.removePreset,1);
      message="Profil usunięty.";
    }else if("savePreset" in d){
      const label=$("[data-preset-name]",box).value.trim();
      if(!label) throw Error("Podaj nazwę profilu.");
      if(list.some(x=>x.kind===kind && x.label.toLowerCase()===label.toLowerCase())) throw Error("Ta nazwa jest już zajęta.");
      if(list.length>=24) throw Error("Możesz zachować do 24 profili.");
      const values=kind==="ek"?ui.filters:load_("flipPrefs",{});
      list.push(readPreset({label,kind,values,weapon:weapon(),wait:ui.wait,sort:ui.sort}));
      message="Zapisano lokalnie.";
    }else return;
    localStorage.setItem("bh.presets",JSON.stringify(list));
    const host=box.parentElement;
    box.outerHTML=presetPanel(kind);
    const panel=$("[data-presets]",host);
    panel.open=true;
    $('[role="status"]',panel).textContent=message;
  }catch(err){$('[role="status"]',box).textContent=err.message;}
}
function saveLocalBatch(entries){
  const written=[];
  try{
    for(const [key,value] of Object.entries(entries)){
      const id="bh."+key, prev=localStorage.getItem(id);
      localStorage.setItem(id,JSON.stringify(value));
      written.push([id,prev]);
    }
  }catch{
    for(const [id,value] of written.reverse()){
      if(value===null) localStorage.removeItem(id);
      else localStorage.setItem(id,value);
    }
    throw Error("Brak miejsca lub zablokowany zapis w przeglądarce.");
  }
}
function localCopy(){
  const quotes={};
  for(const [key,q] of Object.entries(imported)){
    if(!/^\d+\.(exevo|exiva)$/.test(key)||!(Date.parse(q.end)>Date.now())) continue;
    quotes[key]={name:q.name,tc:q.tc,at:q.at,end:q.end,method:q.method==="sync"?"sync":"manual"};
  }
  return {app:"Bazaar Hunter",version:1,weapon:ui.weapon,at:new Date().toISOString(),filters:readFilters(ui.filters),
    watch:[...watched()],compare:ui.compare,compact:ui.compact,wait:ui.wait,sort:ui.sort,ek:radar.profile,
    homeRadar:homeRadar(),presets:presets(),flipTrades:FlipLog.trades(),flipPrefs:readFlipPrefs(load_("flipPrefs",{})),quotes};
}
function prepareCopy(data){
  const ids=(list,max)=>Array.isArray(list)&&list.length<=max&&list.every(id=>validInt(id,1,Number.MAX_SAFE_INTEGER));
  const e=data?.ek;
  if(data?.app!=="Bazaar Hunter"||data.version!==1||!ids(data.watch,5000)||!ids(data.compare,3)||
     !plainObject(data.quotes)||!plainObject(e)||!validInt(e.min,1,5000)||!validInt(e.max,e.min,5000)||
     !validInt(e.sword,0,200)||!validInt(e.axe??123,0,200)||!validInt(e.charm,0,1000000)||!validInt(e.boss,0,1000000)||
     typeof data.sort!=="string"||!Object.hasOwn(SORTS,data.sort)||!Array.isArray(data.presets)||data.presets.length>24)
    throw Error("Wybierz prawidłowy plik kopii Bazaar Hunter.");
  const prices={...imported}, rows=new Map(allWeapons().map(a=>[a.id,a]));
  let added=0,skipped=0;
  for(const [key,q] of Object.entries(data.quotes)){
    const match=/^([1-9]\d*)\.(exevo|exiva)$/.exec(key);
    const a=match&&rows.get(+match[1]);
    if(!a || !priceNumber(q?.tc) || q.name!==a.name || q.end!==a.end_utc || typeof q.at!=="string" ||
       !(Date.parse(q.at)<=Date.now()+60000) || Date.parse(prices[key]?.at)>=Date.parse(q.at)){skipped++;continue;}
    prices[key]={name:q.name,tc:q.tc,end:q.end,at:q.at,method:q.method==="sync"?"sync":"manual"};
    added++;
  }
  const combined=Array.from(new Set([...watched(),...data.watch]));
  const savedPresets=data.presets.map(readPreset);
  const local=presets();
  for(const p of savedPresets){
    if(local.some(other=>JSON.stringify(other)===JSON.stringify(p))) continue;
    if(local.some(other=>other.kind===p.kind&&other.label===p.label)){
      let i=2;
      const base=p.label.slice(0,30);
      while(local.some(other=>other.kind===p.kind&&other.label===base+" ("+i+")")) i++;
      p.label=base+" ("+i+")";
    }
    local.push(p);
  }
  if(local.length>24) throw Error("Po połączeniu byłoby ponad 24 profile. Usuń zbędne i spróbuj ponownie.");
  const ek=Object.fromEntries(Object.keys(EK_DEFAULT).map(k=>[k,e[k]??EK_DEFAULT[k]]));
  return {added,skipped,values:{weapon:data.weapon==="axe"?"axe":"sword",filters:readFilters(data.filters),sort:data.sort,wait:data.wait===true,compact:data.compact===true,
    homeRadar:data.homeRadar===true,watch:{add:combined,remove:[]},compare:[...new Set(data.compare)],ek,
    flipTrades:FlipLog.combine(data.flipTrades??[]),flipPrefs:readFlipPrefs(data.flipPrefs),presets:local,portalPrices:prices}};
}
function backupPanel(){
  return `<section class="card portable"><h3>Kopia na inne urządzenie</h3>
    <p class="small dim">Filtry, profil EK, ustawienia i transakcje flipów, budżet, obserwowane, porównanie i lokalne wyceny Exevo oraz Exiva. Plik jest prywatny i niezaszyfrowany. Nie wgrywaj go na GitHub.</p>
    <div class="row wrap"><button data-download-copy>Pobierz kopię</button><button data-pick-copy>Wczytaj plik</button></div>
    <input type="file" id="copyFile" accept=".json,application/json" hidden>
    <p class="small" role="status" id="copyResult"></p></section>`;
}
async function loadCopy(file){
  const result=$("#copyResult");
  try{
    if(file.size>2000000) throw Error("Plik jest zbyt duży.");
    const raw=JSON.parse(await file.text());
    if(!result.isConnected) return;
    const {values,added,skipped}=prepareCopy(raw);
    if(!confirm("Wczytać kopię? Zastąpi filtry, tryb widoku, profil EK, ustawienia flipów i porównanie. Połączę profile, obserwowane i transakcje flipów. Zachowam nowsze wpisy. Wyceny do dodania: "+added+", pominięte: "+skipped+". Budżet EK: "+(values.filters.budget==null?"bez limitu":coins(values.filters.budget))+".")) return;
    saveLocalBatch(values);
    for(const k of ["watch","filters","sort","wait","compact","compare","weapon"]) ui[k]=values[k];
    radar.profile=values.ek;
    Object.assign(imported,values.portalPrices);
    Flips.restorePrefs(values.flipPrefs);
    render();
    $("#copyResult").textContent="Wczytano kopię. Dodane wyceny: "+added+". Pominięte starsze lub niedopasowane: "+skipped+".";
  }catch(err){result.textContent=err instanceof SyntaxError?"Plik nie jest prawidłowym JSON.":err.message;}
}
view.addEventListener("click",e=>{
  const button=e.target.closest("button");
  if(!button) return;
  if(button.closest("[data-presets]")) return handlePreset(button);
  if("pickCopy" in button.dataset){$("#copyFile").click();return;}
  if("downloadCopy" in button.dataset){
    try{
      const data=localCopy();
      const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
      const link=document.createElement("a");
      link.href=url;
      link.download="Bazaar-Hunter-"+data.at.slice(0,10)+".json";
      document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
      $("#copyResult").textContent="Przygotowano plik. Na drugim urządzeniu wybierz „Wczytaj plik”.";
    }catch(err){$("#copyResult").textContent=err.message;}
  }
});
view.addEventListener("change",e=>{
  if(e.target.id!=="copyFile") return;
  const file=e.target.files[0];
  e.target.value="";
  if(file) loadCopy(file);
});

function settings() {
  const s = scannerSettings(), repo = repository(), problem = settingsProblem(s);
  const json = JSON.stringify(s, null, 2);
  const input = (key, label, type = "number") => `<label>${label}<input type="${type}" data-scanner="${key}" value="${esc(s[key] ?? "")}" ${key === "budget_tc" ? 'placeholder="bez limitu"' : ""}></label>`;
  const edit = file => repo && /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}/edit/main/${file}` : null;
  return `<h2>Ustawienia</h2>
    <section class="card"><h3>Widok startowy</h3>
      <label class="check"><input type="checkbox" data-home-radar ${homeRadar()?"checked":""}>Otwieraj Radar na start</label>
      <p class="hint"><a href="#radar">Edytuj profil Mój EK w Radarze</a></p></section>
    ${backupPanel()}
    <div class="card"><h3>Filtry i budżet na tym urządzeniu</h3>${presetPanel("ek")}${filterForm()}</div>
    <div class="card"><h3>Kryteria skanera i alertów</h3>
      <p class="hint">Discord · nowe okazje od ${tc(policy().min_score)} pkt, według kosztu transferu po zakupie. Lokalny budżet i tryb oczekiwania pozostają na urządzeniu. Alerty zmian bidów dotyczą profilu na GitHubie (${skillName(DATA.criteria.weapon||"sword")} ${tc(skillMin(DATA.criteria.weapon||"sword"))}+) i aukcji zapisanych tam do obserwacji. Przełącznik w rankingu zmienia tylko widok na urządzeniu.</p>
      <p class="small dim" style="margin-bottom:10px">Ta strona nie może sama zapisać zmian w repozytorium i nie prosi o hasło ani token. Skopiuj ustawienia i wklej je na GitHubie. Zadziałają przy następnym przebiegu.</p>
      <div class="form">${input("target_world", "Świat docelowy", "text")}${input("level_from", "Szukaj od level")}${input("level_to", "do level")}${input("min_axe", "Axe min.")}${input("min_sword", "Sword min.")}
      <label>Profil Discord<select data-scanner="weapon"><option value="axe" ${s.weapon==="axe"?"selected":""}>Axe</option><option value="sword" ${s.weapon==="sword"?"selected":""}>Sword</option></select></label></div>
      <p class="small" style="margin-bottom:8px">Budżet i obserwowane zostają na tym urządzeniu. Plik na GitHubie zawiera wyłącznie publiczne kryteria.</p>
      ${problem ? `<p class="bad">${problem}</p>` : `<ol style="margin:0 0 10px 18px" class="small"><li>Skopiuj.</li><li>Otwórz plik na GitHubie, zaznacz całą treść i wklej.</li><li>Kliknij „Commit changes”.</li></ol>
      <div class="row wrap"><button class="primary" data-copy>1. Kopiuj ustawienia</button>
      ${edit("settings.json") ? `<a class="btn" href="${esc(edit("settings.json"))}" target="_blank" rel="noopener">2. Otwórz settings.json</a>` : ""}</div>
      <details style="margin-top:10px"><summary class="small">Pokaż treść</summary><textarea rows="11" readonly>${esc(json)}</textarea></details>`}</div>
    <div class="card"><h3>Koszty i wagi oceny</h3>
      <div class="line"><span class="dim">Transfer / express</span><b>${tc(DATA.costs.transfer)} / ${tc(DATA.costs.express_transfer)} TC</b></div>
      ${Object.entries(PARTS).filter(([k]) => k in DATA.score_weights).map(([k, label]) => `<div class="line"><span class="dim">${k==="sword"?"Skill (Axe lub Sword)":label}</span><b>${esc(DATA.score_weights[k])}</b></div>`).join("")}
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
  const band = weaponMarket().bands.find(b => b.label === ui.band), key = ui.strong ? weapon()+"123" : "all";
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
  const limit = bidLimit(a) === null ? "" : `<line x1="${f.pad.l}" x2="${f.w - f.pad.r}" y1="${f.y(bidLimit(a))}" y2="${f.y(bidLimit(a))}" stroke="var(--accent)" stroke-dasharray="5 4"/>
    <text x="${f.w - f.pad.r}" y="${f.y(bidLimit(a)) - 5}" text-anchor="end">limit bidu</text>`;
  el.innerHTML = `<svg viewBox="0 0 ${f.w} ${f.h}" height="${f.h}" role="img" aria-label="Historia bidów">${f.grid}${limit}
    <path d="${d}" fill="none" stroke="var(--blue)" stroke-width="2"/>
    ${rows.map((r, i) => `<circle cx="${x(t[i])}" cy="${f.y(r.bid)}" r="4" fill="var(--blue)" stroke="var(--card)" stroke-width="2"/>`).join("")}
    <text x="${f.pad.l}" y="${f.h - 6}">${when(rows[0].t)}</text><text x="${f.w - f.pad.r}" y="${f.h - 6}" text-anchor="end">${when(t1)}</text></svg>`;
  hover(el, t.map(x), i => `${when(rows[i].t)}\n${tc(rows[i].bid)} TC`);
}

/* ---------- ramka ---------- */
const planMinutes=30, wakeMinutes=25; // budzik: hunter-timer.yml
const scanTime=stamp=>new Date(stamp).toLocaleTimeString("pl-PL",{timeZone:"Europe/Warsaw",hour:"2-digit",minute:"2-digit"});
function scanSummary(last, now=Date.now()){
  const time=Date.parse(last), available=Number.isFinite(time);
  const age=available?Math.max(0,Math.floor((now-time)/60000)):null;
  const stamp=available?(day(last)===day(now)?scanTime(time):when(last)):"";
  const step=planMinutes*60000;
  const wake=time+wakeMinutes*60000;
  return {age, next:available&&wake>now?"ok. "+scanTime(wake):scanTime((Math.floor(now/step)+1)*step),
    text:available?`Skan ${stamp} · plan co ${planMinutes} min`:"Brak skanu",
    elapsed:age==null?"Brak danych":age<1?"Poniżej minuty":age<60?age+" min":
      Math.floor(age/60)+" godz. "+age%60+" min"};
}
function scanHeader(last,problem=false){
  const summary=scanSummary(last);
  const complete=!location.hash.startsWith("#flipy") && DATA?.status?.completed_at;
  if(complete) summary.next=scanSummary(complete).next;
  const state=problem||summary.age===null?"error":summary.age>=60?"late":"ok";
  const info=$("#scanInfo");
  info.dataset.state=state;
  const label=$("#freshness");
  if(label.textContent!==summary.text) label.textContent=summary.text;
  $("#scanAt").textContent=summary.age===null?"Brak danych":when(last);
  $("#scanAge").textContent=summary.elapsed;
  $("#scanNext").textContent=summary.next;
}
document.addEventListener("click",e=>{
  if(!e.target.closest("#scanInfo")) $("#scanInfo").open=false;
});
document.addEventListener("keydown",e=>{
  if(e.key==="Escape" && $("#scanInfo").open){
    $("#scanInfo").open=false;
    $("#scanInfo summary").focus();
  }
});
function header() {
  const banner = [];
  if (!DATA) { scanHeader(null); $("#banner").innerHTML = ""; return; }
  const last = DATA.status.last_ok;
  const age = last ? Math.round((Date.now() - new Date(last)) / 60000) : null;
  scanHeader(last,!!loadError || !DATA.status.fresh);
  const until=DATA.status.blocked_until;
  if (!DATA.status.fresh) banner.push("Nieudana próba"+(DATA.status.attempt_at?" "+when(DATA.status.attempt_at):"")+". Pokazuję poprzednie dane bez oznaczania okazji.");
  else if (age > policy().scan_minutes) banner.push("Ostatni skan ma ponad "+policy().scan_minutes+" min. Oznaczanie okazji wstrzymane.");
  if(until && Date.parse(until)>Date.now()) {
    banner.push("Przerwa w skanowaniu po odmowie dostępu do "+when(until)+".");
    $("#scanNext").textContent="Po "+when(until);
    $("#scanInfo").dataset.state="error";
  }
  if (DATA.status.skipped_stale) banner.push("Pominięte EK z nieaktualną ceną: "+Number(DATA.status.skipped_stale)+".");
  if (!DATA.status.valuation) banner.push("Brak naszej wyceny w ostatnim skanie. Wyceny portali są niezależne.");
  if (loadError) banner.push("Brak nowego odczytu z GitHuba. Wyświetlam ostatni zapisany skan.");
  $("#banner").innerHTML = banner.map(t => `<div class="note">${esc(t)}</div>`).join("");
}

function render() {
  const route = location.hash.slice(1) || "ranking";
  header();
  $("#tip").style.display = "none";
  const compared = ui.compare.filter(find).length;
  const count = $("#compare-count");
  if (count) count.textContent = compared ? " ("+compared+")" : "";
  const navPage=route.startsWith("a/")?ui.returnTo:route;
  document.querySelectorAll("#nav a").forEach(a => a.classList.toggle("on",a.hash==="#"+(["wyceny","zmiany","radar"].includes(navPage)?"ranking":navPage.startsWith("flipy/")?"flipy":navPage)));
  if (route==="flipy/wyniki" || route==="flipy/moje") { FlipLog.open(); return; }
  if (route==="flipy") { Flips.open(); return; }
  if (!DATA) {
    view.innerHTML = empty(loadError === "brak" || !loadError
      ? "<h2>Skaner nie zapisał jeszcze danych</h2><p>Uruchom w GitHub Actions workflow „Bazaar Hunter Live” w trybie <b>run</b>, poczekaj kilka minut i odśwież stronę. Nic tu nie jest udawane: bez danych strona zostaje pusta.</p>"
      : `<h2>Nie udało się wczytać danych</h2><p>${esc(loadError)}</p>`);
    return;
  }
  view.dataset.scan=String(snapshotTime(DATA));
  view.dataset.minutes=timingKey();
  const views = { ranking, radar:radarView, wyceny:ranking, zmiany:changesView, compare, watch: watchList, market: marketView, settings };
  const expanded=[...view.querySelectorAll("details.fold[open]")].map(el=>el.querySelector("summary").textContent);
  const draftEK=route==="radar" && view.querySelector(".radarPrefs[open] #ekPrefs");
  const draftFields=draftEK?new FormData(draftEK):null;
  const picker=["ranking","radar","zmiany","wyceny","market","compare","settings"].includes(route);
  view.innerHTML = (picker?weaponBar():"") + (route.startsWith("a/") ? detail(+route.slice(2)) : (Object.hasOwn(views,route)?views[route]:ranking)());
  for(const el of view.querySelectorAll("details.fold")) if(expanded.includes(el.querySelector("summary").textContent)) el.open=true;
  if(draftFields){
    $(".radarPrefs").open=true;
    for(const [key,value] of draftFields){
      const field=$("#ekPrefs").elements.namedItem(key);
      if(field) field.value=value;
    }
  }
  view.querySelectorAll("[data-chart]").forEach(el => (el.dataset.chart === "market" ? marketChart : bidChart)(el));
  $("#filters")?.addEventListener("toggle", e => {
    if(!e.target.isConnected) return;
    save_("open", e.target.open);
    if(!e.target.open) render();
  });
}

function toggle(list, id) {
  return list.includes(id) ? list.filter(x => x !== id) : [...list, id];
}

view.addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (["axe","sword"].includes(d.weapon)){
    if (weapon()!==d.weapon) {
      ui.weapon=d.weapon;
      save_("weapon",ui.weapon);
      radar.all=false;
      evaluation.count=15;
      syncFeedback=null;
      render();
    }
    return;
  }
  if ("epCopy" in d) {
    const field=$("[data-ep-code]"), message=$("#ep-copy-status");
    const manual=()=>{
      for(let el=field.closest("details");el;el=el.parentElement?.closest("details")) el.open=true;
      field.focus();field.select();message.textContent="Zaznaczyłem kod. Skopiuj go ręcznie.";
    };
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(bookmarkCode()).then(()=>{message.textContent="Kod skopiowany. Wklej go w pole adresu zakładki Safari.";},manual);
    }else manual();
    return;
  }
  if(d.radar){radar.tab=d.radar;radar.all=false;render();return;}
  if("radarMore" in d){radar.all=!radar.all;render();return;}
  if("ekReset" in d){
    radar.profile={...EK_DEFAULT};
    save_("ek",radar.profile);
    for(const [k,v] of Object.entries(radar.profile)){
      const field=$("#ekPrefs").elements.namedItem(k);
      if(field) field.value=v;
    }
    render();return;
  }
  if ("moreResults" in d) { evaluation.count+=30;render();return; }
  if (d.layout) {
    ui.compact=d.layout==="list"; save_("compact",ui.compact);
    if(["#wyceny","#zmiany","#radar"].includes(location.hash)){location.hash="ranking";return;}
  } else if (d.activity) {
    activity.kind=d.activity;
  } else if (d.window) {
    activity.hours=Number(d.window);
  } else if (d.slice) {
    const next=d.slice!=="all" && !ui.filters[d.slice];
    for (const k of ["below","ending","express"]) ui.filters[k]=next && k===d.slice;
    if (ui.filters.express) ui.filters.regular=ui.filters.unknown=false;
    if (ui.filters.below) ui.filters.unknown=false;
    save_("filters",ui.filters);
  } else if (d.mode) {
    ui.wait = d.mode === "wait";
    save_("wait",ui.wait);
  } else if (d.quick) {
    ui.filters[d.quick] = !ui.filters[d.quick];
    if (d.quick==="regular" && ui.filters.regular) ui.filters.unknown = ui.filters.express = false;
    save_("filters",ui.filters);
  } else if ("apply" in d) {
    save_("open",false);
    if (!["#ranking","#wyceny"].includes(location.hash)) location.hash = "ranking";
  } else if (d.watch) {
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
  else if ("clean" in d) { ui.filters = budget()==null?{}:{budget:budget()}; save_("filters",ui.filters); }
  else if ("forget" in d) { delete ui.filters.budget; save_("filters",ui.filters); }
  else if ("reset" in d) { ui.filters = {}; save_("filters", ui.filters); }
  else if ("copy" in d) {
    const text = JSON.stringify(scannerSettings(), null, 2) + "\n";
    navigator.clipboard.writeText(text).then(() => { b.textContent = "✓ Skopiowano"; },
      () => { b.textContent = "Nie udało się, skopiuj z pola niżej"; });
    return;
  } else return;
  render();
});

view.addEventListener("input", e => {
  const el=e.target, key=el.dataset.filter;
  if (!key || el.type === "checkbox") return;
  ui.filters[key] = el.value;
  save_("filters",ui.filters);
});
view.addEventListener("keydown", e => {
  if (e.key==="Enter" && e.target.dataset.filter) {
    e.preventDefault();
    $("[data-apply]")?.click();
  }
});

view.addEventListener("change", e => {
  const el = e.target, d = el.dataset;
  if("fitOnly" in d){radar.only=el.checked;radar.all=false;render();return;}
  if("homeRadar" in d){save_("homeRadar",el.checked);return;}
  if (d.evaluation) {evaluation[d.evaluation]=el.value;evaluation.count=15;render();return;}
  if (d.filter) {
    ui.filters[d.filter] = el.type === "checkbox" ? el.checked : el.value;
    if (d.filter==="unknown" && el.checked) ui.filters.regular = ui.filters.transfer = ui.filters.below = ui.filters.express = false;
    if (d.filter==="transfer" && el.checked) ui.filters.unknown = false;
    save_("filters", ui.filters);
    if (el.type !== "checkbox") return;
  } else if ("activityScope" in d) { activity.scope=el.value; }
  else if ("sort" in d) { ui.sort = el.value; save_("sort", ui.sort); }
  else if ("add" in d && el.value) { ui.compare = [...ui.compare.filter(find), +el.value].slice(-3); save_("compare", ui.compare); }
  else if (d.scanner) { const s = draft(); s.values[d.scanner] = el.value; save_("scanner", s); }
  else return;
  render();
});

view.addEventListener("submit", e=>{
  if(e.target.id!=="ekPrefs") return;
  e.preventDefault();
  const values=new FormData(e.target);
  const profile=Object.fromEntries(Object.keys(EK_DEFAULT).map(k=>[k,values.has(k)?Number(values.get(k)):radar.profile[k]]));
  if(profile.max<profile.min) { $("[data-pref-error]").textContent="Sprawdź zakres leveli."; return; }
  radar.profile=profile;
  ui.filters.budget=values.get("budget");
  save_("ek",profile);
  save_("filters",ui.filters);
  e.target.closest("details").open=false;
  render();
});
let lastId=null,lastEvent=null;
view.addEventListener("click", e=>{
 const a=e.target.closest('a[href^="#a/"]');
 if(a){lastId=Number(a.hash.slice(3));lastEvent=Number(a.closest("[data-event]")?.dataset.event);if(!location.hash.startsWith("#a/")) ui.returnTo=["#watch","#compare","#wyceny","#zmiany","#radar"].includes(location.hash)?location.hash.slice(1):"ranking";}
});
addEventListener("hashchange", e=>{
  if(location.hash.startsWith("#ep-sync=")){takeExevoFragment();refresh();}
  render();
  const back=new URL(e.oldURL).hash.startsWith("#a/") && (!location.hash||location.hash==="#"+ui.returnTo);
  const target=back && lastId && ((lastEvent && view.querySelector('[data-aid="'+lastId+'"][data-event="'+lastEvent+'"]')) || view.querySelector('[data-aid="'+lastId+'"]'));
  if(target) target.scrollIntoView({block:"start"}); else scrollTo(0,0);
});
let width = innerWidth;
addEventListener("resize", () => { if (innerWidth !== width) { width = innerWidth; render(); } });
addEventListener("scroll", () => { $("#tip").style.display = "none"; }, { passive: true });

function updateClocks() {
  if(location.hash.startsWith("#flipy/")) { FlipLog.tick();return; }
  if (location.hash==="#flipy") { Flips.tick(); return; }
  if (!DATA || document.hidden) return;
  const typing = document.activeElement?.matches("input,textarea,select");
  let expired=false;
  for (const t of document.querySelectorAll("[data-ends]")) {
    const ms=Date.parse(t.dataset.ends)-Date.now();
    t.textContent=left(t.dataset.ends);
    t.classList.toggle("warn",ms<=86400000);
    if(ms<=0) expired=true;
  }
  if (!typing && !view.querySelector(".qEdit[open],.qImport[open],.epSetup[open],.presets[open]") && (expired || view.dataset.scan !== String(snapshotTime(DATA)) || view.dataset.minutes !== timingKey())) render();
  else header();
}
function timingKey() {
  const now=Date.now();
  const activityKey=location.hash==="#zmiany"?day(now)+":"+movements(live(),activity.hours,now).length+":":"";
  const radarKey=location.hash==="#radar"?Math.floor(now/60000)+":":"";
  return radarKey+activityKey+live().map(a=>a.id+":"+Number(soon(a))+Number(sourceOld(a))).join(",");
}

let running=null;
async function refresh(fresh = false) {
  if(location.hash.startsWith("#flipy/")) return FlipLog.refresh(fresh);
  if (location.hash==="#flipy" && (fresh || view.querySelector("#flip-root"))) {
    if (!fresh && !running) running=loadData().finally(()=>{running=null});
    return Flips.refresh(fresh);
  }
  if (running && fresh) await running;
  if (!running) running=loadData(fresh).finally(()=>{running=null});
  await running;
  if (finishExevo() || !DATA || !view.dataset.scan) render();
  else updateClocks();
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) {updateClocks();refresh();} });
setInterval(updateClocks, 30000);
setInterval(()=>{if(!document.hidden)refresh()}, 5 * 60000);
$("#reload").addEventListener("click", async e => {
  const b = e.currentTarget;
  b.disabled = true;
  b.textContent = "Wczytuję…";
  const before = DATA?.generated_at;
  try { await refresh(true); } finally { b.disabled = false; b.textContent = "Odśwież"; }
  if(!location.hash.startsWith("#flipy")) refreshNote(before);
});
function refreshNote(before) {
  if (loadError || !DATA || !DATA.status.fresh) return; // nagłówek pokazuje już błąd
  const repo = repository(), at = when(DATA.status.last_ok);
  const run = repo && /^[\w.-]+\/[\w.-]+$/.test(repo)
    ? ` Nie chcesz czekać? <a href="https://github.com/${esc(repo)}/actions/workflows/hunter-live.yml" target="_blank" rel="noopener">Uruchom skan na GitHubie</a> (Run workflow), po ok. 3–5 minutach stuknij Odśwież.` : "";
  $("#banner").insertAdjacentHTML("beforeend", `<div class="note" role="status">${DATA.generated_at !== before
    ? `Wczytano nowszy skan z ${at}.` : `To najnowszy skan: ${at}.${run}`}</div>`);
}
async function boot() {
  if(!location.hash && homeRadar()) history.replaceState(null,"","#radar");
  takeExevoFragment();
  const saved = load_("lastScan", null);
  if (validScan(saved)) DATA=saved;
  if (document.querySelector("meta[name=repository]")) {
    try { await readData("initial.json"); } catch { /* GitHub remains the primary source */ }
  }
  if (DATA || location.hash.startsWith("#flipy")) render();
  await refresh();
}
boot();

"use strict";
// This tab is deliberately independent of the EK ranking and portal estimates.
const Flips = (() => {
  const professions = ["EK", "RP", "MS", "ED", "EM"];
  const skills = {axe:"Axe", club:"Club", sword:"Sword", distance:"Dist", magic:"ML", fist:"Fist"};
  const defaults = {budget:10000, target:300, extra:0, basis:"low", voc:"all",
    horizon:"all", show:"fit", sortBy:"end", query:""};
  let f, scan, loading, error="", page=0, checked=0, lastKey="", initialized=false;
  const here=()=>location.hash==="#flipy";
  const commission=price=>Math.floor(price*12/100);
  const net=(price,extra)=>price-commission(price)-50-extra;
  const breakEven=(bid,extra)=>Math.max(57,Math.floor((bid+50+extra-1)*100/88)+1);
  const required=(purchase,target,extra,count=1)=>breakEven(purchase+target,extra+50*(count-1));
  const profit=(sale,buy,extra,count=1)=>net(sale,extra+50*(count-1))-buy;
  function scenario(a,config) {
    const quote=price(a,config);
    // An observed closing bid is not the winner's hidden maximum.
    const buy=a.result==="sold" && Number.isSafeInteger(a.final) && a.final>=57?a.final+1:
      a.result==="unsold" && !a.has_bid?a.bid:null;
    const gain=buy!=null && quote.sale?profit(quote.sale,buy,config.extra):null;
    const fit=buy!=null && quote.cap!=null && buy<=quote.cap;
    return {...quote,buy,gain,fit,opening:quote.buy,originalFit:quote.fit,
      needed:buy==null?null:required(buy,config.target,config.extra),
      zero:buy==null?null:breakEven(buy,config.extra)};
  }
  function salePlan(buy,extra,target) {
    return "Na zero przy "+coins(breakEven(buy,extra))+" · na "+coins(target)+" zysku od "+coins(required(buy,target,extra));
  }
  const active=a=>Date.parse(a.end)>Date.now();
  const old=a=>Date.now()-Date.parse(a.seen)>priceAgeLimit(a.end);
  const liquidity=a=>{
    if(!Number.isSafeInteger(a.sales_n)||!Number.isSafeInteger(a.unsold_n)||a.sales_n<0||a.unsold_n<0) return null;
    const total=a.sales_n+a.unsold_n;
    return total?{total,rate:a.sales_n/total}:null;
  };
  function flow(a,short=false){
    const l=liquidity(a);
    if(!l) return short?"":"Brak danych o niesprzedanych aukcjach.";
    if(short) return l.total<10?"":Math.round(l.rate*100)+"% z kupcem";
    return "Z "+tc(l.total)+" podobnych aukcji sprzedano "+tc(a.sales_n)+", bez kupca "+tc(a.unsold_n)+
      (l.total<10?". Mała próba.":" ("+Math.round(l.rate*100)+"% z kupcem).");
  }
  const stale=()=>!!error || Date.now()-Date.parse(scan.at)>90*60000;
  const valid=d=>d?.schema===1 && isFinite(Date.parse(d.at)) && Array.isArray(d.rows) &&
    d.rows.length>0 && d.rows.every(a=>Number.isSafeInteger(a.id) && professions.includes(a.voc)
      && Number.isInteger(a.bid) && a.bid>=57 && typeof a.has_bid==="boolean"
      && Number.isInteger(a.n) && isFinite(Date.parse(a.end)) && isFinite(Date.parse(a.seen))
      && (a.n<5 || [a.low,a.mid,a.high].every(n=>Number.isInteger(n) && n>=57)));
  function price(a,config) {
    const buy=a.bid+Number(a.has_bid), sale=a.n>=5?a[config.basis]:null;
    const gain=sale?net(sale,config.extra)-buy:null;
    const cap=sale?Math.min(config.budget,10000,net(sale,config.extra)-config.target):null;
    return {...a,buy,sale,gain,cap,fit:cap!==null && buy<=cap};
  }
  function adopt(d) {
    if(!valid(d)) return false;
    if(!scan || Date.parse(d.at)>Date.parse(scan.at)) scan=d;
    return true;
  }
  async function get(url) {
    const c=new AbortController(), timer=setTimeout(()=>c.abort(),12000);
    try {
      const r=await fetch(url,{cache:"no-store",credentials:"same-origin",signal:c.signal,
        headers:url.startsWith("https://api.github.com/")?{Accept:"application/vnd.github.raw+json"}:{}});
      return r.ok && adopt(await r.json());
    } catch {return false;} finally {clearTimeout(timer);}
  }
  function showTime(){
    scanHeader(scan?.at,!!error || !scan);
    if(!error && scan?.partial) $("#scanInfo").dataset.state="late";
  }
  function status() {
    if(!here()) return;
    showTime();
    const notes=[];
    if(error) notes.push(error);
    if(scan && !error && stale()) notes.push("Skan ma ponad 90 minut. Wstrzymano oznaczanie okazji do czasu aktualizacji.");
    if(scan?.partial && scan.scanned!==scan.reported)
      notes.push(`Lista zmieniała się w czasie skanu. Na starcie ${tc(scan.reported)} aukcji, odczytano ${tc(scan.scanned)} unikalnych. Możliwe braki.`);
    if(scan?.partial && scan.scanned===scan.reported) notes.push("Częściowy odczyt. Pominięte lub nieaktualne pozycje: "+tc(scan.skipped??0)+".");
    $("#banner").innerHTML=notes.map(s=>`<div class="note">${esc(s)}</div>`).join("");
  }
  async function read(fresh) {
    const repo=repository(), at=scan?.at;
    const raw=repo?`https://raw.githubusercontent.com/${repo}/bazaar-data/flips.json?v=${fresh?Date.now():Math.floor(Date.now()/300000)}`:"flips.json";
    const api=repo?`https://api.github.com/repos/${repo}/contents/flips.json?ref=bazaar-data`:"";
    let success=false;
    for(const url of (fresh?[api,raw]:[raw,api])) if(url && await get(url)) { success=true; break; }
    checked=Date.now();
    error=success?"":scan?"GitHub nie zwrócił aktualizacji. Pokazuję ostatni zapis.":"Brak skanu. Użyj przycisku „Odśwież”, gdy GitHub zakończy przebieg.";
    if(success && scan) save_("flipScan",scan);
    if(!here()) return;
    status();
    if(!scan) { view.innerHTML=empty("Brak dostępnych aukcji do analizy."); return; }
    if(!$("#flip-root")) mount();
    else if(at!==scan.at || fresh || lastKey!==timing()) results();
    if(success && fresh) $("#banner").insertAdjacentHTML("beforeend",`<div class="note">${at===scan.at?"To ostatni dostępny skan":"Wczytano skan"} z ${when(scan.at)}. Plan skanów co ${planMinutes} min.</div>`);
  }
  function refresh(fresh=false) {
    if(loading) return loading;
    if(!fresh && Date.now()-checked<60000) return Promise.resolve();
    loading=read(fresh).finally(()=>{loading=null;});
    return loading;
  }
  async function open() {
    if(!initialized) {
      f={...defaults,...load_("flipPrefs",{}),query:""};
      adopt(load_("flipScan",null));
      initialized=true;
      if(document.querySelector("meta[name=repository]")) {
        if(!scan) view.innerHTML=empty("Wczytuję skan rynku…");
        await get("initial-flips.json");
      }
    }
    if(!here()) return;
    status();
    if(scan) { if(!$("#flip-root")) mount(); else tick(); }
    else view.innerHTML=empty(error||"Wczytuję skan rynku…");
    await refresh();
  }
  function field(key,title,max,min=0) {
    return `<label>${title}<input type="number" inputmode="numeric" min="${min}" max="${max}" step="1" value="${esc(f[key])}" data-flip="${key}"></label>`;
  }
  function select(key,title,options) {
    return `<label>${title}<select data-flip="${key}">${Object.entries(options).map(([v,t])=>
      `<option value="${v}" ${v===f[key]?"selected":""}>${t}</option>`).join("")}</select></label>`;
  }
  function mount() {
    view.innerHTML=`<section id="flip-root">
      ${FlipLog.nav()}
      <div class="fh-title"><div><h2>Flipy <span>do 10 000 TC</span></h2>
        <p>Limit zakupu uwzględnia zysk i opłaty. Góra wyceny to Q3, czyli trzeci kwartyl podobnych sprzedaży.</p></div>
        <button data-fact="reset">Resetuj filtry</button></div>
      <div id="fh-stats"></div>
      <div class="fh-controls">
        <details class="fh-fin" ${innerWidth>=760?"open":""}><summary id="fh-terms">Koszty i cel</summary>
        <div class="fh-criteria">
        ${field("budget","Budżet (TC)",10000,57)}
        ${field("target","Min. zysk (TC)",100000)}
        ${field("extra","Inne koszty (TC)",10000)}
        ${select("basis","Odsprzedaż",{low:"Ostrożna (Q1)",mid:"Mediana"})}
        ${select("horizon","Koniec aukcji",{all:"Dowolny termin","6":"Do 6 godzin","24":"Do 24 godzin","48":"Do 48 godzin"})}
        </div></details>
        <div class="fh-filters"><div class="fh-vocs" role="group" aria-label="Profesja">
        ${["all",...professions].map(k=>`<button data-fvoc="${k}" aria-pressed="${f.voc===k}">${k==="all"?"Wszystkie":k}</button>`).join("")}
        </div><label class="fh-search"><input type="search" aria-label="Postać lub świat" placeholder="Postać lub świat" data-flip="query" value="${esc(f.query)}"></label></div>
      </div>
      ${presetPanel("flip")}
      <div class="fh-tools">
      ${select("show","Pokaż",{fit:"Spełniają cel",all:"Wszystkie w budżecie",priced:"Z wyceną",unknown:"Bez wyceny"})}
      ${select("sortBy","Sortuj",{end:"Najbliższy koniec",gain:"Największy zysk",buy:"Najniższe wejście",roi:"Najwyższy zwrot",liquidity:"Najczęściej sprzedawane"})}
      <div id="fh-count" role="status"></div></div>
      <div id="fh-list"></div>
      <div id="fh-pages"></div>
      <details class="fh-info"><summary>Jak liczymy wycenę i limit licytacji?</summary>
        <p>Porównujemy zakończone aukcje z ofertą w archiwum tibiagram z ostatnich 120 dni. Wybieramy do 30 różnych postaci o tej samej profesji i głównym skillu, z różnicą do 12% poziomu i do 4 punktów skilla. Zestawiamy światy o tym samym typie PvP, kolorze BattlEye i zasadach transferu.</p>
        <p>Przy wyborze najbliższych porównań uwzględniamy też region, świat, wydane charm points, boss points i ML u RP i EM, gdy są dostępne. Poniżej 5 porównań nie podajemy wyceny. Q1 to dolny kwartyl cen sprzedaży. Mediana to środkowa cena. Żadna nie gwarantuje sprzedaży.</p>
        <p>Odsetek z kupcem obejmuje wszystkie rozstrzygnięte aukcje spełniające te same warunki poziomu, skilla, profesji i typu świata z 120 dni. Liczymy każde wystawienie, również ponowne. Pomijamy anulowane, bez wyniku i tę samą postać. Od 10 aukcji pokazujemy procent. To historia grupy przy różnych cenach, nie szansa na konkretną odsprzedaż.</p>
        <p>Wejście to minimum bez ofert albo widoczna oferta + 1 TC. Ukryty limit innego gracza może być wyższy. Od ceny odsprzedaży odejmujemy 12% prowizji zaokrąglonej w dół, 50 TC za jedno wystawienie, koszt zakupu i inne koszty. Każde kolejne wystawienie kosztuje kolejne 50 TC. Limit zakupu uwzględnia Twój budżet i minimalny zysk.</p>
        <p>Domyślnie zakładamy odsprzedaż na tym samym świecie. Transfer, przygotowanie postaci lub ponowne wystawienie dolicz w innych kosztach. Ekwipunek, rzadkie dodatki i questy sprawdź samodzielnie. TC z odsprzedaży mogą być czasowo nieprzenoszalne.</p>
        <p>Źródłem ofert jest Exiva Trade. Wyceny portali nie wpływają na wynik. Ustawienia są zapisywane lokalnie. Zakładka nie składa ofert.</p>
      </details><p id="fh-source"></p></section>`;
    const root=$("#flip-root");
    root.addEventListener("input",input);
    root.addEventListener("change",input);
    root.addEventListener("click",click);
    results();
  }
  function input(e) {
    const el=e.target, key=el.dataset.flip;
    if(el.dataset.calc) {
      el.closest(".fh-row").dataset.custom="true";
      const area=el.closest(".fh-calc"), amount=+$("[data-calc=bid]",area).value,
        resale=+$("[data-calc=sale]",area).value, out=$("output",area);
      if(![...area.querySelectorAll("input")].every(i=>i.value && i.validity.valid)) {
        out.textContent="Sprawdź zakres kwot.";return;
      }
      const g=net(resale,f.extra)-amount;
      out.innerHTML=`<span class="${g>=f.target?"good":g<0?"bad":""}">${signed(g)} TC netto</span><br>${salePlan(amount,f.extra,f.target)}`;
      return;
    }
    if(!key) return;
    if(el.type==="number") {
      const v=el.value?Math.round(+el.value):defaults[key];
      f[key]=Math.max(+el.min,Math.min(+el.max,v));
      if(e.type==="change") el.value=f[key];
    } else f[key]=el.value;
    page=0;
    save_("flipPrefs",{...f,query:""});
    results();
  }
  function click(e) {
    const btn=e.target.closest("button");
    if(!btn) return;
    const d=btn.dataset;
    if(d.fact==="reset") {
      f={...defaults};page=0;save_("flipPrefs",f);mount();return;
    }
    if(d.fvoc) {
      f.voc=d.fvoc;page=0;
      for(const b of view.querySelectorAll("[data-fvoc]")) b.setAttribute("aria-pressed",b.dataset.fvoc===f.voc);
      save_("flipPrefs",{...f,query:""});
    } else if(d.fpage) page+=+d.fpage;
    else if(d.fshow) {f.show=d.fshow;page=0;$("[data-flip=show]").value=d.fshow;}
    else return;
    results();
    if(d.fpage) $(".fh-tools").scrollIntoView({block:"start"});
  }
  function expanded(a) {
    const stats=a.sale?
      `<div class="fh-comps">
        <h3>${a.n} podobnych sprzedaży</h3>
        <div class="fh-range">${[["low","Q1"],["mid","Mediana"],["high","Q3"]].map(([key,l])=>
        `<div class="${f.basis===key?"fh-chosen":""}">${l}<b>${tc(a[key])}</b></div>`).join("")}</div>
        <p>${a.n<10?"Mała próba. ":""}${a.high>2*a.low?"Duży rozrzut cen. ":""}${a.peak?"Najwyższa sprzedaż w próbie <strong>"+coins(a.peak)+"</strong>. ":""}Q3 to górna wycena. Na limit wpływa wybrany wariant odsprzedaży.</p>
      </div>
      <div class="fh-bill"><h3>Rozliczenie w TC</h3>
        ${[["Odsprzedaż",tc(a.sale)],["Prowizja 12%","−"+tc(commission(a.sale))],["Wystawienie","−50"],
          ["Zakup","−"+tc(a.buy)],["Inne koszty",signed(-f.extra)],["Zysk netto",signed(a.gain)]].map(([k,v])=>`<div>${k}<b>${v}</b></div>`).join("")}
      </div>`:
      `<div class="fh-comps"><h3>Brak wyceny</h3><p>Porównywalne sprzedaże: ${a.n} z wymaganych 5. Możesz wpisać własny scenariusz odsprzedaży.</p></div>`;
    return `<div class="fh-details">${stats}
      <div class="fh-calc"><h3>Twój scenariusz</h3>
        <div><label>Zakup (TC)<input type="number" inputmode="numeric" min="57" max="9999999" data-calc="bid" value="${a.buy}"></label>
        <label>Sprzedaż (TC)<input type="number" inputmode="numeric" min="57" max="9999999" data-calc="sale" value="${a.sale||""}" placeholder="Cena"></label></div>
        <output>${a.sale?`${signed(a.gain)} TC netto<br>${salePlan(a.buy,f.extra,f.target)}`:"Wpisz cenę odsprzedaży"}</output>
        <a class="btn primary" href="${auctionUrl(a.id)}" rel="noopener noreferrer" target="_blank">Sprawdź aukcję ↗</a>
      </div>
      <p class="fh-foot"><b>Płynność w 120 dni</b> · ${flow(a)}</p>
      <p class="fh-foot">${a.has_bid?"Aktualna oferta":"Minimum bez ofert"} ${coins(a.bid)} · odczyt ${when(a.seen)} · wydane CP ${tc(a.spent)} · BP ${tc(a.bp)}. Sprawdź bieżącą cenę na Tibia.com przed licytacją.</p>
    </div>`;
  }
  function row(a,opened) {
    const eligible=a.fit && !a.outdated;
    const name=esc(a.name), label=skills[a.skill]||"Skill";
    const tag=a.outdated?"Stary odczyt":a.n<5?"Brak wyceny":a.n<10?"Tylko "+a.n+" spr.":a.high>2*a.low?"Rozrzut > 2×":`${tc(a.n)} sprzedaży`;
    const cell=(title,main,extra,cls="")=>`<div class="fh-cell ${cls}"><span>${title}</span><b>${main}</b><small>${extra}</small></div>`;
    return `<details class="fh-row" data-fid="${a.id}" ${opened?"open":""}>
      <summary class="fh-grid">
        <div class="fh-person"><div class="fh-portrait ${a.voc}">${a.voc}</div><div><b>${name}</b>
          <small>${tc(a.level)} lvl · ${esc(a.world)} · ${label} ${tc(a.value)}</small>${flow(a,true)?`<small class="fh-liquidity">${flow(a,true)} · ${tc(liquidity(a).total)} aukcji</small>`:""}${a.sale&&(a.n<10||a.high>2*a.low||a.outdated)?`<small class="warn">${tag}</small>`:""}</div></div>
        ${cell("Wejście",tc(a.buy),a.has_bid?"Oferta + 1":"Bez ofert")}
        ${cell("Odsprzedaż",a.sale?tc(a.sale):"–",a.sale?"Góra "+tc(a.high):tag,a.n<10||a.high>2*a.low||a.outdated?"fh-caution":"")}
        ${cell("Max zakup",a.cap>=57?tc(a.cap):"–",!a.sale?"Brak danych":a.cap<57?"Poza celem":a.cap>=a.buy?(a.cap===f.budget?"Budżet":"Cel "+tc(f.target)):"Za drogo","fh-cap")}
        ${cell("Zysk netto",a.sale?signed(a.gain):"–",a.sale?`${(a.gain*100/(a.buy+50+f.extra)).toFixed(1).replace(".",",")}% zwrotu`:"Brak danych",eligible?"fh-win":a.gain<0?"fh-loss":"")}
        <div class="fh-cell fh-clock"><b data-fend="${esc(a.end)}">${left(a.end)}</b><small>${when(a.end)}</small></div>
        <svg class="fh-arrow" viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7 5 5 5-5"/></svg>
        <div class="fh-plan">${a.outdated?"Sprawdź aktualny bid · ":""}Przy wejściu za ${tc(a.buy)} TC · sprzedaż od <b>${coins(required(a.buy,f.target,f.extra))}</b> dla zysku ${coins(f.target)}</div>
      </summary>${expanded(a)}</details>`;
  }
  function results() {
    if(!scan || !here() || !$("#flip-root")) return;
    $("#fh-terms").textContent=coins(f.budget)+" · zysk "+coins(f.target)+" · "+(f.basis==="low"?"Q1":"mediana")+
      (f.extra?" · koszty "+coins(f.extra):"")+(f.horizon==="all"?"":" · do "+f.horizon+" h");
    const query=f.query.trim().toLowerCase(), now=Date.now(), isStale=stale();
    const pool=scan.rows.filter(a=>active(a) && (f.voc==="all"||a.voc===f.voc)
      && (f.horizon==="all"||Date.parse(a.end)-now<=+f.horizon*3600000)
      && (!query||[a.name,a.world].some(s=>s.toLowerCase().includes(query))))
      .map(a=>({...price(a,f),outdated:isStale||old(a)})).filter(a=>a.buy<=f.budget);
    const fit=pool.filter(a=>a.fit && !a.outdated);
    const count=pool.filter(a=>a.sale).length;
    const stats=[["W budżecie",pool.length],["Z wyceną",count],["Spełniają cel",fit.length],
      ["Z celem do 24 h",fit.filter(a=>Date.parse(a.end)-now<=86400000).length]];
    $("#fh-stats").innerHTML=stats.map(([k,v])=>`<div><span>${k}</span><strong>${tc(v)}</strong></div>`).join("");
    const list=f.show==="fit"?fit:pool.filter(a=>f.show==="all"||(f.show==="unknown"?!a.sale:a.sale));
    const key=a=>f.sortBy==="liquidity"?(liquidity(a)?.total>=10?-liquidity(a).rate:1):f.sortBy==="gain"?-(a.gain??-Infinity):f.sortBy==="buy"?a.buy:
      f.sortBy==="roi"?-(a.gain??-Infinity)/(a.buy+50+f.extra):Date.parse(a.end);
    list.sort((a,b)=>key(a)-key(b)||(b.gain??-Infinity)-(a.gain??-Infinity)||a.id-b.id);
    const total=list.length, maxPage=Math.max(0,Math.ceil(total/20)-1);
    page=Math.min(maxPage,Math.max(0,page));
    const start=page*20, rows=list.slice(start,start+20);
    const opened=new Map([...view.querySelectorAll(".fh-row[open]")].map(r=>[+r.dataset.fid,
      r.dataset.custom==="true"?[...r.querySelectorAll("[data-calc]")].map(i=>i.value):null]));
    const capLabel=f.basis==="low"?"Q1":"mediany";
    $("#fh-count").textContent=`Wyniki · ${tc(total)} · kwoty w TC · szacunki wg ${capLabel}`;
    $("#fh-list").innerHTML=rows.length?`<div class="fh-grid fh-head"><div>Postać i świat</div><div>Wejście</div><div>Odsprzedaż</div><div>Max zakup</div><div>Zysk netto</div><div>Koniec</div><div></div></div>`+
      rows.map(a=>row(a,opened.has(a.id))).join(""):
      `<div class="fh-empty"><p>${isStale && f.show==="fit"?"Poczekaj na świeży skan lub przejrzyj ostatnie dane.":"Brak wyników dla tych ustawień."}</p>${pool.length?'<button data-fshow="all">Pokaż wszystkie w budżecie</button>':'<button data-fact="reset">Resetuj filtry</button>'}</div>`;
    for(const r of view.querySelectorAll(".fh-row[open]")){
      const values=opened.get(+r.dataset.fid);
      const inputs=[...r.querySelectorAll("[data-calc]")];
      if(values) {
        inputs.forEach((v,i)=>{v.value=values[i];});
        input({target:inputs[0]});
      }
    }
    $("#fh-pages").innerHTML=maxPage?`<button data-fpage="-1" ${!page?"disabled":""}>‹ Wstecz</button><span>${start+1}–${start+rows.length} z ${tc(total)}</span><button data-fpage="1" ${page===maxPage?"disabled":""}>Dalej ›</button>`:"";
    $("#fh-source").textContent=`Exiva Trade · ${tc(scan.scanned)} unikalnych aukcji przed filtrami${scan.skipped?" · pominięto "+tc(scan.skipped)+" z niepełnym lub starszym odczytem":""}. Archiwum tibiagram · ${tc(scan.history)} sprzedaży do ${scan.last_sale||"?"}.`;
    lastKey=timing();
  }
  function timing() {
    return [scan.at,stale(),scan.rows.filter(a=>active(a)).length,scan.rows.filter(old).length,
      ...[6,24,48].map(n=>scan.rows.filter(a=>Date.parse(a.end)-Date.now()<=n*3600000).length)].join("/");
  }
  function tick() {
    if(!here()||document.hidden||!scan||!$("#flip-root")) return;
    showTime();
    if(timing()!==lastKey && !document.activeElement?.matches("#flip-root input")) {status();results();}
    for(const el of view.querySelectorAll("[data-fend]")) el.textContent=left(el.dataset.fend);
  }
  function restorePrefs(prefs){f={...defaults,...prefs,query:""};page=0;lastKey="";}
  function applyPrefs(prefs){restorePrefs(prefs);mount();}
  const preferences=()=>({...defaults,...load_("flipPrefs",{}),query:""});
  return {open,refresh,tick,price,commission,breakEven,net,valid,liquidity,flow,restorePrefs,applyPrefs,
    preferences,scenario,required,profit};
})();

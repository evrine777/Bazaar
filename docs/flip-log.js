"use strict";
// Closed auctions come from a public file. Personal trades never leave the browser.
const FlipLog=(()=>{
  let report=null, pending=null, checked=0, failed=false, limit=20;
  const filters={period:"14",voc:"all",query:"",type:"all",sort:"recent"};
  const resultsPage=()=>location.hash==="#flipy/wyniki";
  const personal=()=>location.hash==="#flipy/moje";
  const nav=()=>`<div role="navigation" class="fl-tabs" aria-label="Flipy">${[["flipy","Trwające"],["flipy/wyniki","Zakończone"],["flipy/moje","Moje flipy"]].map(([key,title])=>
    `<a href="#${key}" ${location.hash==="#"+key?'aria-current="page"':""}>${title}</a>`).join("")}</div>`;
  const money=(v,sign=false)=>v==null?"–":(sign?signed(v):tc(v))+" TC";
  const color=n=>n==null?"":n>0?"good":n<0?"bad":"";
  const cell=(title,value,cls="",note="")=>`<div><span>${title}</span><b class="${cls}">${value}</b>${note?`<small>${note}</small>`:""}</div>`;
  const line=(title,value,cls="")=>`<div><span>${title}</span><b class="${cls}">${value}</b></div>`;
  const statusNames={sold:"Sprzedana",unsold:"Bez kupca",cancelled:"Anulowana",pending:"Czeka na wynik",unknown:"Bez wyniku"};
  const valid=data=>data?.schema===1 && Number.isFinite(Date.parse(data.at)) && Array.isArray(data.rows) &&
    data.rows.every(r=>Number.isSafeInteger(r.id) && r.id>0 && typeof r.name==="string" && typeof r.world==="string" &&
      Number.isInteger(r.bid) && r.bid>=57 && typeof r.has_bid==="boolean" && Object.hasOwn(statusNames,r.result) &&
      Date.parse(r.at)<Date.parse(r.end) && Date.parse(r.end)<=Date.parse(data.at) &&
      (r.result==="sold" ? Number.isSafeInteger(r.final)&&r.final>=r.bid:r.final==null) &&
      Number.isInteger(r.n) && (r.n<5||([r.low,r.mid,r.high].every(v=>Number.isSafeInteger(v)&&v>=57)&&r.low<=r.mid&&r.mid<=r.high))) &&
      new Set(data.rows.map(a=>a.id)).size===data.rows.length;
  const config=()=>Flips.preferences();

  async function fetchReport(fresh){
    const repo=repository(), path="flip-results.json";
    const raw=repo?`https://raw.githubusercontent.com/${repo}/bazaar-data/${path}?v=${fresh?Date.now():Math.floor(Date.now()/300000)}`:path;
    const api=repo?`https://api.github.com/repos/${repo}/contents/${path}?ref=bazaar-data`:"";
    let success=false;
    for(const url of (fresh?[api,raw]:[raw,api])){
      if(!url) continue;
      const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),12000);
      try {
        const res=await fetch(url,{cache:"no-store",signal:ctl.signal,credentials:"same-origin",
          headers:url===api?{Accept:"application/vnd.github.raw+json"}:{}});
        if(!res.ok) continue;
        const data=await res.json();
        if(!valid(data)) continue;
        if(!report || Date.parse(data.at)>=Date.parse(report.at)) report=data;
        success=true; break;
      } catch { /* try the other public source */ } finally {clearTimeout(timer);}
    }
    failed=!success;
    checked=Date.now();
    if(resultsPage() && $("#fl-results")){
      tick();
      draw();
    }
  }
  function tick(){
    if(resultsPage()) scanHeader(report?.at,failed || !report);
  }
  function refresh(fresh=false){
    if(personal()){
      if(fresh && !$("#trade-editor[open]")) drawTrades();
      return;
    }
    if(!resultsPage() || (!fresh && Date.now()-checked<60000)) return pending;
    if(!pending) pending=fetchReport(fresh).finally(()=>{pending=null;});
    return pending;
  }
  const select=(name,title,options)=>`<label>${title}<select data-log="${name}">${Object.entries(options).map(([v,label])=>
    `<option value="${v}" ${filters[name]===v?"selected":""}>${label}</option>`).join("")}</select></label>`;
  function open(){
    $("#banner").innerHTML="";
    if(personal()){
      if(!$("#trade-editor[open]")) drawTrades();
      return;
    }
    if(!resultsPage()) return;
    tick();
    if(!$("#fl-results")){
      view.innerHTML=`<section class="fl-log">${nav()}
        <h2>Zakończone aukcje</h2>
        <div id="fl-kpis"></div>
        <details class="card fl-scenario"><summary id="fl-plan"></summary>
          <div class="fl-filters" id="fl-prices"></div>
          <p class="hint">Zmiana przelicza także trwające flipy. Zakładamy jedno wystawienie za 50 TC i 12% prowizji. Twoje zapisane transakcje zostają bez zmian.</p>
        </details>
        <details class="card fl-options"><summary id="fl-options-label">Filtry i sortowanie</summary><div class="fl-filters">
          ${select("period","Koniec aukcji",{"1":"Ostatnie 24 h","7":"7 dni","14":"14 dni"})}
          ${select("voc","Profesja",Object.fromEntries(["all","EK","RP","MS","ED","EM"].map(v=>[v,v==="all"?"Wszystkie":v])))}
          ${select("type","Pokaż",{all:"Wszystkie",candidate:"W limicie w skanie",fit:"Finał + 1 w limicie",miss:"Finał + 1 za drogo",sold:"Sprzedane",unsold:"Bez kupca",waiting:"Brak wyniku",cancelled:"Anulowane",noQuote:"Bez wyceny"})}
          ${select("sort","Sortuj",{recent:"Od najnowszych",gain:"Najwyższy zysk",room:"Największy zapas",low:"Najtańszy finał"})}
          <label class="fl-query">Postać lub świat<input type="search" data-log="query" placeholder="Szukaj w historii" value="${esc(filters.query)}"></label>
        </div></details><div id="fl-results" aria-live="polite"></div><div id="fl-list"></div>
        <p class="hint">Zapisujemy aukcje widziane do 10 000 TC, także te, które później przekroczyły tę kwotę. Gdy brakuje wyniku, cel w skanie to minimalna cena odsprzedaży przy wejściu według ostatniego skanu. Wycena Q3 to górny kwartyl cen podobnych postaci. Zapisujemy go przed końcem aukcji. Limit jest przeliczany przy Twoim bieżącym celu i budżecie.</p>
        <p class="hint">Finał + 1 TC to symulacja. Maksymalna oferta zwycięzcy pozostaje ukryta. Przy braku kupca liczymy osobny wariant zakupu po minimum. Brak wyniku nie oznacza braku ofert.</p>
      </section>`;
      const c=config();
      $("#fl-prices").innerHTML=[["budget","Budżet",57,10000],["target","Min. zysk",0,100000],["extra","Inne koszty",0,10000]].map(([k,title,min,max])=>
        `<label>${title} (TC)<input type="number" inputmode="numeric" min="${min}" max="${max}" required data-fin="${k}" value="${Number(c[k])}"></label>`).join("")+
        `<label>Odsprzedaż<select data-fin="basis"><option value="low">Ostrożna (Q1)</option><option value="mid" ${c.basis==="mid"?"selected":""}>Mediana</option></select></label>`;
      $(".fl-log").addEventListener("input",change);
      $(".fl-log").addEventListener("change",change);
      $(".fl-log").addEventListener("click",action);
    }
    draw(); refresh();
  }
  function change(e){
    const el=e.target,{log,fin}=el.dataset;
    if(log && Object.hasOwn(filters,log)) filters[log]=el.value;
    else if(fin && e.type==="change"){
      if(!el.checkValidity()){el.reportValidity();return;}
      const c=config();
      c[fin]=fin==="basis"?el.value:+el.value;
      const cleaned=readFlipPrefs(c);
      save_("flipPrefs",cleaned);
      Flips.restorePrefs(cleaned);
    }else return;
    limit=20;draw();
  }
  function selection(a){
    switch(filters.type){
      case "candidate":return a.originalFit;
      case "fit":return a.result==="sold"&&a.fit;
      case "miss":return a.result==="sold"&&a.cap!=null&&!a.fit;
      case "noQuote":return a.sale==null;
      case "waiting":return ["pending","unknown"].includes(a.result);
      case "all":return true;
      default:return a.result===filters.type;
    }
  }
  function draw(){
    const c=config(), label=c.basis==="low"?"Q1":"Mediana";
    $("#fl-plan").textContent=label+" · zysk "+coins(c.target)+" · budżet "+coins(c.budget)+(c.extra?" · koszty "+coins(c.extra):"");
    const selected=k=>$('[data-log="'+k+'"]').selectedOptions[0].textContent;
    $("#fl-options-label").textContent="Filtry · "+selected("period")+" · "+(filters.voc==="all"?"":filters.voc+" · ")+selected("type")+(filters.query?" · "+filters.query:"");
    const out=$("#fl-results"),list=$("#fl-list");
    if(!report){
      out.textContent=failed?"Nie udało się pobrać historii. Spróbuj przycisku Odśwież.":"Wczytuję wyniki aukcji…";
      return;
    }
    const after=Date.now()-Number(filters.period)*86400000;
    const query=filters.query.trim().toLowerCase();
    const pool=report.rows.filter(a=>Date.parse(a.end)>=after && (filters.voc==="all"||a.voc===filters.voc) &&
      (!query||[a.name,a.world].some(v=>v.toLowerCase().includes(query)))).map(a=>Flips.scenario(a,c));
    const closed=pool.filter(x=>x.result==="sold"), valued=closed.filter(a=>a.sale);
    const count=fn=>pool.filter(fn).length;
    $("#fl-kpis").innerHTML=`<div class="fl-cells">${cell("Sprzedane",tc(closed.length))}
      ${cell("W limicie¹",valued.length?tc(valued.filter(a=>a.fit).length)+" / "+tc(valued.length):"–",valued.length?"good":"dim")}
      ${cell("Bez kupca",tc(count(a=>a.result==="unsold")))}
      ${cell("Brak wyniku",tc(count(a=>["pending","unknown"].includes(a.result))))}</div>
      <p class="hint">¹ Finał + 1 TC mieści się w limicie. Liczymy sprzedaże z wyceną. Wygrana za tę kwotę nie jest pewna.</p>`;
    const rows=pool.filter(selection);
    const key=a=>filters.sort==="low"?(a.final??Infinity):filters.sort==="room"?
      (a.cap!=null&&a.buy!=null?a.buy-a.cap:Infinity):filters.sort==="gain"?-(a.gain??-Infinity):-Date.parse(a.end);
    rows.sort((a,b)=>key(a)-key(b)||Date.parse(b.end)-Date.parse(a.end));
    const opened=new Set([...list.querySelectorAll("details[open]")].map(el=>+el.dataset.closed));
    out.textContent=(failed?"Ostatni dostępny zapis · ":"")+"Wyniki "+tc(rows.length)+" · odczyt "+when(report.at)+" · kwoty w TC";
    list.innerHTML=rows.length?rows.slice(0,limit).map(a=>closedCard(a,c,opened.has(a.id))).join("")+
      (rows.length>limit?`<button class="rMore" data-next-log>Pokaż kolejne (${Math.min(rows.length-limit,20)})</button>`:""):
      empty(report.rows.length?"Brak aukcji dla tych filtrów.":"Zbieram pierwsze wyniki. Pojawią się po zakończeniu obserwowanych aukcji.");
  }
  function closedCard(a,c,opened){
    const sold=a.result==="sold", sim=a.buy!=null;
    const tag=!sold?statusNames[a.result]:!a.sale?"Brak wyceny":a.fit?"Finał + 1 w limicie":"Finał + 1 poza limitem";
    const tagColor=sold&&a.sale?(a.fit?"good":"bad"):"dim";
    const label=a.has_bid?"Ostatni bid":"Minimum";
    const date=when(a.end);
    const pending=["pending","unknown"].includes(a.result);
    const notViable=a.cap!=null && a.cap<57;
    const plan=pending?Flips.required(a.opening,c.target,c.extra):a.needed;
    const reason=a.cap<57&&a.cap!=null?"Brak opłacalnego limitu dla wybranego zysku.":a.sale==null?"Za mało podobnych sprzedaży.":"";
    const diff=sim&&a.cap>=57?a.cap-a.buy:null;
    return `<details class="fl-closed" data-closed="${Number(a.id)}" ${opened?"open":""}>
      <summary>
        <div class="fl-title"><div><b>${esc(a.name)}</b><span>${esc(a.voc)} ${tc(a.level)} · ${esc(a.world)}</span></div>
          <div><small>${date}</small><strong class="${tagColor}">${tag}</strong></div></div>
        <div class="fl-cells">
          ${cell("Wycena Q3",tcOrDash(a.high))}
          ${cell("Max zakup",notViable?"Brak":a.cap>=57?tc(a.cap):"–",notViable?"bad":"fl-gold")}
          ${cell("Finał",tcOrDash(a.final))}
          ${cell(pending?"Cel w skanie":"Sprzedaż od",tcOrDash(plan))}
        </div>
        <div class="fl-bottom">${sim?`<span>${sold?"Finał + 1":"Minimum"} · ${money(a.buy)}</span>
          <span class="${color(a.gain)}">${a.sale?"Symulacja "+money(a.gain,true):"Bez wyceny"}</span>`:
          `<span>${label} · ${coins(a.bid)}</span><span>${a.sale?(notViable?(c.basis==="low"?"Q1 ":"Mediana ")+coins(a.sale):a.originalFit?"W limicie w skanie":"W skanie za drogo"):"Bez wyceny · "+tc(a.n)+"/5"}</span>`}<span aria-hidden="true">⌄</span></div>
        ${pending?`<small class="fl-at">Przy wejściu za ${coins(a.opening)} potrzeba ${coins(plan)} za odsprzedaż, aby zyskać ${coins(c.target)}.</small>`:""}
        ${sim&&a.sale?`<small class="fl-at">Przy odsprzedaży za ${coins(a.sale)} · ${c.basis==="low"?"Q1":"mediana"}</small>`:""}
      </summary>
      <div class="fl-more">
        <h3>Przed końcem · ${when(a.at)}</h3>
        <div class="fl-rows">
        ${line(label+" · "+when(a.seen),coins(a.bid))}
        ${line("Wejście wg skanu",coins(a.opening))}
        ${pending?line("Odsprzedaż na zero wg skanu",coins(Flips.breakEven(a.opening,c.extra)))+
          line("Na "+coins(c.target)+" zysku wg skanu",coins(plan),"fl-gold"):""}
        ${line("Wycena Q1 / mediana / Q3",a.sale?[a.low,a.mid,a.high].map(v=>tc(v)).join(" / "):"–")}
        ${a.peak?line("Najwyższa z "+tc(a.n)+" sprzedaży",coins(a.peak)):""}
        ${line("Max zakup wg "+(c.basis==="low"?"Q1":"mediany"),a.cap>=57?coins(a.cap):"–","fl-gold")}
        </div>
        ${reason?`<p class="hint">${reason}</p>`:""}
        <h3>${sold?"Wynik aukcji":statusNames[a.result]}</h3>
        <div class="fl-rows">${sold?line("Zwycięska oferta",coins(a.final)):""}
          ${sim?line(sold?"Symulowany zakup · finał + 1":"Symulowany zakup · minimum",coins(a.buy)):""}
          ${diff!=null?line(diff>=0?"Zapas do limitu":"Ponad limit",coins(Math.abs(diff)),color(diff)):""}
        </div>
        ${sim?`<h3>Plan odsprzedaży</h3><div class="fl-rows">
          ${line("Na zero",coins(a.zero))}
          ${line("Na "+coins(c.target)+" zysku",coins(a.needed),"fl-gold")}
          ${a.sale?line("Odsprzedaż wg "+(c.basis==="low"?"Q1":"mediany"),coins(a.sale))+
            line("Prowizja, wystawienie i koszty",coins(Flips.commission(a.sale)+50+c.extra))+
            line("Symulowany zysk netto",money(a.gain,true),color(a.gain)):""}</div>
          <p class="hint">${sold?"Zwycięzca mógł mieć wyższy ukryty limit.":"Bez ofert. Liczymy zakup za cenę minimalną."} Odsprzedaż jest szacunkiem.</p>`:
          `<p class="hint">${a.result==="cancelled"?"Aukcja została anulowana.":"Brak potwierdzonego wyniku. Ostatni bid nie zastępuje finału."}</p>`}
        <p class="hint">${a.source?"Wynik · "+(a.source==="tibiagram"?"tibiagram":"Exiva Trade")+" · ":""}ID ${Number(a.id)} · ${tc(a.n)} porównań</p>
        <div class="row wrap"><a class="btn" href="${auctionUrl(a.id)}" target="_blank" rel="noopener noreferrer">Tibia.com ↗</a>
        ${sold?`<button type="button" class="primary" data-bought="${Number(a.id)}">Zapisz mój zakup</button>`:""}</div>
      </div>
    </details>`;
  }
  const tcOrDash=n=>n==null?"–":tc(n);
  let seed=null;
  function action(e){
    const btn=e.target.closest("button");
    if(!btn)return;
    const d=btn.dataset;
    if("nextLog" in d){limit+=20;draw();return;}
    if(d.bought){
      const row=report?.rows.find(x=>x.id===+d.bought && x.result==="sold");
      if(!row)return;
      seed=trades().find(t=>t.auction===row.id) || {name:row.name,auction:row.id,buy:row.final,estimate:row[config().basis]??null};
      location.hash="flipy/moje";
    }
  }

  // Local, explicit confirmations only. Identify transactions by a private key, never by name.
  const positive=(v,max=9999999,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
  function validate(t){
    if(!t||typeof t.key!=="string"||!/^[a-zA-Z0-9_-]{1,60}$/.test(t.key)||typeof t.name!=="string"||
      !t.name.trim()||t.name.length>60||!positive(t.buy,9999999,57)||
      !(t.sell===null||positive(t.sell,9999999,57))||!(t.estimate===null||positive(t.estimate,9999999,57))||
      !positive(t.extra)||!positive(t.target,100000)||!positive(t.count,100,1)||
      !(t.auction===null||positive(t.auction,Number.MAX_SAFE_INTEGER,1))||
      !positive(t.updated,Date.now()+60000,1)) throw Error("Sprawdź dane transakcji i kwoty w TC.");
    const {key,name,buy,sell,extra,count,target,auction,estimate,updated}=t;
    return {key,name:name.trim(),buy,sell,extra,count,target,auction,estimate,updated};
  }
  function trades(){
    const items=load_("flipTrades",[]);
    if(!Array.isArray(items)) throw Error("Nie można odczytać zapisanych flipów.");
    return items.map(validate);
  }
  function combine(incoming){
    if(!Array.isArray(incoming)||incoming.length>1000) throw Error("Niepoprawna lista transakcji.");
    const merged=new Map(trades().map(t=>[t.key,t]));
    for(const item of incoming){
      const row=validate(item);
      const old=merged.get(row.key);
      if(!old||row.updated>old.updated) merged.set(row.key,row);
    }
    const rows=[...merged.values()];
    const ids=rows.map(t=>t.auction).filter(Boolean);
    if(new Set(ids).size!==ids.length) throw Error("Ta sama aukcja ma dwa różne wpisy w Moich flipach. Sprawdź kopię.");
    if(rows.length>1000) throw Error("Limit 1000 transakcji.");
    return rows;
  }
  function calculation(t){
    const gain=sale=>Flips.profit(sale,t.buy,t.extra,t.count);
    return {zero:Flips.required(t.buy,0,t.extra,t.count),
      needed:Flips.required(t.buy,t.target,t.extra,t.count),
      net:t.sell==null?null:gain(t.sell),forecast:t.estimate==null?null:gain(t.estimate)};
  }
  const numberField=(k,title,val,min=0,max=9999999,optional=false)=>`<label>${title}
    <input type="number" inputmode="numeric" name="${k}" min="${min}" max="${max}" ${optional?"":"required"} value="${esc(val??"")}" placeholder="${optional?"opcjonalnie":"TC"}"></label>`;
  function editor(t){
    const c=config();
    return `<details id="trade-editor" class="card fold" ${t?"open":""}><summary>${t?.key?"Edytuj transakcję":t?"Potwierdź zakup":"+ Dodaj własny zakup"}</summary>
      <form id="trade-form">
        ${t?.auction?`<p class="hint">Aukcja #${t.auction}. Sprawdź, ile zapłaciłeś, zanim zapiszesz zakup.</p>`:""}
        <div class="fl-filters">
        <label class="fl-query">Postać<input name="name" type="text" required maxlength="60" value="${esc(t?.name??"")}"></label>
        ${numberField("buy","Zakup (TC)",t?.buy,57)}
        ${numberField("target","Cel netto (TC)",t?.target??c.target,0,100000)}
        ${numberField("extra","Inne koszty (TC)",t?.extra??c.extra)}
        ${numberField("count","Liczba wystawień",t?.count??1,1,100)}
        ${numberField("estimate","Plan sprzedaży (TC)",t?.estimate,57,9999999,true)}
        ${numberField("sell","Sprzedano za (TC)",t?.sell,57,9999999,true)}
        </div>
        <p class="hint">Uwzględnij planowane wystawienie. Każde kosztuje 50 TC. Pole „Sprzedano za” uzupełnij dopiero po odsprzedaży.</p>
        <output id="trade-preview"></output><p role="alert" class="bad" id="trade-alert"></p>
        <div class="row wrap"><button type="submit" class="primary">Zapisz na urządzeniu</button><button type="button" data-cancel-trade>Anuluj</button></div>
      </form></details>`;
  }
  function tradeCard(t){
    const stat=calculation(t), closed=t.sell!=null, actual=closed?stat.net:stat.forecast;
    return `<article class="card fl-trade">
      <div class="fl-title"><div><b>${esc(t.name)}</b><span>${t.auction?"#"+t.auction+" · ":""}${closed?"Sprzedana":"Do sprzedaży"}</span></div>
        <div><small>${closed?"Wynik netto":"Planowany zysk"}</small><strong class="${color(actual)}">${money(actual,true)}</strong></div></div>
      <div class="fl-cells">${cell("Zakup",tc(t.buy))}${cell("Na zero",tc(stat.zero))}
        ${cell("Na cel",tc(stat.needed),"fl-gold")}${cell(closed?"Sprzedaż":"Plan",tcOrDash(t.sell??t.estimate))}</div>
      <p class="hint">Cel ${coins(t.target)} · wystawienia ${tc(t.count)} × 50 TC · inne koszty ${coins(t.extra)}${closed?" · prowizja "+coins(Flips.commission(t.sell)):""}</p>
      <div class="row wrap"><button data-edit-trade="${t.key}">${closed?"Edytuj":"Rozlicz lub edytuj"}</button>
      <button data-delete-trade="${t.key}">Usuń</button></div></article>`;
  }
  function drawTrades(edit=seed){
    seed=null;
    const list=trades().sort((a,b)=>Number(a.sell!=null)-Number(b.sell!=null)||b.updated-a.updated);
    const open=list.filter(t=>t.sell==null), closed=list.filter(t=>t.sell!=null);
    const total=closed.reduce((v,t)=>v+calculation(t).net,0);
    view.innerHTML=`<section class="fl-log">${nav()}<h2>Moje flipy</h2>
      <p class="hint">Twój prywatny rejestr na tym urządzeniu. Żaden wynik aukcji nie jest dopisywany jako Twój zakup automatycznie.</p>
      <div class="fl-cells fl-wallet">${cell("Otwarte",tc(open.length))}${cell("W zakupach",tc(open.reduce((s,t)=>s+t.buy,0)),"","TC")}
      ${cell("Sprzedane",tc(closed.length))}${cell("Zysk netto",closed.length?signed(total):"–",color(total),"TC")}</div>
      ${editor(edit)}<p role="alert" class="bad" id="trade-error"></p>
      ${list.length?list.map(tradeCard).join(""):empty('Wybierz „Zapisz mój zakup” w wynikach aukcji albo dodaj zakup powyżej.')}
      <p class="hint">Kopię do drugiej przeglądarki zapiszesz w <a href="#settings">Ustawieniach</a>.</p></section>`;
    const form=$("#trade-form");
    const entryKey=edit?.key||crypto.randomUUID?.()||("t"+Date.now().toString(36)+Math.random().toString(36).slice(2));
    function read(){
      const values=new FormData(form);
      const n=k=>values.get(k)===""?null:Number(values.get(k));
      return validate({key:entryKey,name:values.get("name"),auction:edit?.auction??null,
        buy:n("buy"),sell:n("sell"),extra:n("extra"),count:n("count"),target:n("target"),estimate:n("estimate"),updated:Math.max(Date.now(),(edit?.updated||0)+1)});
    }
    function preview(){
      const dest=$("#trade-preview");
      try{
        const t=read(),s=calculation(t);
        dest.textContent="Na zero "+coins(s.zero)+" · na cel "+coins(s.needed)+
          (s.net!=null?" · zysk netto "+money(s.net,true):s.forecast!=null?" · planowany zysk "+money(s.forecast,true):"");
      }catch{dest.textContent="";}
    }
    form.addEventListener("input",preview);
    form.addEventListener("submit",e=>{
      e.preventDefault();
      try{
        const row=read();
        const all=combine([row]);
        localStorage.setItem("bh.flipTrades",JSON.stringify(all));
        drawTrades();
      }catch(err){$("#trade-alert").textContent=err.message;}
    });
    $(".fl-log").addEventListener("click",e=>{
      const d=e.target.closest("button")?.dataset;
      if(!d)return;
      if("cancelTrade" in d){drawTrades();return;}
      if(d.editTrade){
        drawTrades(list.find(t=>t.key===d.editTrade));
        $("#trade-editor").scrollIntoView({block:"start"});return;
      }
      if(d.deleteTrade && confirm("Usunąć ten wpis z Moich flipów na tym urządzeniu?")){
        try{localStorage.setItem("bh.flipTrades",JSON.stringify(trades().filter(t=>t.key!==d.deleteTrade)));drawTrades();}
        catch(err){$("#trade-error").textContent=err.message;}
      }
    });
    preview();
  }
  return {nav,open,tick,refresh,valid,trades,combine,calculation};
})();

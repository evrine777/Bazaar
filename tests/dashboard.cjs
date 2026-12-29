// Run via node tests/dashboard.cjs [path/to/data.json]. No network or browser dependency.
"use strict";
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../docs/app.js"), "utf8");
const noop = () => {};
const view = {addEventListener:noop};
const ctx = vm.createContext({
  document:{querySelector:()=>view,addEventListener:noop},
  location:{hostname:"localhost", href:"http://localhost/", hash:""},
  innerWidth:393, addEventListener:noop, setInterval:noop,
  input:process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : null,
  assert, console, URL
});
vm.runInContext(source.replace(/boot\(\);\s*$/, ""),ctx);
vm.runInContext(`
const now = new Date().toISOString();
const regular = {id: 1, transfer:"TAK", transfer_kind:"regular", value:13560,
  extra_cost:750, bid:9999, total_tc:10749, max_bid:10160, source_at:now,
  end_utc:new Date(Date.now()+3600000).toISOString()};
const express = {...regular,id:2, transfer_kind:"express", extra_cost:1500, max_bid:9410,
  total_tc:11499,waiting:{extra_cost:750,total_tc:10749,max_bid:10160}};
const unknown = {...regular,id:3, transfer_kind:"unknown",transfer:"?",extra_cost:null,max_bid:null,total_tc:null};
DATA={auctions:[regular,express,unknown],costs:{transfer:750,express_transfer:1500},status:{fresh:true,last_ok:now}};
assert.equal(validScan(DATA),false);
assert.equal(room(regular),161);
ui.filters={budget:10800};
assert.equal(bidLimit(regular),10050);
assert.equal(room(regular),51);
assert.equal(underMax(regular),true);
assert.equal(matches(find(2)),false);
assert.equal(matches(unknown),false);
assert.equal(bidLimit(unknown),null);
assert.equal(bidLimit({...regular,value:null}),null);
assert.equal(bidLimit({...regular,transfer:"NIE"}),null);
ui.wait=true;
assert.equal(total(find(2)),10749);
assert.equal(room(find(2)),51);
assert.equal(matches(find(2)),true);
assert.equal(total(express),11499);
ui.filters={budget:11499};
assert.equal(matches(unknown),true);
assert.equal(matches({...regular,transfer_kind:"blocked",extra_cost:null}),false);
assert.equal(underMax({...regular,bid:10160}),true);
assert.equal(underMax({...regular,bid:10161}),false);
assert.equal(verdict({...regular,source_at:"2001-01-01T10:00:00Z"})[0],"check");
assert.equal(verdict({...regular,bid:20000,source_at:"2001-01-01T10:00:00Z"})[0],"no");
assert(!closedTable([{id:5,status:"pending",bid:12345}]).includes("niesprzedana"));
assert(closedTable([{id:5,status:"pending",bid:12345}]).includes("Brak wyniku"));
DATA.auctions.push({...regular,id:4,end_utc:"2001-01-01T10:00:00Z"});
assert.equal(find(4),undefined);
console.log("Pass: budget, transfer, fallback, stale and expired auctions");
ui.filters={};
const doubt={...regular,value:29000,max_bid:25000,similar:{n:5,median:26000},asking:{n:33,median:28000}};
assert.equal(uncertain(doubt),false);
assert.equal(uncertain({...doubt,value:30000,similar:{n:5,median:25000}}),true);
assert.equal(verdict({...doubt,similar:{n:5,median:25000}})[0],"check");
assert(verdict({...doubt,similar:{n:5,median:25000}})[1].includes("niepewny"));
assert.equal(verdict(doubt)[0],"yes");
assert.equal(verdict({...doubt,bid:26000,similar:{n:5,median:25000}})[0],"no");
assert(similarInfo(doubt).includes("bez kupca"));
assert.equal(similarInfo(regular),"");
const results=[{id:1,name:"A",value:11000,price:10000,sold:true},{id:2,name:"B",value:9000,price:10000,sold:true},
  {id:3,name:"C",value:20000,price:15000,sold:false},{id:4,name:"D",value:12000,price:13000,sold:false}];
const s=accuracyStats(results);
assert.equal(s.sold,2); assert.equal(s.close,2); assert.equal(s.unsold,2); assert.equal(s.overpriced,1);
assert(Math.abs(s.error-0.1)<1e-9); assert(Math.abs(s.bias)<1e-9);
DATA.accuracy=results;
assert(accuracyCard().includes("Za mało wyników"));
assert(!/undefined|NaN/.test(accuracyCard()));
DATA.accuracy=[];
assert(accuracyCard().includes("Czekam na pierwsze wyniki"));
// Druga kwota: między limitem okazji a ceną podobnych postaci cena jest rynkowa, nie za wysoka.
const two={...regular,value:29000,max_bid:20000,market_bid:24000,similar:{n:8,median:26000,days:45}};
assert.equal(marketLimit(two),24000);
assert.equal(verdict({...two,bid:20000})[0],"check");
assert.equal(verdict({...two,bid:19000})[0],"yes");
assert.equal(verdict({...two,bid:23000})[0],"fair");
assert.equal(group({...two,bid:23000}),"fair");
assert.equal(verdict({...two,bid:24001})[0],"no");
assert(verdict({...two,bid:24001})[1].includes("ponad rynek"));
assert(decision({...two,bid:23000}).includes("Rynkowo do"));
assert(rail({...two,bid:23000}).includes("fairZone"));
assert(decision({...two,market_bid:18000,bid:19000}).includes("Celuj w niższą"));
assert(!/undefined|NaN/.test(decision({...two,market_bid:null,similar:null,bid:21000})));
assert.equal(verdict({...two,market_bid:null,bid:21000})[0],"no");
console.log("Pass: similar prices, doubtful estimate, valuation check");
const knight={value:11270,value_low:9430,value_high:12590,value_target:9600,world:"Vunira",sword:125,level:711,bid:9999};
assert(/ok\\. 11.?270 TC/.test(forecast(knight)));
assert(forecast(knight).includes("Wysoki sword"));
assert(!forecast({...knight,level:950}).includes("Wysoki sword"));
assert(forecast({...knight,bid:12000}).includes("powyżej"));
assert.equal(forecast({...knight,value:null}),"");
assert(worth(knight).includes("Celeście") && !worth(knight).includes("Vunira"));
assert.equal(worth({...knight,world:"Celesta"}),"");
console.log("Pass: auction price forecast");
const listing={...regular,name:"Test One",level:811,confidence:"mocna",
  exiva:{median:45678},exiva_quote:{low:6000,high:30000,label:"arbitrage",access:"account",tc:12345},
  exevo_quote:{access:"pro"}};
const baseline=JSON.stringify(listing);
const before=bidLimit(listing);
assert.equal(quote(listing,"exiva").tc,null);
assert.equal(quoteText(quote(listing,"exiva"),true),"6–30 tys.");
assert.equal(quoteText(quote(listing,"exevo")),"Tylko Pro");
assert.equal(quote({...listing,exiva_quote:null},"exiva").tc,null);
assert.equal(quote({...listing,exiva_quote:{tc:0,low:12,high:8}},"exiva").low,null);
assert(!quoteDetail(listing).includes("względem naszej"));
assert.equal(quoteLink(listing,"exiva"),"https://exivatrade.com/app.html#auction=1");
assert.equal(quoteLink(listing,"exevo"),"https://www.exevopan.com/?nicknameFilter=Test%20One");
for(const v of ["13 100","13,100 TC","13.100","13100"]) assert.equal(parsePortalTC(v),13100);
for(const v of ["0","-400","12.5k","6–12 tys.","5000 4000","123,12","Bid 12,000","1e5","1,5"]) assert.equal(parsePortalTC(v),null);
const sample=["Test One","Go to character page","Level 811 - Elite Knight","Minimum Bid","9,999","Estimated price:"];
const snippet=sample.concat(["11,234","124","Sword"]).join("\\n");
assert.equal(exevoMatches(snippet,[listing])[0].amount,11234);
assert.equal(exevoMatches(snippet,[listing,listing]).length,0);
assert.equal(exevoMatches(snippet.replace("811","810"),[listing]).length,0);
assert.equal(exevoMatches(snippet.replace("11,234","exclusive for Exevo Pro"),[listing]).length,0);
assert.equal(exevoMatches(snippet+"\\n"+snippet.replace("11,234","11,235"),[listing]).length,0);
imported["1.exevo"]={tc:35000,name:"Test One",at:now,end:listing.end_utc};
assert.equal(quote(listing,"exevo").tc,35000);
assert.equal(quote({...listing,id:22},"exevo").tc,null);
assert.equal(quote({...listing,exevo_quote:{tc:31400}},"exevo").tc,31400);
assert(quoteDetail(listing).includes("względem naszej"));
assert.equal(bidLimit(listing),before);
assert.equal(JSON.stringify(listing),baseline);
delete imported["1.exevo"];
const payload={v:1,t:Date.now(),pages:2,partial:false,entries:[[1,19000],[999,15000]]};
const hash="#ep-sync="+encodeURIComponent(JSON.stringify(payload));
const decoded=decodeExevoFragment(hash);
assert.equal(decoded.values.get(1),19000);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...payload,t:Date.now()-1900000}))),null);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...payload,entries:[[1,19000],[1,1]]}))),null);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...payload,entries:[[1,"19000"]]}))),null);
const v2={...payload,v:2,seen:22,locked:2,entries:[]};
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify(v2))).values.size,0);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify(v2))).seen,22);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v2,locked:23}))),null);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v2,seen:1,entries:payload.entries}))),null);
const v3={...payload,v:3,pages:12,seen:120,locked:2};
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify(v3))).pages,12);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify(v3))).seen,120);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v3,pages:30}))).pages,30);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v3,pages:31}))),null);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v3,v:2}))),null);
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v3,stop:"timeout"}))).stop,"timeout");
assert.equal(decodeExevoFragment("#ep-sync="+encodeURIComponent(JSON.stringify({...v3,stop:"<b>unsafe</b>"}))).stop,"");
const synced=syncEntries(decoded,[listing],{});
assert.equal(synced.matched,1);
assert.equal(synced.saved,1);
assert.equal(synced.next["1.exevo"].method,"sync");
assert.equal(syncEntries(decoded,[{...listing,exevo_quote:{tc:20000}}],{}).saved,0);
assert.equal(syncEntries(decoded,[listing],{"1.exevo":{tc:20000,at:new Date(Date.now()+1000).toISOString()}}).saved,0);
assert.equal(JSON.stringify(listing),baseline);
console.log("Pass: bookmark payload, auction ID, public price priority, update date");
console.log("Pass: independent sources, missing quotes, price import, validation, auction identity");

if(input) {
  assert(validScan(input));
  assert(!validScan({...input,auctions:[...input.auctions,null]}));
  DATA=input;
  // Render the state as of collection even when a historical snapshot is used.
  Date.now=()=>Date.parse(DATA.generated_at);
  ui.watch.add=live().map(a=>a.id);
  ui.compare=ui.watch.add.slice(0,3);
  for (const wait of [false,true]) {
    ui.wait=wait;
    ui.filters={};
    ui.compact=false;
    const rows=live();
    const pages = [ranking(),radarView(),marketView(),compare(),watchList(),settings(),...rows.map(a=>detail(a.id))];
    ui.compact=true;
    pages.push(ranking());
    location.hash="#wyceny";
    const prices=ranking();
    pages.push(prices);
    if(rows.length) {
      for(const token of ["Nasz model", "Exevo Pan", "Exiva Trade", "Import z Exevo Pan"])
        assert(prices.includes(token));
      assert.equal((prices.match(/class="card qEntry"/g)||[]).length,rows.length);
    }
    location.hash="";
    for(const html of pages) {
      assert(!/undefined|NaN|\\[object Object\\]/.test(html));
    }
    for (const a of rows) {
      if (a.extra_cost!=null && a.bid!=null) assert.equal(total(a),a.bid+a.extra_cost);
      if (a.transfer==="TAK" && a.max_bid!=null) assert.equal(bidLimit(a),Math.min(a.max_bid,a.market_bid??Infinity));
      if (a.waiting) assert.equal(a.extra_cost,wait?DATA.costs.transfer:DATA.costs.express_transfer);
      assert(card(a).includes(overall(a)));
      assert(compact(a).includes(overall(a)));
      assert(detail(a.id).includes(overall(a)));
    }
    console.log("Pass:",pages.length,"views,",rows.length,"auctions, wait =",wait);
  }
}
`,ctx);

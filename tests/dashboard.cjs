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
  location:{hostname:"localhost", hash:""},
  innerWidth:393, addEventListener:noop, setInterval:noop,
  input:process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : null,
  assert, console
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
assert(!closedTable([{id:5,status:"pending",bid:12345}]).includes("niesprzedana"));
assert(closedTable([{id:5,status:"pending",bid:12345}]).includes("Brak wyniku"));
DATA.auctions.push({...regular,id:4,end_utc:"2001-01-01T10:00:00Z"});
assert.equal(find(4),undefined);
console.log("Pass: budget, transfer, fallback, stale and expired auctions");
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
    const pages = [ranking(),marketView(),compare(),watchList(),settings(),...rows.map(a=>detail(a.id))];
    ui.compact=true;
    pages.push(ranking());
    for(const html of pages) {
      assert(!/undefined|NaN|\\[object Object\\]/.test(html));
    }
    for (const a of rows) {
      if (a.extra_cost!=null && a.bid!=null) assert.equal(total(a),a.bid+a.extra_cost);
      if (a.transfer==="TAK" && a.max_bid!=null) assert.equal(bidLimit(a),a.max_bid);
      if (a.waiting) assert.equal(a.extra_cost,wait?DATA.costs.transfer:DATA.costs.express_transfer);
      assert(card(a).includes(overall(a)));
      assert(compact(a).includes(overall(a)));
      assert(detail(a.id).includes(overall(a)));
    }
    console.log("Pass:",pages.length,"views,",rows.length,"auctions, wait =",wait);
  }
}
`,ctx);

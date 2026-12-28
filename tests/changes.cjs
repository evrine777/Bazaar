"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict"),path=require("node:path");
const app=fs.readFileSync(path.join(__dirname,"../docs/app.js"),"utf8");
const ctx=vm.createContext({document:{querySelector:()=>({addEventListener(){}}),addEventListener(){}},
  assert,innerWidth:393,location:{hash:"#zmiany"},addEventListener(){},setInterval(){}});
vm.runInContext(app.replace(/boot\(\);\s*$/,""),ctx);
vm.runInContext(`
const now=Date.parse("2026-12-28T15:00:00Z");
Date.now=()=>now;
const at=h=>new Date(now+h*3600000).toISOString();
const ek={id:99, name:"A & B",world:"Celesta",level:830,first_seen:at(-25),end_utc:at(2),
  transfer:"TAK",transfer_kind:"regular",extra_cost:750,bid:4201,max_bid:5300,value:7500,
  total_tc:4951,source_at:at(-1),bid_history:[
    {type:"Minimum Bid",bid:1501,t:at(-25)},
    {type:"Current Bid",bid:1501,t:at(-20)},
    {type:"Current Bid",bid:1501,t:at(-19)},
    {type:"Current Bid",bid:4201,t:at(-3)}]};
const data=movements([ek],24);
assert.equal(data.length,2);
assert.equal(data[0].delta,2700);
assert.equal(data[0].from,1501);
assert.equal(data[1].opening,true);
assert.equal(data[1].delta,0);
assert(movement(data[1]).includes("za minimum"));
assert.equal(movements([ek],168).length,3);
assert.equal(movements([{...ek,end_utc:at(-1)}],24).length,0);
assert.equal(movements([{...ek,bid_history:ek.bid_history.slice(0,1)}],24).length,0);
assert.equal(movements([{...ek,bid_history:[],first_seen:at(-3)}],24)[0].kind,"new");
DATA={auctions:[ek],criteria:{watch_ids:[]},status:{fresh:true,last_ok:at(0)},costs:{transfer:750,express_transfer:1500}};
assert(changesView().includes("A &amp; B"));
assert(changesView().includes('href="#a/99"'));
activity.scope="watch";
assert(!changesView().includes('href="#a/99"'));
ui.watch.add.push(99);
assert(changesView().includes('href="#a/99"'));
activity.kind="new";
assert(!changesView().includes('href="#a/99"'));
activity.hours=168;
assert(changesView().includes('href="#a/99"'));
activity.scope="filtered";
ui.filters={budget:4900};
assert(!changesView().includes('href="#a/99"'));
ui.filters={budget:5000};
assert(changesView().includes('href="#a/99"'));
ui.filters={below:true};
assert(matches(ek));
assert(!matches({...ek,bid:ek.max_bid}));
assert(!matches({...ek,source_at:at(-6)}));
assert(!matches({...ek,similar:{median:5000}}));
assert(compact(ek).includes("Zwykły +750 TC"));
assert(compact(ek).includes("Razem"));
`,ctx);
console.log("Pass: ranking changes, new/first bid, price delta, window, scope, expired, budget, freshness, transfer");

"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict"),path=require("node:path");
const read=file=>fs.readFileSync(path.join(__dirname,"..",file),"utf8");
const app=read("docs/app.js"), flips=read("docs/flips.js");
const ctx=vm.createContext({document:{querySelector:()=>({addEventListener(){}}),addEventListener(){}},
  innerWidth:393,location:{hash:""},addEventListener(){},setInterval(){}});
vm.runInContext(app.replace(/boot\(\);\s*$/,""),ctx);
const step=vm.runInContext("planMinutes",ctx);
const minutes=Array.from({length:60/step},(_,i)=>i*step).join(",");
assert(read(".github/workflows/hunter-live.yml").includes('cron: "'+minutes+' * * * *"'));
assert(!/co (?:ok\. )?godzinę/.test(app+flips));
const info=ctx.scanSummary("2026-12-28T14:52:00Z",Date.parse("2026-12-28T14:58:00Z"));
assert.equal(info.text,"Skan 15:52 · plan co 30 min");
assert.equal(info.next,"16:00");assert.equal(info.elapsed,"6 min");
assert.equal(ctx.scanSummary(null,Date.parse("2026-12-28T15:00:00Z")).next,"16:30");
assert.equal(ctx.scanSummary(null,Date.parse("2026-12-28T22:59:00Z")).next,"00:00");
assert.equal(ctx.scanSummary(null).age,null);
assert.equal(ctx.scanSummary("2026-06-02T10:00:00Z",Date.parse("2026-06-02T11:04:00Z")).elapsed,"1 godz. 4 min");
console.log("Pass: active cron, 30 min, CET/CEST, next slot, overnight, no data");

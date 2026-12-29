"use strict";
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const read=file=>fs.readFileSync(path.join(__dirname,"../docs",file),"utf8");
const {Flips,FlipLog}=vm.runInNewContext(read("flips.js")+"\n"+read("flip-log.js")+"\n({Flips,FlipLog})",{load_:()=>[]});
const choices={budget:10000,target:300,extra:0,basis:"low"};
const sold={id:25,name:"Test",world:"A",n:20,low:6600,mid:7000,high:7800,bid:4800,has_bid:true,
  result:"sold",final:5000,at:"2026-12-29T11:30Z",end:"2026-12-29T12:00Z"};
const h={schema:1,at:"2026-12-29T12:20Z",rows:[sold]};
assert(FlipLog.valid(h));
for(const props of [{result:"unsold"},{at:sold.end},{final:4500},{result:"pending"},{mid:4000}])
  assert(!FlipLog.valid({...h,rows:[{...sold,...props}]}));
const a=Flips.scenario(sold,choices);
assert.equal(a.cap,5458);
assert.equal(a.buy,5001);
assert.equal(a.final,5000);
assert.equal(a.needed,6080);
assert.equal(a.zero,5739);
assert.equal(a.gain,757);
assert.equal(a.fit,true);
assert.equal(Flips.scenario({...sold,final:5458},choices).fit,false);
assert.equal(Flips.scenario({...sold,final:5457},choices).fit,true);
assert.equal(Flips.scenario({...sold,final:10000},choices).fit,false);
assert.equal(Flips.scenario({...sold,has_bid:false,result:"unsold",final:null},choices).buy,4800);
for(const result of ["pending","cancelled","unknown"]){
  const r=Flips.scenario({...sold,result,final:null},choices);
  assert.equal(r.buy,null);assert.equal(r.needed,null);assert.equal(r.gain,null);assert(!r.fit);
}
assert.equal(Flips.scenario({...sold,n:2},choices).cap,null);
const t={key:"t1",name:"One",auction:25,updated:Date.now(),buy:5000,target:300,extra:100,count:2,sell:6500,estimate:6600};
assert.equal(FlipLog.calculation(t).net,520);
assert.equal(FlipLog.calculation({...t,sell:null}).net,null);
assert.equal(FlipLog.combine([t,{...t,updated:t.updated-1,buy:9000}])[0].buy,5000);
assert.throws(()=>FlipLog.combine([t,{...t,key:"other"}]));
assert.throws(()=>FlipLog.combine([{...t,buy:1}]));
for(const count of [1,2,5]) for(const extra of [0,750,1500]) for(const goal of [0,300,1200])
  for(let buy=57;buy<=10000;buy++){
    const target=Flips.required(buy,goal,extra,count);
    assert(Flips.profit(target,buy,extra,count)>=goal);
    assert(Flips.profit(target-1,buy,extra,count)<goal);
  }
if(process.argv[2]) assert(FlipLog.valid(JSON.parse(fs.readFileSync(process.argv[2]))));
console.log("Pass: archived results, acquisition scenarios, private ledger and 268488 resale thresholds");

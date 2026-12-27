"use strict";
const vm=require("node:vm"), fs=require("node:fs"), path=require("node:path"), assert=require("node:assert/strict");
const code=fs.readFileSync(path.join(__dirname,"../docs/flips.js"),"utf8");
const {price,net,commission,breakEven,valid}=vm.runInNewContext(code+"\nFlips");
assert.equal(net(10000,0),8750);
assert.equal(commission(57),6);
const scenario={budget:10000,target:300,basis:"low",extra:0};
const sale={bid:701,has_bid:true,low:3000,mid:3376,n:30};
const check=price(sale,scenario);
assert.equal(check.buy,702);
assert.equal(check.cap,2290);
assert.equal(check.gain,1888);
assert.equal(price(sale,{...scenario,extra:750}).cap,1540);
assert.equal(price({...sale,n:4},scenario).fit,false);
assert.equal(price({...sale,bid:10000,low:50000},scenario).fit,false);
assert.equal(price({...sale,bid:10000,low:50000,has_bid:false},scenario).fit,true);
for(let purchase=57;purchase<=10000;purchase++) for(const extra of [0,50,750,1500]){
  const threshold=breakEven(purchase,extra);
  assert(net(threshold,extra)>=purchase && net(threshold-1,extra)<purchase);
}
if(process.argv[2]) {
  const d=JSON.parse(fs.readFileSync(process.argv[2]));
  assert(valid(d));
  assert.equal(new Set(d.rows.map(a=>a.id)).size,d.rows.length);
  for(const a of d.rows) {
    const r=price(a,scenario);
    assert(r.buy<=10000);
    if(r.sale)assert(r.low<=r.mid && r.mid<=r.high);
    if(r.fit)assert(r.gain>=300 && r.cap>=r.buy && r.cap<=10000);
  }
  console.log("Auctions",d.rows.length,"priced",d.rows.filter(a=>a.n>=5).length,"professions",new Set(d.rows.map(a=>a.voc)));
}
console.log("Passed: fee rounding, caps, extra costs and 39776 break-even points.");

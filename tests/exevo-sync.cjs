"use strict";
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const app=fs.readFileSync(path.join(__dirname,"../docs/app.js"),"utf8");
const feature=app.slice(app.indexOf("async function captureExevo("),app.indexOf("let pendingExevo"));
const origin="https://www.exevopan.com/";
const target="https://evrine777.github.io/Bazaar/";
const visible=()=>[{}];
function card(id,lines,shown=true){
  // Simulate real Exevo DOM: a price row/label and a separate coin value.
  const row={innerText:lines,getClientRects:visible};
  const label={innerText:"Estimated price:",getClientRects:visible,parentElement:row};
  return {
    getClientRects:()=>shown?[{}]:[],
    querySelectorAll:s=>s==="a[href]"?[{href:"https://www.tibia.com/charactertrade/?subtopic=currentcharactertrades&page=details&auctionid="+id}]:lines.includes("Estimated price")?[row,label]:[],
    // Safari can join adjacent elements: the entire card is intentionally unparseable.
    innerText:"Character Minimum Bid 12,345"+lines+"Sword 124"
  };
}
async function scenario(pages,opts={}){
  let page=opts.start||0,redirect="",clicks=0,removed=0,ticks=0;
  let alerts=[];
  const nav={getClientRects:()=>[{}],getAttribute:()=> "Go to next page",
    get disabled(){return page===pages.length-1;},click(){clicks++;page++;}};
  const first={getClientRects:()=>[{}],getAttribute:()=> "Go to first page",get disabled(){return page===0;},click(){clicks++;page=0;}};
  const doc={
    getElementById:()=>null,
    createElement:()=>({setAttribute(){},style:{},remove(){removed++;}}),
    body:{appendChild(){}},
    querySelectorAll:s=>s==="article"?(opts.delayed&&ticks<5?[card(1,"Estimated price:")]:pages[page]):s==="button[aria-label]"?[first,nav]:[]
  };
  const ctx=vm.createContext({document:doc,URL,alert:x=>alerts.push(x),
    location:{hostname:opts.host||"www.exevopan.com",href:origin,pathname:"/",assign:u=>redirect=u},
    setTimeout:fn=>{ticks++;fn();}});
  vm.runInContext(feature,ctx);
  const generator=vm.createContext({location:{href:target},URL});
  vm.runInContext(feature,generator);
  const script=vm.runInContext("bookmarkCode()",generator);
  assert(script.startsWith("javascript:"));
  assert(script.length<16000);
  // Running the same code as a bookmarklet; observe the async capture directly.
  new vm.Script(decodeURIComponent(script.slice("javascript:".length)));
  await vm.runInContext("captureExevo("+JSON.stringify(target)+")",ctx);
  const data=redirect?JSON.parse(decodeURIComponent(new URL(redirect).hash.slice(9))):null;
  if(redirect){
    const u=new URL(redirect);
    assert.equal(u.origin+u.pathname,target);
    assert.equal(u.search,"");
  }
  return {data,clicks,alerts,removed};
}
(async()=>{
  const good=await scenario([
    [card(1,"Estimated price:\n29,015"),card(2,"Estimated price:\nexclusive for Exevo Pro"),card(99,"Estimated price:\n999",false)],
    [card(3,"Estimated price: 18 777"),card(4,"Estimated price:\n22.100 TC"),card(5,"Estimated price:\n12.5k")]
  ]);
  assert.deepEqual(good.data.entries,[[1,29015],[3,18777],[4,22100]]);
  assert.equal(good.data.v,3);assert.equal(good.data.pages,2);assert.equal(good.clicks,1);assert.equal(good.data.partial,false);
  assert.equal(good.removed,1);
  const bad=await scenario([[card(2,"Estimated price:\nexclusive for Exevo Pro")]]);
  assert.deepEqual(bad.data.entries,[]);assert.equal(bad.data.locked,1);assert.equal(bad.data.seen,1);assert.equal(bad.alerts.length,0);
  const blocked=await scenario([[card(1,"Estimated price: 17,000")]],{host:"example.com"});
  assert.equal(blocked.data,null);assert.equal(blocked.clicks,0);
  const conflict=await scenario([[card(1,"Estimated price: 17,000"),card(2,"Estimated price: 12,000")],[card(1,"Estimated price: 18,000"),card(3,"Estimated price: 9,000")]]);
  assert.deepEqual(conflict.data.entries,[[2,12000],[3,9000]]);
  const screenshot=await scenario([[card(123,"Estimated price:\nTibia Coin\n13,727"),card(234,"Estimated price: 18\u202f777 TC"),card(345,"Estimated price:"),card(456,"Estimated price: 7,830 invested"),card(567,"Estimated price: exclusive for Exevo Pro"),card(678,"Minimum Bid 6,500") ]]);
  assert.deepEqual(screenshot.data.entries,[[123,13727],[234,18777]]);
  assert.equal(screenshot.data.seen,6);assert.equal(screenshot.data.locked,1);
  const delayed=await scenario([[card(1,"Estimated price: 13,727")]],{delayed:true});
  assert.deepEqual(delayed.data.entries,[[1,13727]]);
  const rewind=await scenario([[card(1,"Estimated price: 13,727")],[card(2,"Estimated price: 15,000")]],{start:1});
  assert.deepEqual(rewind.data.entries,[[1,13727],[2,15000]]);
  assert.equal(rewind.clicks,2);
  const long=await scenario(Array.from({length:12},(_,i)=>[card(i+1,"Estimated price: 13,727")]));
  assert.equal(long.data.pages,12);
  assert.equal(long.data.entries.length,12);
  assert.equal(long.data.partial,false);
  const capped=await scenario(Array.from({length:31},(_,i)=>[card(i+1,"Estimated price: 13,727")]));
  assert.equal(capped.data.pages,30);
  assert.equal(capped.data.partial,true);
  console.log("Pass: 12 pages, 30-page cap, GitHub Pages destination");
  console.log("Pass: delayed prices, restart from first page");
  console.log("Pass: Safari price-row extraction, 2-page capture, currency labels, hidden/missing prices, invested/bid exclusion, zero-result diagnostics, ID conflict, domain guard, private fragment");
})().catch(err=>{console.error(err);process.exitCode=1;});

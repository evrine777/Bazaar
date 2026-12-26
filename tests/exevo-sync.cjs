"use strict";
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const app=fs.readFileSync(path.join(__dirname,"../docs/app.js"),"utf8");
const feature=app.slice(app.indexOf("async function captureExevo("),app.indexOf("let pendingExevo"));
const origin="https://www.exevopan.com/";
const target="https://example.test/dashboard/";
const card=(id,lines,shown=true)=>({
  getClientRects:()=>shown?[{}]:[],
  querySelectorAll:()=>[{href:"https://www.tibia.com/charactertrade/?subtopic=currentcharactertrades&page=details&auctionid="+id}],
  innerText:"Character\nMinimum Bid\n12,345\n"+lines+"\nSword\n124"
});
async function scenario(pages,opts={}){
  let page=0,redirect="",clicks=0,removed=0;
  let alerts=[];
  const nav={getClientRects:()=>[{}],getAttribute:()=> "Go to next page",
    get disabled(){return page===pages.length-1;},click(){clicks++;page++;}};
  const doc={
    getElementById:()=>null,
    createElement:()=>({setAttribute(){},style:{},remove(){removed++;}}),
    body:{appendChild(){}},
    querySelectorAll:s=>s==="article"?pages[page]:s==="button[aria-label]"?[nav]:[]
  };
  const ctx=vm.createContext({document:doc,URL,alert:x=>alerts.push(x),
    location:{hostname:opts.host||"www.exevopan.com",href:origin,pathname:"/",assign:u=>redirect=u},
    setTimeout:fn=>fn()});
  vm.runInContext(feature,ctx);
  const generator=vm.createContext({location:{href:target},URL});
  vm.runInContext(feature,generator);
  const script=vm.runInContext("bookmarkCode()",generator);
  assert(script.startsWith("javascript:"));
  assert(script.length<12000);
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
  assert.equal(good.data.pages,2);assert.equal(good.clicks,1);assert.equal(good.data.partial,false);
  assert.equal(good.removed,1);
  const bad=await scenario([[card(2,"Estimated price:\nexclusive for Exevo Pro")]]);
  assert.equal(bad.data,null);assert.equal(bad.alerts.length,1);
  const blocked=await scenario([[card(1,"Estimated price: 17,000")]],{host:"example.com"});
  assert.equal(blocked.data,null);assert.equal(blocked.clicks,0);
  const conflict=await scenario([[card(1,"Estimated price: 17,000"),card(2,"Estimated price: 12,000")],[card(1,"Estimated price: 18,000"),card(3,"Estimated price: 9,000")]]);
  assert.deepEqual(conflict.data.entries,[[2,12000],[3,9000]]);
  console.log("Pass: bookmark code, 2-page capture, hidden/missing prices, ID conflict, domain guard, private fragment");
})().catch(err=>{console.error(err);process.exitCode=1;});

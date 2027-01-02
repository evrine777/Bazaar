"use strict";
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const read=file=>fs.readFileSync(path.join(__dirname,"../docs",file),"utf8");
const doc=(version,complete=true)=>({
 querySelector(sel){return complete?{}:null;},
 querySelectorAll(){return [
   {tagName:"LINK",getAttribute(attr){return attr==="href"?"style.css?v=16":null;}},
   {tagName:"SCRIPT",getAttribute(attr){return attr==="src"?"update.js?v="+version:null;}}
 ];},
 getElementById(){return null;}
});
const app=vm.runInNewContext(read("update.js").replace(/AppUpdate\.start\(\);\s*$/,"")+"\nAppUpdate",{document:doc(1),URL});
assert.equal(app.releases(doc(1)),app.releases(doc(1)));
assert.notEqual(app.releases(doc(1)),app.releases(doc(2)));
assert.equal(app.releases(doc(2,false)),null);
const url=new URL(app.freshURL("https://evrine777.github.io/Bazaar/?v=2&bh_app=100#flipy/wyniki",123456));
assert.equal(url.origin,"https://evrine777.github.io");
assert.equal(url.pathname,"/Bazaar/");
assert.equal(url.searchParams.get("bh_app"),"123456");
assert.equal(url.searchParams.get("v"),"2");
assert.equal(url.hash,"#flipy/wyniki");
assert(read("index.html").includes('defer src="update.js?v='));
console.log("Pass: release comparison, safe cache busting and preserved route");

"use strict";
// Check the deployed HTML rather than the repository head: Pages may still be publishing.
// A version change never clears storage or changes the current section of the app.
const AppUpdate=(()=>{
  const releases=doc=>{
    if(!doc.querySelector('#reload')||!doc.querySelector('script[src^="app.js"]')||
       !doc.querySelector('script[src^="update.js"]')) return null;
    return Array.from(doc.querySelectorAll('script[src],link[rel="stylesheet"],link[rel="manifest"],meta[name="bh-release"]'))
      .map(e=>[e.tagName,e.getAttribute("src")||e.getAttribute("href")||e.getAttribute("content")]).flat().join("|");
  };
  const page=releases(document);
  const notice=document.getElementById("appUpdate");
  const button=document.getElementById("appUpdateButton");
  const message=document.getElementById("appUpdateText");
  const section=()=>location.hash;
  let checking=null,lastCheck=0,activity=0,available=false;
  const editing=()=>document.hidden||document.activeElement?.matches("input,textarea,select,[contenteditable=true]")||
    !!document.querySelector(".qEdit[open],.qImport[open],.epSetup[open],.presets[open],.radarPrefs[open],#trade-editor[open]")||
    section().startsWith("#ep-sync=");
  function show(){
    notice.hidden=false;
    message.textContent="Dostępna aktualizacja aplikacji.";
    button.hidden=false;
  }
  function freshURL(href, now){
    const url=new URL(href);
    url.searchParams.set("bh_app",String(now));
    return url.href;
  }
  function reload(automatic){
    if(automatic){
      // A stale CDN response must not create a reload loop.
      const last=Number(new URL(location.href).searchParams.get("bh_app"))||0;
      if(editing()||Date.now()-last<120000){show();return;}
    }
    message.textContent="Wczytuję nową wersję aplikacji…";
    notice.hidden=false;
    button.hidden=true;
    location.replace(freshURL(location.href,Date.now()));
  }
  async function check(automatic=false, manual=false){
    if(!page||document.hidden||!notice)return;
    if(checking)return checking;
    const now=Date.now();
    if(!manual && now-lastCheck<15000)return;
    lastCheck=now;
    const before=activity, route=section();
    const url=new URL("index.html",location.href);
    url.searchParams.set("bh_check",String(now));
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),9000);
    checking=(async()=>{
      try{
        const res=await fetch(url.href,{cache:"no-store",credentials:"same-origin",signal:controller.signal});
        if(!res.ok)return;
        const remote=releases(new DOMParser().parseFromString(await res.text(),"text/html"));
        if(!remote)return;
        available=remote!==page;
        if(!available){notice.hidden=true;return;}
        if(automatic&&before===activity&&route===section()&&!editing())reload(true);
        else show();
      }catch{if(available)show();}
      finally{clearTimeout(timeout);checking=null;}
    })();
    return checking;
  }

  function start(){
    if(!notice||!page)return;
    for(const ev of ["pointerdown","keydown","input","change"]){
      document.addEventListener(ev,()=>activity++,{passive:true,capture:true});
    }
    button.addEventListener("click",()=>reload(false));
    document.getElementById("reload").addEventListener("click",()=>check(true,true));
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)check(true);});
    addEventListener("pageshow",e=>{if(e.persisted)check(true);});
    setInterval(()=>check(false),5*60000);
    check(true);
  }
  return {start,releases,freshURL};
})();
AppUpdate.start();

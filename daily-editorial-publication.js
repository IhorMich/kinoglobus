'use strict';

(function(root){
  const revision=/^[1-9][0-9]{0,18}$/;
  const dayFormat=/^\d{4}-\d{2}-\d{2}$/;
  const imagePath=/^\/[A-Za-z0-9_.-]+$/;
  const oneDay=86400000;
  const cacheKey='public-calendar';

  function dayTime(value){
    if(typeof value!=='string'||!dayFormat.test(value))return NaN;
    const time=Date.parse(value+'T00:00:00Z');
    return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value ? time : NaN;
  }

  function validCard(card,media){
    return card?.media_type===media&&Number.isSafeInteger(card.id)&&card.id>0&&card.adult===false&&
      imagePath.test(card.poster_path??'')&&imagePath.test(card.backdrop_path??'')&&
      typeof card.original_title==='string'&&card.original_title.trim()!==''&&
      typeof card.overview==='string'&&card.overview.trim()!=='';
  }

  function validSnapshot(snapshot){
    if(snapshot?.schemaVersion!==1||typeof snapshot.generation!=='string'||!revision.test(snapshot.generation)||
       typeof snapshot.version!=='string'||!revision.test(snapshot.version)||
       !Array.isArray(snapshot.entries)||snapshot.entries.length!==366)return false;
    const start=dayTime(snapshot.startDate);
    if(!Number.isFinite(start)||dayTime(snapshot.endDate)!==start+365*oneDay)return false;
    return snapshot.entries.every((day,index)=>
      dayTime(day?.date)===start+index*oneDay&&validCard(day.movie,'movie')&&validCard(day.tv,'tv'));
  }

  function calendarCache(indexedDB){
    let opening;
    function open(){
      if(!opening)opening=new Promise((resolve,reject)=>{
        const request=indexedDB.open('moven-editorial-calendar',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('snapshots');
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
        request.onblocked=()=>reject(Error('Calendar cache unavailable'));
      }).catch(error=>{opening=null;throw error;});
      return opening;
    }

    async function read(){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const request=db.transaction('snapshots').objectStore('snapshots').get(cacheKey);
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
      });
    }

    async function save(candidate){
      const db=await open();
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('snapshots','readwrite');
        const store=tx.objectStore('snapshots');
        const current=store.get(cacheKey);
        let selected=candidate;
        current.onsuccess=()=>{
          if(validSnapshot(current.result)&&BigInt(current.result.generation)>=BigInt(candidate.generation)){
            selected=current.result;
          }else{
            store.put(candidate,cacheKey);
          }
        };
        tx.oncomplete=()=>resolve(selected);
        tx.onabort=()=>reject(tx.error);
        tx.onerror=()=>reject(tx.error);
      });
    }

    return {read,save};
  }

  function publicationClient({bundled,cache,load,onChange=()=>{},now=()=>new Date()}){
    let active=null;
    let pending=null;
    const usable=snapshot=>{
      const today=bundled.utcDate(now());
      return validSnapshot(snapshot)&&snapshot.startDate<=today&&today<=snapshot.endDate;
    };
    function adopt(snapshot){
      if(!usable(snapshot)||(active&&BigInt(snapshot.generation)<=BigInt(active.generation)))return;
      active=snapshot;
      onChange();
    }

    async function synchronize(){
      try{adopt(await cache.read());}catch{}
      try{
        const next=await load(active?.generation);
        if(!usable(next)||(active&&BigInt(next.generation)<=BigInt(active.generation)))return;
        let stored;
        try{stored=await cache.save(next);}catch{}
        adopt(stored??next);
      }catch{}
    }

    const clone=value=>JSON.parse(JSON.stringify(value));
    function liveDay(at){
      if(!active)return null;
      const date=bundled.utcDate(at);
      if(!date)return null;
      const index=(dayTime(date)-dayTime(active.startDate))/oneDay;
      return active.entries[index]??null;
    }

    return {
      ...bundled,
      get(type,at){
        if(type!=='movie'&&type!=='tv')return bundled.get(type,at);
        const row=liveDay(at);
        return row ? clone(row[type]) : bundled.get(type,at);
      },
      getDay(at){
        const row=liveDay(at);
        return row ? clone(row) : bundled.getDay(at);
      },
      refresh(){
        if(!pending)pending=synchronize().finally(()=>{pending=null;});
        return pending;
      }
    };
  }

  if(typeof module==='object'&&module.exports){
    module.exports={publicationClient,validSnapshot,calendarCache};
    return;
  }
  if(!root.KGDailyEditorial||!root.indexedDB||root.location.origin!=='https://ihormich.github.io'||
     !root.location.pathname.startsWith('/kinoglobus/'))return;

  const endpoint='https://touqlmbgqmvihimjhaam.supabase.co/functions/v1/editorial-calendar';
  const client=publicationClient({
    bundled:root.KGDailyEditorial,
    cache:calendarCache(root.indexedDB),
    onChange:()=>root.dispatchEvent(new Event('kg:editorial-calendar-changed')),
    async load(generation){
      const url=generation ? endpoint+'?generation='+generation : endpoint;
      const response=await root.fetch(url,{
        cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)
      });
      if(!response.ok)throw Error('Calendar unavailable');
      return response.json();
    }
  });
  root.KGDailyEditorial=Object.freeze(client);

  let lastCheck=0;
  function refresh(){
    if(root.document.hidden||Date.now()-lastCheck<30000)return;
    lastCheck=Date.now();
    client.refresh();
  }
  setTimeout(refresh,0);
  root.addEventListener('pageshow',refresh);
  root.addEventListener('online',()=>{
    lastCheck=0;
    refresh();
  });
  root.document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,5*60*1000);
})(typeof globalThis==='object'?globalThis:this);

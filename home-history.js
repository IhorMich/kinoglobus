/* HOME-AUDIT.11: historical premieres. UI only; verified public projection. */
'use strict';
(function(root){
  const languages=['de','en','es','fr','it','pl','ru','uk'];
  const headings={de:'An diesem Tag',en:'On this day',es:'Tal día como hoy',fr:'Ce jour-là',it:'In questo giorno',pl:'Tego dnia',ru:'В этот день',uk:'Цього дня'};
  const isoDay=()=>new Date().toISOString().slice(0,10);
  const dayValid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
  const lang=value=>{const l=String(value||'en').toLowerCase().split(/[-_]/)[0];return languages.includes(l)?l:'en';};
  function selectCards(rows,media,today,allows=()=>true){
    if(!Array.isArray(rows)||!['movie','tv'].includes(media)||!dayValid(today))throw Error('Invalid history response');
    const out=[],seen=new Set();
    for(const row of rows){
      const f=row?.card,d=row?.release_date;
      if(!f||f.media_type!==media||f.adult!==false||!Number.isSafeInteger(f.id)||f.id<=0||row.tmdb_id!==f.id||seen.has(f.id))continue;
      if(!dayValid(d)||d>=today||d.slice(5)!==today.slice(5)||(media==='movie'?f.release_date:f.first_air_date)!==d)continue;
      if(typeof f.title!=='string'||!f.title.trim()||!/^\/[A-Za-z0-9_.-]+$/.test(f.poster_path||'')||!Number.isFinite(f.vote_average)||f.vote_average<7||f.vote_average>10||!Number.isSafeInteger(f.vote_count)||f.vote_count<(media==='movie'?100:50)||!allows(f))continue;
      seen.add(f.id);out.push(f);if(out.length===8)break;
    }
    return out;
  }

  const publicHistoryEndpoint =
    'https://touqlmbgqmvihimjhaam.supabase.co/rest/v1/rpc/moven_history_today';

  function publicHistoryOrigin(root){
    const location=root.location;
    if(!location)return false;
    if(location.origin==='https://ihormich.github.io' &&
       /^\/kinoglobus(?:\/|$)/.test(location.pathname))return true;
    return location.hostname==='localhost' &&
      root.Capacitor?.isNativePlatform?.()===true;
  }

  function publicHistoryKey(key){
    if(typeof key!=='string')return false;
    if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return true;
    try{
      const payload=key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
      const data=JSON.parse(atob(payload));
      return data.role==='anon' && data.ref==='touqlmbgqmvihimjhaam';
    }catch{return false;}
  }

  function createPublicHistoryTransport({
    fetcher,publicKey,now=isoDay,timeoutMs=10000
  }){
    if(typeof fetcher!=='function'||!publicHistoryKey(publicKey)){
      throw Error('Invalid public history configuration');
    }
    const headers={
      apikey:publicKey,
      'Content-Type':'application/json'
    };
    if(!publicKey.startsWith('sb_publishable_')){
      headers.Authorization='Bearer '+publicKey;
    }

    return async({media,language,day,signal})=>{
      if(!['movie','tv'].includes(media)||
         !languages.includes(language)||
         !dayValid(day)||day!==now()||signal?.aborted){
        throw Error('Invalid history request');
      }

      const controller=new AbortController();
      const abort=()=>controller.abort();

      signal?.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,timeoutMs);

      try{
        const response=await fetcher(publicHistoryEndpoint,{
          method:'POST',
          headers,
          body:JSON.stringify({
            p_media_type:media,p_language:language
          }),
          cache:'no-store',
          credentials:'omit',
          redirect:'error',
          signal:controller.signal
        });

        if(!response.ok)throw Error('History API unavailable');

        const rows=await response.json();

        if(controller.signal.aborted||day!==now()||
           !Array.isArray(rows)||rows.length>12||
           rows.some(row=>dayValid(row?.release_date)&&
             row.release_date.slice(5)!==day.slice(5))){
          throw Error('Invalid or stale history response');
        }

        return rows;
      }finally{
        clearTimeout(timer);
        signal?.removeEventListener('abort',abort);
      }
    };
  }
  if(typeof module==='object'&&module.exports){module.exports={selectCards,lang,dayValid,createPublicHistoryTransport,publicHistoryOrigin};return;}
  const states=new Map(),cache=new Map();let snapshot=null,snapshotPending=null;
  const loopback=['localhost','127.0.0.1','[::1]'].includes(root.location.hostname);
  // Same-origin local live preview; the 4173 regression fixture remains isolated.
  if(root.location.origin==='http://127.0.0.1:4183'&&typeof root.KGHistoryPublicTransport!=='function'){
    root.KGHistoryPublicTransport=async({media,language,day,signal})=>{
      const url=new URL('/history/today',root.location.origin);
      url.search=new URLSearchParams({media,language,day}).toString();
      const controller=new AbortController(),abort=()=>controller.abort();
      if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,10000);
      try{
        const response=await root.fetch(url.toString(),{cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
        if(!response.ok)throw Error('History API unavailable');
        const data=await response.json();
        if(data?.day!==day||!Array.isArray(data.rows)||data.rows.length>12)throw Error('Invalid history API response');
        return data.rows;
      }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
    };
  }

  if(publicHistoryOrigin(root) &&
     typeof root.KGHistoryPublicTransport!=='function'){
    root.KGHistoryPublicTransport=createPublicHistoryTransport({
      fetcher:root.fetch.bind(root),
      publicKey:"sb_publishable_Zgl5TxKdc1XEBALiND_2ww_YqTlQsjv"
    });
  }
  const transport=()=>typeof root.KGHistoryPublicTransport==='function'?root.KGHistoryPublicTransport:null;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const arrow=n=>`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${n<0?'M15 18l-6-6 6-6':'M9 18l6-6-6-6'}"/></svg>`;
  async function load(media,language,day,signal){
    const api=transport();
    if(api)return api({media,language,day,signal});
    if(!loopback)throw Error('History transport unavailable');
    if(snapshot?.day!==day){
      if(!snapshotPending){
        snapshotPending=fetch('./tests/fixtures/history-today-preview.json',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)}).then(r=>{if(!r.ok)throw Error('Preview unavailable');return r.json();}).then(data=>{if(data.day!==day||!Array.isArray(data.responses))throw Error('Preview date expired');snapshot=data;return data;}).finally(()=>{snapshotPending=null;});
      }
      await snapshotPending;
    }
    if(signal.aborted||snapshot?.day!==day)throw Error('Stale preview');
    const group=snapshot.responses.find(r=>r.media===media&&r.language===language);
    if(!group||!Array.isArray(group.rows))throw Error('Preview language unavailable');
    return group.rows;
  }
  function active(s){return s.media==='tv'?!!root.KGSeries?.active:!root.KGSeries?.active;}
  function arrows(s){const r=s.rail;s.element.querySelector('[data-trend-arrow="-1"]').disabled=r.scrollLeft<2;s.element.querySelector('[data-trend-arrow="1"]').disabled=r.scrollLeft>=r.scrollWidth-r.clientWidth-2;}
  function status(s,word,retry=false){s.items=[];const html=`<p class="kg-sh-message" role="status">${esc(uiText(word))}${retry?` <button type="button" data-history-retry>${esc(uiText('Повторить'))}</button>`:''}</p>`;if(s.rail.innerHTML!==html)s.rail.innerHTML=html;arrows(s);}
  function cancel(s){if(s.job){s.job.controller.abort();s.job=null;}s.rail.removeAttribute('aria-busy');}
  function draw(s,rows,day){
    const selected=selectCards(rows,s.media,day,f=>movieCatalog.allows(f));
    s.items=selected.map(f=>s.media==='tv'?{...root.KGSeries.normalize(f),title:f.title,name:f.title,first_air_date:f.first_air_date,poster_path:f.poster_path,vote_average:f.vote_average}:f).filter(f=>f?.id);
    if(!s.items.length){status(s,'Нет результатов');return;}
    s.rail.innerHTML=s.items.map(f=>`<button type="button" class="kg-trend-card" data-history-id="${esc(f.id)}" data-id="${esc(f.id)}"><span class="kg-trend-poster">${filmPosterMarkup({...f,localizedPoster:{path:f.poster_path,showTitle:false}},'w342')||''}<span class="kg-trend-rating">★ ${esc(interfaceRatingFormat.format(f.vote_average))}</span></span><strong>${esc(f.title||f.name)}</strong><small>${esc(String(f.release_date||f.first_air_date).slice(0,4))}</small></button>`).join('');
    s.rail.scrollLeft=0;arrows(s);
  }
  function sync(s,force=false){
    const day=isoDay(),language=lang(filmLocale),ui=lang(interfaceLanguage),mode=transport()?'live':'preview';
    const date=new Intl.DateTimeFormat(ui,{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
    const label=headings[ui]+' · '+date;if(s.heading.textContent!==label)s.heading.textContent=label;
    s.element.querySelector('[data-trend-arrow="-1"]').setAttribute('aria-label',uiText('Назад'));
    s.element.querySelector('[data-trend-arrow="1"]').setAttribute('aria-label',uiText('Далее'));
    s.element.dataset.historyMode=mode;
    const available=!!transport()||loopback;
    s.element.hidden=!available||!active(s);
    if(s.element.hidden||!s.element.isConnected){cancel(s);return;}
    const key=[mode,day,s.media,language].join(':'),view=key+':'+ui;
    if(s.key!==key){cancel(s);s.key=key;s.view='';s.failed='';s.close(false);status(s,'Загружаем…');}
    if(!s.near&&!force)return;
    const cached=cache.get(key);
    if(!force&&cached){if(s.view!==view){draw(s,cached,day);s.view=view;}return;}
    if(!force&&(s.job?.key===key||s.failed===view))return;
    cancel(s);const job={key,controller:new AbortController()};s.job=job;s.rail.setAttribute('aria-busy','true');status(s,'Загружаем…');
    load(s.media,language,day,job.controller.signal).then(rows=>{
      if(s.job!==job||!active(s)||isoDay()!==day)return;
      if(!Array.isArray(rows))throw Error('Invalid history response');
      cache.set(key,rows);for(const k of cache.keys())if(!k.startsWith(mode+':'+day+':'))cache.delete(k);
      while(cache.size>16)cache.delete(cache.keys().next().value);
      s.failed='';draw(s,rows,day);s.view=view;
    }).catch(()=>{if(s.job===job){s.failed=view;status(s,'Не удалось загрузить',true);}}).finally(()=>{if(s.job===job){s.job=null;s.rail.removeAttribute('aria-busy');}});
  }
  function mount(media,anchor,open,close=()=>{}){
    if(!anchor)return;
    let s=states.get(media);
    if(!s){
      const element=document.createElement('section');element.id='kg-home-history-'+media;element.className='kg-sh kg-home-trends';element.setAttribute('aria-labelledby',element.id+'-title');
      element.innerHTML=`<div class="kg-sh-heading"><h3 id="${element.id}-title"></h3><div class="kg-trend-actions"><button type="button" data-trend-arrow="-1">${arrow(-1)}</button><button type="button" data-trend-arrow="1">${arrow(1)}</button></div></div><div class="kg-trend-rail" data-history-feed></div>${media==='movie'?'<div id="kg-film-history-detail" data-home-inline-film hidden></div>':''}`;
      s={media,element,heading:element.querySelector('h3'),rail:element.querySelector('[data-history-feed]'),items:[],near:!root.IntersectionObserver,key:'',view:'',failed:'',job:null,open,close};states.set(media,s);
      element.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-trend-arrow')){s.rail.scrollBy({left:Number(b.dataset.trendArrow)*s.rail.clientWidth,behavior:root.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}if(b.hasAttribute('data-history-retry')){sync(s,true);return;}if(b.dataset.act==='close-film'){s.close(true);return;}const f=s.items.find(x=>String(x.id)===b.dataset.historyId);if(f)s.open(f,b,s);});
      s.rail.addEventListener('scroll',()=>arrows(s),{passive:true});if(root.ResizeObserver)new ResizeObserver(()=>arrows(s)).observe(s.rail);
      if(root.IntersectionObserver)s.observer=new IntersectionObserver(entries=>{s.near=entries.some(e=>e.isIntersecting);if(s.near)sync(s);},{rootMargin:'120px 0px'});
    }
    s.open=open;s.close=close;if(anchor.nextElementSibling!==s.element){s.observer?.unobserve(s.element);s.near=!s.observer;anchor.after(s.element);s.observer?.observe(s.element);}sync(s);return s;
  }
  const refresh=()=>{for(const s of states.values())sync(s);};
  root.addEventListener('focus',refresh);root.addEventListener('pageshow',refresh);document.addEventListener('kg:media-change',refresh);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  for(const [id,event] of [['settings','close'],['tmdb-key-save','click']])document.getElementById(id)?.addEventListener(event,refresh);
  function midnight(){const now=Date.now();setTimeout(()=>{refresh();midnight();},Math.floor(now/86400000+1)*86400000-now+100);}midnight();
  root.KGHomeHistory=Object.freeze({mount,refresh,selectCards});
})(typeof globalThis==='object'?globalThis:this);

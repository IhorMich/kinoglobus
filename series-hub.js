/* HOME-AUDIT.12: shared world cinema, classics and decades. */
(function(root){
  'use strict';
  const countries=['JP','FR','IT','KR','GB','DE','ES','IN','PL','DK','SE','HK','MX','BR','AR','CA','AU','UA','US'];
  const decades=[1920,1930,1940,1950,1960,1970,1980,1990,2000,2010,2020];
  const modes=['world','classic','decade'];
  const labels={en:['World cinema & classics','World cinema','Classics','Decades','Country','Decade'],uk:['Світове кіно та класика','Світове кіно','Класика','Десятиліття','Країна','Десятиліття'],ru:['Мировое кино и классика','Мировое кино','Классика','Десятилетия','Страна','Десятилетие'],pl:['Kino światowe i klasyka','Kino światowe','Klasyka','Dekady','Kraj','Dekada'],de:['Weltkino und Klassiker','Weltkino','Klassiker','Jahrzehnte','Land','Jahrzehnt'],fr:['Cinéma mondial et classiques','Cinéma mondial','Classiques','Décennies','Pays','Décennie'],es:['Cine mundial y clásicos','Cine mundial','Clásicos','Décadas','País','Década'],it:['Cinema mondiale e classici','Cinema mondiale','Classici','Decenni','Paese','Decennio']};
  const today=()=>new Date().toISOString().slice(0,10);
  function validDay(d){return typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;}
  function query(media,mode,country,decade,day){
    if(!['movie','tv'].includes(media)||!modes.includes(mode)||!countries.includes(country)||!decades.includes(decade)||!validDay(day))throw Error('Invalid cinema filter');
    const date=media==='movie'?'primary_release_date':'first_air_date';
    const q={include_adult:'false',sort_by:'vote_count.desc','vote_average.gte':7.5,'vote_count.gte':media==='movie'?100:50,[date+'.lte']:day,page:1};
    if(mode==='world')q.with_origin_country=country;
    if(mode==='classic')q[date+'.lte']='1999-12-31';
    if(mode==='decade'){q[date+'.gte']=`${decade}-01-01`;q[date+'.lte']=`${decade+9}-12-31`<day?`${decade+9}-12-31`:day;}
    return q;
  }
  function select(rows,media,mode,country,decade,day,allows=()=>true){
    if(!Array.isArray(rows))throw Error('Invalid cinema response');
    const q=query(media,mode,country,decade,day),date=media==='movie'?'primary_release_date':'first_air_date',seen=new Set(),out=[];
    for(const f of rows){
      const d=media==='movie'?f?.release_date:f?.first_air_date;
      if(!Number.isSafeInteger(f?.id)||f.id<=0||seen.has(f.id)||f.adult!==false||(f.media_type&&f.media_type!==media)||!validDay(d)||d>q[date+'.lte']||(q[date+'.gte']&&d<q[date+'.gte']))continue;
      if(mode==='world'&&Array.isArray(f.origin_country)&&f.origin_country.length&&!f.origin_country.includes(country))continue;
      if(!Number.isFinite(f.vote_average)||f.vote_average<7.5||f.vote_average>10||!Number.isSafeInteger(f.vote_count)||f.vote_count<q['vote_count.gte']||!/^\/[A-Za-z0-9_.-]+$/.test(f.poster_path||'')||!String(f.title||f.name||f.original_title||f.original_name||'').trim()||!allows(f))continue;
      seen.add(f.id);out.push(f);if(out.length===8)break;
    }
    return out;
  }
  if(typeof module==='object'&&module.exports){module.exports={query,select,countries,decades,labels};return;}
  const states=new Map(),cache=new Map();let credential;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const lang=()=>String(interfaceLanguage||'en').split(/[-_]/)[0];
  const words=()=>labels[lang()]||labels.en;
  const arrow=n=>`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${n<0?'M15 18l-6-6 6-6':'M9 18l6-6-6-6'}"/></svg>`;
  const active=s=>s.media==='tv'?!!root.KGSeries?.active:!root.KGSeries?.active;
  function arrows(s){const r=s.rail;s.element.querySelector('[data-trend-arrow="-1"]').disabled=r.scrollLeft<2;s.element.querySelector('[data-trend-arrow="1"]').disabled=r.scrollLeft>=r.scrollWidth-r.clientWidth-2;}
  function syncLabels(s){
    const w=words(),l=lang();s.heading.textContent=w[0];
    for(const [i,m] of modes.entries()){const b=s.element.querySelector(`[data-cinema-mode="${m}"]`);b.textContent=w[i+1];b.setAttribute('aria-pressed',String(m===s.mode));}
    s.country.hidden=s.mode!=='world';s.decade.hidden=s.mode!=='decade';
    if(s.labelLang!==l){s.labelLang=l;let names;try{names=new Intl.DisplayNames([l],{type:'region'});}catch{}s.country.replaceChildren(...countries.map(c=>new Option(names?.of(c)||c,c)));s.decade.replaceChildren(...decades.map(d=>new Option(`${d}–${d+9}`,d)));}
    s.country.value=s.countryCode;s.decade.value=String(s.decadeValue);s.country.setAttribute('aria-label',w[4]);s.decade.setAttribute('aria-label',w[5]);
    s.element.querySelector('[data-trend-arrow="-1"]').setAttribute('aria-label',uiText('Назад'));s.element.querySelector('[data-trend-arrow="1"]').setAttribute('aria-label',uiText('Далее'));
  }
  function status(s,text,retry=false){s.items=[];const html=`<p class="kg-sh-message" role="status">${esc(uiText(text))}${retry?` <button type="button" data-cinema-retry>${esc(uiText('Повторить'))}</button>`:''}</p>`;if(s.rail.innerHTML!==html)s.rail.innerHTML=html;arrows(s);}
  function cancel(s){if(s.job){s.job.controller.abort();s.job=null;}s.rail.removeAttribute('aria-busy');}
  function draw(s,rows,day){
    s.items=select(rows,s.media,s.mode,s.countryCode,s.decadeValue,day,f=>movieCatalog.allows(f)).map(f=>localizeFilmListItem(s.media==='tv'?root.KGSeries.normalize(f):f)).filter(f=>f?.id);
    if(!s.items.length){status(s,'Нет результатов');return;}
    s.rail.innerHTML=s.items.map(f=>`<button type="button" class="kg-trend-card" data-cinema-id="${esc(f.id)}" data-id="${esc(f.id)}"><span class="kg-trend-poster">${filmPosterMarkup({...f,localizedPoster:{path:f.localizedPoster?.path||f.poster_path,showTitle:false}},'w342')||''}<span class="kg-trend-rating">★ ${esc(interfaceRatingFormat.format(Number(f.vote_average)))}</span></span><strong>${esc(f.title||f.name||f.original_title||f.original_name)}</strong><small>${esc(String(f.release_date||f.first_air_date||'').slice(0,4))}</small></button>`).join('');s.rail.scrollLeft=0;arrows(s);
  }
  function sync(s,force=false){
    syncLabels(s);s.element.hidden=!active(s);
    if(!s.element.isConnected||s.element.hidden){cancel(s);return;}
    if(credential!==apiKey){credential=apiKey;cache.clear();for(const x of states.values()){cancel(x);x.key='';x.view='';x.failed='';}}
    if(!apiKey){cancel(s);status(s,'Нет данных');return;}
    const day=today(),q=query(s.media,s.mode,s.countryCode,s.decadeValue,day),key=JSON.stringify([s.media,filmLocale,day,q]),view=key+':'+lang();
    if(s.key!==key){cancel(s);s.key=key;s.view='';s.failed='';s.close(false);status(s,'Загружаем…');}
    if(!s.near&&!force)return;
    if(!force&&cache.has(key)){if(s.view!==view){draw(s,cache.get(key),day);s.view=view;}return;}
    if(!force&&(s.job?.key===key||s.failed===view))return;
    cancel(s);const job={key,controller:new AbortController()};s.job=job;s.rail.setAttribute('aria-busy','true');status(s,'Загружаем…');
    requestTmdb(`discover/${s.media}`,{...q,language:filmLocale},{signal:job.controller.signal}).then(result=>{
      if(s.job!==job||!active(s)||today()!==day)return;
      if(!Array.isArray(result?.results))throw Error('Invalid cinema response');
      cache.set(key,result.results);while(cache.size>24)cache.delete(cache.keys().next().value);draw(s,result.results,day);s.view=view;s.failed='';
    }).catch(()=>{if(s.job===job){s.failed=view;status(s,'Не удалось загрузить',true);}}).finally(()=>{if(s.job===job){s.job=null;s.rail.removeAttribute('aria-busy');}});
  }
  function mount(media,anchor,open,close=()=>{}){
    if(!anchor)return;
    let s=states.get(media);
    if(!s){const element=document.createElement('section');element.id='kg-home-cinema-'+media;element.className='kg-sh kg-home-trends kg-home-cinema';element.setAttribute('aria-labelledby',element.id+'-title');
      element.innerHTML=`<div class="kg-sh-heading"><h3 id="${element.id}-title"></h3><div class="kg-trend-actions"><button type="button" data-trend-arrow="-1">${arrow(-1)}</button><button type="button" data-trend-arrow="1">${arrow(1)}</button></div></div><div class="kg-cinema-controls"><div class="kg-cinema-modes" role="group">${modes.map(m=>`<button type="button" data-cinema-mode="${m}"></button>`).join('')}</div><select data-cinema-country></select><select data-cinema-decade hidden></select></div><div class="kg-trend-rail" data-cinema-feed></div>${media==='movie'?'<div id="kg-film-cinema-detail" data-home-inline-film hidden></div>':''}`;
      s={media,element,heading:element.querySelector('h3'),rail:element.querySelector('[data-cinema-feed]'),country:element.querySelector('[data-cinema-country]'),decade:element.querySelector('[data-cinema-decade]'),mode:'world',countryCode:'JP',decadeValue:1990,near:!root.IntersectionObserver,items:[],key:'',view:'',failed:'',job:null,open,close};states.set(media,s);
      element.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.cinemaMode&&modes.includes(b.dataset.cinemaMode)){if(s.mode!==b.dataset.cinemaMode){s.mode=b.dataset.cinemaMode;sync(s);}return;}if(b.hasAttribute('data-trend-arrow')){s.rail.scrollBy({left:Number(b.dataset.trendArrow)*s.rail.clientWidth,behavior:root.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}if(b.hasAttribute('data-cinema-retry')){sync(s,true);return;}if(b.dataset.act==='close-film'){s.close(true);return;}const f=s.items.find(x=>String(x.id)===b.dataset.cinemaId);if(f)s.open(f,b,s);});
      s.country.addEventListener('change',()=>{if(countries.includes(s.country.value)){s.countryCode=s.country.value;sync(s);}});s.decade.addEventListener('change',()=>{const d=Number(s.decade.value);if(decades.includes(d)){s.decadeValue=d;sync(s);}});
      s.rail.addEventListener('scroll',()=>arrows(s),{passive:true});if(root.ResizeObserver)new ResizeObserver(()=>arrows(s)).observe(s.rail);
      if(root.IntersectionObserver)s.observer=new IntersectionObserver(entries=>{s.near=entries.some(e=>e.isIntersecting);if(s.near)sync(s);},{rootMargin:'100px 0px'});
    }
    s.open=open;s.close=close;if(anchor.nextElementSibling!==s.element){s.observer?.unobserve(s.element);s.near=!s.observer;anchor.after(s.element);s.observer?.observe(s.element);}sync(s);return s;
  }
  const refresh=()=>{for(const s of states.values())sync(s);};root.addEventListener('focus',refresh);root.addEventListener('pageshow',refresh);document.addEventListener('kg:media-change',refresh);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});for(const [id,event] of [['settings','close'],['tmdb-key-save','click']])document.getElementById(id)?.addEventListener(event,refresh);
  root.KGHomeCinema={mount};
})(typeof window==='undefined'?globalThis:window);

/* HOME-AUDIT.07: shared global daily/weekly TMDB trends. */
(() => {
  const states = new Map();
  const labels = {
    ru:['В тренде','За день','За неделю','Назад','Вперёд'],
    uk:['У тренді','За день','За тиждень','Назад','Вперед'],
    en:['Trending','Today','This week','Previous','Next'],
    pl:['Na topie','Dzisiaj','W tym tygodniu','Wstecz','Dalej'],
    de:['Im Trend','Heute','Diese Woche','Zurück','Weiter'],
    fr:['Tendances','Aujourd’hui','Cette semaine','Précédent','Suivant'],
    es:['En tendencia','Hoy','Esta semana','Anterior','Siguiente'],
    it:['Di tendenza','Oggi','Questa settimana','Indietro','Avanti']
  };
  const words = () => labels[String(interfaceLanguage).split('-')[0]] || labels.en;
  const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon = path => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const next = icon('M9 5l7 7-7 7'), prev = icon('M15 5l-7 7 7 7');
  const active = s => s.media === 'tv' ? Boolean(window.KGSeries?.active) : !window.KGSeries?.active;
  function syncLabels(s) {
    const w=words();
    s.element.querySelector('h3').textContent=w[0];
    s.toggle.textContent=w[s.period==='day'?1:2];
    s.toggle.insertAdjacentHTML('beforeend',next);
    s.toggle.dataset.period=s.period;
    s.element.querySelector('[data-trend-arrow="-1"]').setAttribute('aria-label',w[3]);
    s.element.querySelector('[data-trend-arrow="1"]').setAttribute('aria-label',w[4]);
  }
  function arrows(s) {
    const end=s.rail.scrollWidth-s.rail.clientWidth;
    s.element.querySelector('[data-trend-arrow="-1"]').disabled=s.rail.scrollLeft<2;
    s.element.querySelector('[data-trend-arrow="1"]').disabled=s.rail.scrollLeft>=end-2;
  }
  function status(s,text,retry=false) {
    s.items=[];
    s.rail.innerHTML=`<div class="kg-sh-message" role="status">${esc(uiText(text))}${retry?` <button type="button" data-trend-retry>${esc(uiText('Повторить'))}</button>`:''}</div>`;
    arrows(s);
  }
  function card(f) {
    const title=f.title||f.name||f.original_title||f.original_name||uiText('Фильм');
    const year=String(f.release_date||f.first_air_date||'').slice(0,4);
    const poster=filmPosterMarkup({...f,localizedPoster:{path:f.localizedPoster?.path||f.poster_path,showTitle:false}},'w342');
    const rating=Number(f.vote_average);
    return `<button type="button" class="kg-trend-card" data-trend-id="${esc(f.id)}"><span class="kg-trend-poster">${poster||''}${rating>0?`<span class="kg-trend-rating">★ ${esc(interfaceRatingFormat.format(rating))}</span>`:''}</span><strong>${esc(title)}</strong><small>${esc(year)}</small></button>`;
  }
  function draw(s,raw) {
    const genre=s.genre();
    const unique=new Map();
    for(const f of raw) {
      if(!Number.isSafeInteger(f?.id)||f.id<=0||f.adult!==false||(f.media_type&&f.media_type!==s.media)||!movieCatalog.allows(f))continue;
      if(genre && !(f.genre_ids||[]).map(String).includes(String(genre)))continue;
      if(unique.has(f.id))continue;
      const model=s.media==='tv'?window.KGSeries.normalize(f):f;
      if(model?.id)unique.set(f.id,localizeFilmListItem(model));
      if(unique.size===8)break;
    }
    s.items=[...unique.values()];
    if(!s.items.length){status(s,'Нет результатов');return;}
    s.rail.innerHTML=s.items.map(card).join('');
    s.rail.scrollLeft=0;arrows(s);
  }
  function refresh(s,force=false) {
    syncLabels(s);
    if(!active(s))return;
    const key=JSON.stringify([String(apiKey||''),filmLocale,s.period,new Date().toISOString().slice(0,10)]);
    const view=JSON.stringify([key,s.genre(),interfaceLanguage,filmLanguage]);
    if(!apiKey){s.token++;s.pending=null;s.view='';status(s,'Нет данных');s.rail.removeAttribute('aria-busy');return;}
    const cached=s.cache.get(key);
    if(!force && cached && Date.now()-cached.at<30*60*1000){
      if(s.view!==view || s.pending){s.token++;s.pending=null;draw(s,cached.rows);s.view=view;s.rail.removeAttribute('aria-busy');}
      return;
    }
    if(!force && s.pending===key)return;
    const token=++s.token;
    s.pending=key;s.view='';s.rail.setAttribute('aria-busy','true');status(s,'Загружаем…');
    requestTmdb(`trending/${s.media}/${s.period}`,{language:filmLocale}).then(result=>{
      if(token!==s.token)return;
      if(!Array.isArray(result?.results))throw new Error('Invalid trends response');
      s.cache.set(key,{rows:result.results,at:Date.now()});
      while(s.cache.size>4)s.cache.delete(s.cache.keys().next().value);
      if(active(s)){draw(s,result.results);s.view=JSON.stringify([key,s.genre(),interfaceLanguage,filmLanguage]);}
    }).catch(()=>{if(token===s.token)status(s,'Не удалось загрузить',true);}).finally(()=>{
      if(token===s.token){s.pending=null;s.rail.removeAttribute('aria-busy');}
    });
  }
  function mount(media,anchor,genre,open,close=()=>{}) {
    let s=states.get(media);
    if(!s){
      const element=document.createElement('section');element.id=`kg-home-trends-${media}`;
      element.className='kg-sh kg-home-trends';element.setAttribute('aria-labelledby',`${element.id}-title`);
      element.innerHTML=`<div class="kg-sh-heading"><h3 id="${element.id}-title"></h3><div class="kg-trend-actions"><button type="button" data-trend-period></button><button type="button" data-trend-arrow="-1">${prev}</button><button type="button" data-trend-arrow="1">${next}</button></div></div><div class="kg-trend-rail"></div>${media==='movie'?'<div id="kg-film-trends-detail" data-home-inline-film hidden></div>':''}`;
      s={media,element,rail:element.querySelector('.kg-trend-rail'),toggle:element.querySelector('[data-trend-period]'),period:'day',cache:new Map(),token:0,items:[],view:'',genre,open,close};
      states.set(media,s);
      element.addEventListener('click',e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b===s.toggle){s.close();s.period=s.period==='day'?'week':'day';refresh(s);return;}
        if(b.hasAttribute('data-trend-retry')){refresh(s,true);return;}
        if(b.hasAttribute('data-trend-arrow')){s.rail.scrollBy({left:Number(b.dataset.trendArrow)*s.rail.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
        if(b.dataset.act==='close-film'){s.close(true);return;}
        const f=s.items.find(item=>String(item.id)===b.dataset.trendId);if(f)s.open(f,b,s);
      });
      s.rail.addEventListener('scroll',()=>arrows(s),{passive:true});
      if(window.ResizeObserver)new ResizeObserver(()=>arrows(s)).observe(s.rail);
      for(const [id,event] of [['tmdb-key-save','click'],['settings','close']])document.getElementById(id)?.addEventListener(event,()=>refresh(s));
      document.addEventListener('kg:media-change',()=>refresh(s));
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh(s);});
    }
    if(anchor.nextElementSibling!==s.element)anchor.after(s.element);
    refresh(s);return s;
  }
  window.KGHomeTrends={mount,refresh:media=>{const s=states.get(media);if(s)refresh(s);}};
})();

/* Series home editorial block, adapted from the supplied Stitch layout. */
(() => {
  const DAY=86400000;
  const REUSE_TTL=30*60*1000;
  const platforms={all:'Все',netflix:'Netflix',prime:'Prime Video',disney:'Disney+',hbomax:'HBO Max',apple:'Apple TV+',hulu:'Hulu',paramount:'Paramount+',peacock:'Peacock',max:'HBO',crunchyroll:'Crunchyroll',fx:'FX',showtime:'Showtime',starz:'Starz',amc:'AMC+'};
  const mainKeys=Object.keys(platforms), networks={netflix:213,apple:2552,max:49,prime:1024,fx:88,disney:2739,hulu:453,paramount:4330,peacock:3353,hbomax:3186,amc:4661,starz:318,showtime:67,crunchyroll:1112};
  const aliases={netflix:/^Netflix$/i,apple:/^Apple TV(?:\+| Plus)?$/i,max:/^HBO$/i,prime:/^Amazon Prime Video$|^Prime Video$/i,fx:/^FX$/i,disney:/^Disney\+$/i,hulu:/^Hulu$/i,paramount:/^Paramount(?: Plus|\+)(?: Premium| Essential)?$/i,peacock:/^Peacock( Premium)?$/i,hbomax:/^Max$|^HBO Max$/i,amc:/^AMC(?:\+| Plus)$/i,starz:/^Starz$/i,showtime:/^Showtime$/i,crunchyroll:/^Crunchyroll$/i};
  const networkOnly=k=>k==='max'||k==='showtime';
  const logos=new Map(),providerIds=new Map();let region='US',mode='original',regionToken=0,providerKey='',providerPending=null,regionalExpanded=false;
  const readPref=k=>{try{return localStorage.getItem(k)}catch{return null}};
  const savePref=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
  function platformMarkup(){
    const tiles = Object.keys(platforms).filter(key => key !== 'all').slice(0, 16).map(key => {
      const label = uiText(platforms[key]);
      const logo = window.KGLegalWatch.logoMarkup(label, logos.get(key));
      return `<button type="button" data-sh-platform="${key}" aria-pressed="${platform===key}" title="${esc(label)}">${logo}<span class="kg-sh-platform-label">${esc(label)}</span></button>`;
    });
    tiles.unshift(`<button type="button" data-sh-platform="all" aria-pressed="${platform==='all'}" title="${esc(uiText('Все'))}"><span class="kg-provider-logo kg-service-all-icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg></span><span class="kg-sh-platform-label">${esc(uiText('Все'))}</span></button>`);
    return window.KGLegalWatch.serviceRowsMarkup(tiles, regionalExpanded, 'kg-series-services-extra');
  }
  async function loadProviders(){
    const key=String(apiKey||'')+':'+region;
    if(!apiKey||providerKey===key)return providerPending;
    providerKey=key;const token=++regionToken,requestedRegion=region;
    providerPending=(async()=>{
      const [global,local]=await Promise.allSettled([tmdb('watch/providers/tv'),tmdb('watch/providers/tv',{watch_region:requestedRegion})]);
      if(token!==regionToken)return;
      providerIds.clear();
      for(const k of Object.keys(platforms))if(!mainKeys.includes(k)){delete platforms[k];logos.delete(k)}
      const isStreamingProvider=row=>Number(row?.provider_id) !== 2 && !/^Apple TV Store(?:\s|$)/i.test(String(row?.provider_name||"").trim());
      const rows=(local.value?.results||[]).filter(isStreamingProvider),world=(global.value?.results||[]).filter(isStreamingProvider),used=new Set();
      for(const k of mainKeys.slice(1)){
        const matches=rows.filter(x=>matchesProvider(k,x.provider_name));
        const item=matches[0]||world.find(x=>matchesProvider(k,x.provider_name));
        if(matches.length){providerIds.set(k,matches.map(x=>x.provider_id));matches.forEach(x=>used.add(x.provider_id));}
        if(item?.logo_path)logos.set(k,'https://image.tmdb.org/t/p/w185'+item.logo_path);
        else if(networks[k])tmdb('network/'+networks[k]).then(x=>{if(token===regionToken&&x.logo_path){logos.set(k,'https://image.tmdb.org/t/p/w185'+x.logo_path);updatePlatforms()}}).catch(()=>{});
      }
      for(const x of rows.slice().sort((a,b)=>a.display_priority-b.display_priority)){
        if(used.has(x.provider_id))continue;const k='provider_'+Number(x.provider_id);platforms[k]=x.provider_name;providerIds.set(k,[x.provider_id]);if(x.logo_path)logos.set(k,'https://image.tmdb.org/t/p/w185'+x.logo_path);
      }
      if(local.status==='rejected')providerKey='';
      updatePlatforms();
    })();return providerPending;
  }
  function matchesProvider(k,name){
    const n=String(name||'');
    if(aliases[k]?.test(n))return true;
    const variants={apple:/^Apple TV(?:\+| Plus)?(?: Amazon Channel)?$/i,netflix:/^Netflix(?: Standard with Ads)?$/i,prime:/^(Amazon )?Prime Video(?: with Ads)?$/i,max:/^(HBO Max|Max)(?: Amazon Channel| Standard| Basic With Ads)?$/i,hbomax:/^(HBO Max|Max)(?: Amazon Channel| Standard| Basic With Ads)?$/i,disney:/^Disney(?:\+| Plus)(?: Standard with Ads)?$/i,hulu:/^Hulu(?: with Ads)?$/i,paramount:/^Paramount(?:\+| Plus)(?: .*)?$/i,peacock:/^Peacock(?: Premium)?(?: Plus)?$/i,amc:/^AMC(?:\+| Plus)(?: .*)?$/i,starz:/^Starz(?: .*)?$/i,showtime:/^Showtime(?: .*)?$/i,crunchyroll:/^Crunchyroll(?: .*)?$/i};
    return !!variants[k]?.test(n);
  }
  function updatePlatforms(){
    const rail = root?.querySelector('.kg-sh-platform-scroll');
    if (!rail) return;
    const active = document.activeElement;
    const focus = active.closest('[data-watch-more]') ? '[data-watch-more]' :
      active.dataset.shPlatform ? `[data-sh-platform="${CSS.escape(active.dataset.shPlatform)}"]` : null;
    rail.innerHTML = platformMarkup();
    const controls = root.querySelector('.kg-sh-service-actions');
    if (controls) controls.outerHTML = platformControls();
    localizeInterfaceMarkup(root.querySelector('.kg-sh-platforms'));
    if (focus) root.querySelector(focus)?.focus({preventScroll:true});
  }
  function platformControls(){
    return `<div class="kg-sh-service-actions"><button type="button" data-sh-mode ${networkOnly(platform)?'disabled':''}>${esc(uiText(mode==='original'?'Оригинальные сериалы':'Доступны для просмотра'))} ↔</button></div>`;
  }

  const penguinId=194764;
  const penguinOverview=()=>filmLanguage==="ru"
    ?"Освальд Кобблпот начинает кровавую битву за власть на тёмных улицах разрушенного Готэма после падения криминальной империи Фальконе."
    :"Oswald Cobblepot begins a bloody battle for power on the dark streets of a devastated Gotham after the fall of Falcone's criminal empire.";

  function seriesOverview(film){
    const overview=film._movenEditorial
      ?String(film.overview||"").trim()
      :filmSynopsis(film.overview);
    return overview||(window.KGSeries.rawId(film.id)===penguinId?penguinOverview():'');
  }

  const seedRows=[
    [penguinId,'Пингвин','The Penguin','max',0], [94997,'Дом Дракона','House of the Dragon','max',1],
    [136315,'Медведь','The Bear','fx',2], [95480,'Медленные лошади','Slow Horses','apple',3],
    [94605,'Аркейн','Arcane','netflix',4], [126308,'Сёгун','Shōgun','fx',5],
    [76479,'Пацаны','The Boys','prime',6], [70523,'Тьма','Dark','netflix',7], [46648,'Настоящий детектив','True Detective','max',8]
  ];
  const art=new Map(seedRows.map(([id,,,,index])=>[id,`assets/series-hub/reference-${index}.jpg`]));
  const seeds=()=>seedRows.map(([id,title,original_title,service])=>({...window.KGSeries.normalize({
        id,
        title:filmLanguage==="en"?original_title:title,
        original_title,
        adult:false
    }),_hubService:service,_hubReference:true,overview:id===penguinId?penguinOverview():''}));
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=(name,size=16)=>{
    const paths={star:'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.9L12 17.8l-6.2 3.3L7 14.2 2 9.3l6.9-1z',chevron:'M9 5l7 7-7 7',info:'M12 8h.01M11 11h1v6m10-5a10 10 0 1 1-20 0 10 10 0 0 1 20 0',calendar:'M7 2v4m10-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2',filter:'M3 4h18l-7 8v7l-4 2v-9z',spark:'M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z',grid:'M3 3h4v4H3zm7 0h4v4h-4zm7 0h4v4h-4zM3 10h4v4H3zm7 0h4v4h-4zm7 0h4v4h-4zM3 17h4v4H3zm7 0h4v4h-4zm7 0h4v4h-4z'};
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="${['star','grid'].includes(name)?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]||paths.info}"/></svg>`;
  };
  const dateKey=(date=new Date())=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  const dayAfter=(day,offset)=>dateKey(new Date(new Date(day+'T12:00:00').getTime()+offset*DAY));
  const plural=(count,forms)=>uiCountText(count,...forms);
  const seasons=f=>Number(f.number_of_seasons)>0?plural(Number(f.number_of_seasons),['{count} сезон','{count} сезона','{count} сезонов']):'—';
  const episodes=f=>Number(f.number_of_episodes)>0?plural(Number(f.number_of_episodes),['{count} серия','{count} серии','{count} серий']):'—';
  const title=f=>f.title||f.name||uiText('Сериал');
  const image=(f,portrait=false)=>art.get(window.KGSeries.rawId(f.id))||(portrait?f.poster_path||f.backdrop_path:f.backdrop_path||f.poster_path)&&`https://image.tmdb.org/t/p/${portrait?'w500':'w780'}${portrait?f.poster_path||f.backdrop_path:f.backdrop_path||f.poster_path}`||'';
  const heroImage=f=>f.backdrop_path?`https://image.tmdb.org/t/p/w1280${f.backdrop_path}`:f.poster_path?`https://image.tmdb.org/t/p/w780${f.poster_path}`:image(f);
  function service(f){
    if(f._hubService&&f._hubService!=='all'&&Object.hasOwn(platforms,f._hubService))return f._hubService;
    const names=(f.networks||[]).map(n=>n.name||'').join(' ').toLowerCase();
    if(/netflix/.test(names))return 'netflix';if(/apple/.test(names))return 'apple';if(/hbo|\bmax\b/.test(names))return 'max';if(/amazon|prime/.test(names))return 'prime';
    if(/\bfx\b/.test(names)||(f.production_companies||[]).some(c=>/\bfx\b/i.test(c.name||'')))return 'fx';
    return f._hubService||seedRows.find(row=>row[0]===window.KGSeries.rawId(f.id))?.[3]||'other';
  }
  const serviceLabel=f=>platforms[service(f)]||(f.networks||[])[0]?.name||uiText('Сериал');
  function scheduleFor(shows,today=dateKey(),days=7){
    const until=dayAfter(today,days),result=[],known=new Set();
    for(const show of shows)for(const episode of [show.last_episode_to_air,show.next_episode_to_air]){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(episode?.air_date||'') || episode.air_date<today || episode.air_date>until)continue;
      const key=`${show.id}:${episode.season_number}:${episode.episode_number}`;if(known.has(key))continue;known.add(key);result.push({show,episode});
    }
    return result.sort((a,b)=>a.episode.air_date.localeCompare(b.episode.air_date)||title(a.show).localeCompare(title(b.show)));
  }
  function categoryQuery(category,today=dateKey()){
    const query={sort_by:'popularity.desc','vote_count.gte':platform==='all'?10:0};
    if(category==='week')Object.assign(query,{'air_date.gte':today,'air_date.lte':dayAfter(today,7)});
    else if (quickGenres[category]) query.with_genres = quickGenres[category];
    else if(category==='complete')query.with_status='3';
    return query;
  }
  const quickGenres = {scifi:'10765', drama:'18', comedy:'35', crime:'80', adventure:'10759', mystery:'9648'};
  const categories = [
    ['all','Все жанры'], ['scifi','Фантастика'], ['drama','Драма'], ['comedy','Комедия'],
    ['crime','Криминал'], ['adventure','Приключения'], ['mystery','Детектив'],
    ['week','Премьеры недели'], ['complete','Завершенные сезоны']
  ];
  let root,category='all',platform='all',generation=0,loadedKey='',loading=false,expanded=false;
  let completedAt=0;
  let scheduleRequested=false;
  let scheduleObserver;
  const networkCache=new Map(),featured=new Map();
  let period=7,sortMode=0,limits={},pages={},pageRows={},pendingPages={},busy=new Set(),errors=new Set();
  const resetFeeds=()=>{limits={top:8,premieres:6,popular:6,schedule:6};pages={};pageRows={};pendingPages={};busy=new Set();errors=new Set();scheduleRequested=false;};resetFeeds();
  let heroFrame=0,heroKey='';
  let data={hero:null,popular:[],premieres:[],schedule:[],top:[]},allShows=new Map();
  const heading=(text,aside='')=>`<div class="kg-sh-heading"><h3>${esc(uiText(text))}</h3>${aside}</div>`;
  const badge=f=>`<span class="kg-sh-score">${icon('star',11)} ${Number(f.vote_average)>0?interfaceRatingFormat.format(Number(f.vote_average)):'—'}</span>`;
  function bookmark(f){return kgBookmarkButton(f);}
  function remember(shows){for(const f of shows)if(f?.id)allShows.set(String(f.id),f);}
  let displayedEditorialSeries=null;

  const editorialTextCache=new Map();
  const editorialTextRequests=new Set();

  function editorialTextKey(f){
    return JSON.stringify([
      window.KGDailyEditorial.utcDate(),
      f.id,
      filmLanguage,
      filmLocale,
      String(apiKey||"")
    ]);
  }

  function hydrateEditorialText(f,key){

    if(
      !apiKey||
      !window.KGSeries.active||
      editorialTextRequests.has(key)
    )return;

    editorialTextRequests.add(key);

    const preferred=filmTextLanguage(f);

    const originalLanguageRequested=
      preferred===f.original_language &&
      preferred===filmLocale.split("-")[0];

    filmDetails(f.id).then(d=>{

      if(!d)return;

      const updates={};

      function usable(text,lang){

        return typeof text==="string" &&
          Boolean(text.trim()) &&
          (
            lang===preferred ||
            (
              !lang &&
              originalLanguageRequested &&
              (
                !d.originalLang ||
                d.originalLang===preferred
              )
            )
          );
      }

      if(
        filmLanguage!=="original" &&
        usable(d.title,d.titleLang)
      ){
        updates.title=d.title.trim();
        updates.titleLang=preferred;
      }

      if(usable(d.overview,d.overviewLang)){
        updates.overview=d.overview.trim();
        updates.overviewLang=preferred;
      }

      editorialTextCache.set(key,updates);

      const current=calendarSeries();

      if(
        current &&
        window.KGSeries.active &&
        editorialTextKey(current)===key
      ){
        updateHero();
      }

    }).catch(()=>{
      // Offline editorial metadata remains available.
      // Do not retry on every category or provider change.
    });
  }



  function calendarSeries(){
    const item=window.KGDailyEditorial?.get("tv");

    if(!item)return null;

    const row=window.KGDailyEditorial.localize(
      item,filmLanguage,selectMovieText
    );

    const normalized=window.KGSeries.normalize({
      ...row,
      name:row.title,
      original_name:row.original_title
    });

    if(
      !normalized ||
      Number(window.KGSeries.rawId(normalized.id))
        !==Number(row.id) ||
      Number(normalized.id)===Number(row.id)
    ){
      throw new Error(
        "Invalid editorial TV identity"
      );
    }

    return {
      ...row,
      ...normalized,
      media_type:"tv",
      title:row.title,
      original_title:row.original_title,
      backdrop_path:row.backdrop_path,
      poster_path:row.poster_path,
      overview:row.overview,
      vote_average:row.vote_average,
      vote_count:row.vote_count,
      first_air_date:row.first_air_date,
      release_date:row.first_air_date,
      genres:row.genres||[],
      number_of_seasons:row.number_of_seasons,
      number_of_episodes:row.number_of_episodes
    };
  }

  function editorialHomeMarkup(f){
    if(f)return heroMarkup(f);

    return `<div class="kg-sh-hero" data-sh-hero>
      <p class="kg-moven-day-label">${esc(uiText("Выбор дня MOVEN"))}</p>
      <p role="status">${esc(uiText("Выбор дня пока недоступен."))}</p>
    </div>`;
  }

  function heroMarkup(f,{label='Выбор дня MOVEN'}={}){
    if(!f)return `<div class="kg-sh-hero" data-sh-hero hidden></div>`;
    const daily=label==='Выбор дня MOVEN';
    const provider=serviceLabel(f);
    const knownProvider=provider &&
      provider!==uiText('Сериал') &&
      provider!=='Сериал';

    const year=String(
      f.first_air_date||f.release_date||''
    ).slice(0,4);

    const counts=[
      seasons(f),episodes(f)
    ].filter(value=>value!=='—').join(' · ');

    const dailyBadges=`<span class="kg-sh-score">★ ${Number(f.vote_average)>0?interfaceRatingFormat.format(Number(f.vote_average)):'—'}</span>${/^\d{4}$/.test(year)?`<span class="kg-sh-meta-badge">${esc(year)}</span>`:''}${counts?`<span class="kg-sh-meta-badge">${esc(counts)}</span>`:''}${knownProvider?`<span class="kg-sh-provider" data-sh-hero-platform>${esc(provider)}</span>`:''}`;

    const ribbon = `<button type="button" class="kg-sh-showcase-ribbon" data-sh-open="${f.id}" aria-label="${esc(uiText('Открыть сериал {title}',{title:title(f)}))}">${daily?`<span><span class="material-symbols-outlined" aria-hidden="true">auto_awesome</span><b>${esc(uiText(label))}</b></span>`:`<span><i></i><b>${esc(uiText(label))} · ${esc(serviceLabel(f))}</b></span>${icon('spark',13)}`}</button>`;
    const titleBlock = `<div><h2>${esc(title(f))}</h2>${daily?'':`<p class="kg-sh-hero-sub">${esc([f.original_title!==title(f)?f.original_title:'',(f.genres||[]).slice(0,3).map(g=>g.name||g).join(', ')].filter(Boolean).join(' · '))}</p>`}</div>`;
    const badges = `<div class="kg-sh-badges">${daily?dailyBadges:`<span class="kg-sh-exclusive">${esc(uiText(label))}</span><span class="kg-sh-provider" data-sh-hero-platform>${esc(serviceLabel(f))}</span>${badge(f)}<span class="kg-sh-meta-badge">${esc(seasons(f))} · ${esc(episodes(f))}</span><span class="kg-sh-format">${esc(uiText(f.status==='Ended'?'Завершён':'Сериал'))}</span>`}</div>`;
    return `<div class="kg-sh-hero" data-sh-hero data-service="${service(f)}">
      ${daily?'':ribbon}
      <div class="kg-sh-hero-card" data-sh-open="${f.id}">
        <div class="kg-sh-parallax"><div class="kg-sh-bg-layer is-active" style="background-image:url('${esc(heroImage(f))}')"></div><div class="kg-sh-bg-layer"></div></div>
        <div class="kg-sh-hero-shade"></div><span class="kg-sh-scroll-cue" aria-hidden="true">↓</span>
        <div class="kg-sh-hero-copy"><div class="kg-sh-content-crossfade">
          ${daily?ribbon+titleBlock+badges:badges+titleBlock}
          <p class="kg-sh-synopsis">${esc(seriesOverview(f)||uiText('Откройте карточку, чтобы узнать больше о сериале.'))}</p>
          <div class="kg-sh-hero-actions"><button type="button" class="kg-sh-primary" data-sh-open="${f.id}">${daily?esc(uiText('Подробнее'))+icon('chevron',20):icon('info',20)+esc(uiText('О сериале'))}</button>${bookmark(f)}</div>
        </div></div>
      </div>
    </div>`;
  }
  function premiereMarkup(f,top=false,rank=0){
    return `<article class="kg-sh-card kg-sh-premiere" data-sh-card data-sh-id="${f.id}" data-service="${service(f)}"><div class="kg-sh-portrait"><button type="button" class="kg-sh-art-button" data-sh-open="${f.id}" aria-label="${esc(uiText('Открыть сериал {title}',{title:title(f)}))}"><img src="${esc(image(f,true))}" alt="" loading="lazy"></button>${top?'':`<span class="kg-sh-ribbon">${esc(uiText(f._hubReference?'В подборке':Number(f.number_of_seasons)>1?'Новый сезон':'Премьера'))}</span>`}${bookmark(f)}<div class="kg-sh-poster-foot">${badge(f)}<span class="kg-sh-service">${esc(serviceLabel(f))}</span></div></div><button type="button" class="kg-sh-title" data-sh-open="${f.id}">${esc(title(f))}</button><p class="kg-sh-muted kg-sh-truncate">${esc(seasons(f))}${f.genres?.[0]?' · '+esc(f.genres[0].name||f.genres[0]):''}</p></article>`;
  }
  function popularMarkup(f){
    return `<article class="kg-sh-card kg-sh-popular" data-sh-card data-sh-id="${f.id}" data-service="${service(f)}"><div class="kg-sh-still"><button type="button" class="kg-sh-art-button" data-sh-open="${f.id}" aria-label="${esc(uiText('Открыть сериал {title}',{title:title(f)}))}"><img src="${esc(image(f))}" alt="" loading="lazy"></button><span class="kg-sh-still-service">${esc(serviceLabel(f))}</span>${badge(f)}${bookmark(f)}</div><button type="button" class="kg-sh-title" data-sh-open="${f.id}">${esc(title(f))}</button><div class="kg-sh-counts"><span>${esc(seasons(f))}</span><span>${esc(episodes(f))}</span></div></article>`;
  }
  function scheduleMarkup({show:f,episode:e}){
    const today=dateKey(),label=e.air_date===today?uiText('Сегодня'):e.air_date===dayAfter(today,1)?uiText('Завтра'):new Date(e.air_date+'T12:00:00').toLocaleDateString(interfaceLanguage,{day:'numeric',month:'short'});
    return `<article class="kg-sh-card kg-sh-episode ${e.air_date===today?'is-today':''}" data-sh-card data-sh-id="${f.id}" data-service="${service(f)}"><div class="kg-sh-episode-top"><span class="kg-sh-day">${e.air_date===today?'<i></i>':''}${esc(label)}</span><span>${esc(new Date(e.air_date+'T12:00:00').toLocaleDateString(interfaceLanguage,{weekday:'short'}))}</span></div><button type="button" class="kg-sh-episode-body" data-sh-open="${f.id}"><img src="${esc(image(f,true))}" alt="" loading="lazy"><span><b>${esc(title(f))}</b><small>${esc(uiText('Сезон {season} · Эпизод {episode}',{season:e.season_number,episode:e.episode_number}))}</small><span class="kg-sh-truncate">${esc(e.name||uiText('Новая серия'))}</span></span></button><div class="kg-sh-episode-foot"><span>${icon('calendar',14)}${esc(serviceLabel(f))}</span><button type="button" data-sh-open="${f.id}">${esc(uiText('Подробнее'))}${icon('chevron',14)}</button></div></article>`;
  }
  function render(){
    if(!root)return;const rails=[...root.querySelectorAll('.kg-sh-categories,.kg-sh-platform-scroll,.kg-sh-scroll')].map(el=>el.scrollLeft);const focused=root.contains(document.activeElement)?['data-sh-platform','data-sh-category','data-sh-more','data-sh-open','data-kg-bookmark'].map(key=>[key,document.activeElement.getAttribute(key)]).find(([,value])=>value!==null):null;
    remember([data.hero,...data.popular,...data.premieres,...(data.top||[]),...data.schedule.map(x=>x.show)]);
    const liveHero=root.querySelector('[data-sh-hero]');
    const scheduleActions = `<div class="kg-sh-schedule-actions">
      <button type="button" data-sh-period>${esc(uiText(period===7?'Неделя':'Месяц'))}${icon('chevron',14)}</button>
      ${window.KGReleaseFollow.calendarShortcut()}
    </div>`;
    const categoryButtons = categories.map(([key, text]) =>
      `<button type="button" data-sh-category="${key}" aria-pressed="${category===key}">${esc(uiText(text))}</button>`
    ).join('');
    const quickCategories = `<div class="kg-sh-categories kg-home-quick-categories" role="group" aria-label="${esc(uiText('Категории'))}">${categoryButtons}</div>`;
    const holder=document.createElement('div');holder.innerHTML=`${editorialHomeMarkup(calendarSeries())}${quickCategories}<section class="kg-sh-platforms">${heading('Сервисы', platformControls())}<div class="kg-sh-platform-scroll">${platformMarkup()}</div><div class="kg-trend-rail" data-sh-service-feed aria-busy="false"></div></section><section id="kg-home-top-tv" class="kg-sh-premieres kg-home-ranked-tv">${heading('Топ лучших сериалов',`<div class="kg-trend-actions"><button type="button" data-top-tv-arrow="-1" aria-label="${esc(uiText('Назад'))}"><span style="transform:rotate(180deg)">${icon('chevron')}</span></button><button type="button" data-top-tv-arrow="1" aria-label="${esc(uiText('Далее'))}">${icon('chevron')}</button></div>`)}<div class="kg-sh-scroll" data-sh-feed="top">${feedMarkup('top')}</div></section><section class="kg-sh-schedule">${heading('График выхода новых серий',scheduleActions)}<div class="kg-sh-scroll" data-sh-schedule data-sh-feed="schedule">${feedMarkup('schedule')}</div></section><section class="kg-sh-premieres">${heading('Громкие премьеры и продолжения')}<div class="kg-sh-scroll" data-sh-feed="premieres">${feedMarkup('premieres')}</div></section><section class="kg-sh-popular-section">${heading('Популярно в сети',`<button type="button" data-sh-sort>${esc(uiText(['Популярность','Рейтинг','Новинки'][sortMode]))}${icon('chevron',14)}</button>`)}<div class="kg-sh-grid" data-sh-feed="popular">${feedMarkup('popular')}</div></section><div class="kg-sh-empty" data-sh-empty hidden>${icon('info',30)}<h4>${esc(uiText('Релизы не найдены'))}</h4><p>${esc(uiText('На данной платформе пока нет добавленных премьер в этом разделе.'))}</p><button type="button" data-sh-reset>${esc(uiText('Показать все сериалы'))}</button></div><p class="kg-sh-data-status" data-sh-status role="status"></p>`;
    const personal=root.querySelector('#kg-home-personal-tv');

    if(liveHero){
      liveHero.hidden=false;

      for(const child of [...root.children]){
        if(child!==liveHero&&child!==personal)child.remove();
      }

      let afterPersonal=false;

      for(const child of [...holder.children]){
        if(child.matches('[data-sh-hero]'))continue;

        if(personal&&!afterPersonal){
          root.insertBefore(child,personal);
        }else{
          root.append(child);
        }

        if(child.matches('.kg-sh-platforms')){
          afterPersonal=true;
        }
      }

      updateHero(data.hero);
    }else{
      root.append(...holder.children);
      heroKey='';
      queueParallax();
    }
    localizeInterfaceMarkup(root);root.querySelectorAll('.kg-sh-categories,.kg-sh-platform-scroll,.kg-sh-scroll').forEach((el,i)=>el.scrollLeft=rails[i]||0);if(focused)root.querySelector(`[${focused[0]}="${focused[1]}"]`)?.focus({preventScroll:true});applyPlatform(platform);
    window.KGHomeTrends.mount('tv',root.querySelector('.kg-sh-platforms'),()=>quickGenres[category]||'',(f,b)=>openSeries(f,b));
    mountGems();
    window.KGHomeHistory?.mount('tv',root.querySelector('#kg-home-gems-tv'),(f,b)=>openSeries(f,b));
    window.KGHomeCinema.mount('tv',root.querySelector('#kg-home-history-tv')||root.querySelector('#kg-home-gems-tv'),(f,b)=>openSeries(f,b));
    syncServiceRail();
    scheduleObserver?.disconnect();
    if(window.IntersectionObserver){
      scheduleObserver=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting))loadInitialSchedule();
      },{rootMargin:'150px 0px'});
      scheduleObserver.observe(root.querySelector('.kg-sh-schedule'));
    }
  }
  function selectPlatform(value){
    if(!root||!Object.hasOwn(platforms,value))return;platform=value;
    root.querySelectorAll('[data-sh-platform]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.shPlatform===value)));
  }
  function applyPlatform(value){
    if(!root || !Object.hasOwn(platforms,value))return;platform=value;const matches=new Set();
    root.querySelectorAll('[data-sh-platform]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.shPlatform===value)));
    root.querySelectorAll('[data-sh-card]').forEach(card=>{
      const match=value==='all'||card.dataset.service===value;
      if(match)matches.add(card.dataset.shId);
      card.classList.remove('is-fading');card.classList.toggle('is-hidden',!match);
    });

    root.querySelector('[data-sh-empty]').hidden=loading||value==='all'||matches.size>0;
    updateHero();
  }
  function updateHero(){
    if(!root)return;

    const base=calendarSeries();

    const textKey=base
      ?editorialTextKey(base):"";

    const f=base
      ?{
        ...base,
        ...editorialTextCache.get(textKey)
      }
      :null;

    if(base)hydrateEditorialText(base,textKey);

    const date=window.KGDailyEditorial?.utcDate()
      ||new Date().toISOString().slice(0,10);

    const key=JSON.stringify([
      date,
      f?.id||null,
      filmLanguage,
      interfaceLanguage,
      f?.title||"",
      f?.overview||""
    ]);

    const live=root.querySelector("[data-sh-hero]");

    displayedEditorialSeries=f;

    if(f)remember([f]);

    const correctIdentity=f
      ?live?.querySelector(".kg-sh-hero-card")
        ?.dataset.shOpen===String(f.id)
      :Boolean(live?.querySelector('[role="status"]'));

    if(
      live &&
      correctIdentity &&
      heroKey===key
    ){
      live.hidden=false;
      return;
    }

    const holder=document.createElement("div");

    holder.innerHTML=editorialHomeMarkup(f);

    const target=holder.firstElementChild;

    if(live){
      live.replaceWith(target);
    }else{
      const categories=root.querySelector(
        ".kg-sh-categories"
      );

      if(categories){
        categories.before(target);
      }else{
        root.prepend(target);
      }
    }

    heroKey=key;
    localizeInterfaceMarkup(target);
    queueParallax();
  }

  function parallaxState(scroll){
    if(scroll<0){const pull=Math.min(-scroll/240,1);return {y:0,scale:1.08+pull*.20,textY:0,textScale:1+pull*.04,opacity:1,blur:0,cue:1};}
    return {y:scroll*.38,scale:1.08,textY:-scroll*.16,textScale:1,opacity:1,blur:0,cue:Math.max(0,1-scroll/80)};
  }
  function queueParallax(){if(heroFrame)return;heroFrame=requestAnimationFrame(()=>{
    heroFrame=0;if(!window.KGSeries.active||window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)return;
    for(const hero of document.querySelectorAll('.kg-sh-hero-card')){
      const rect=hero.getBoundingClientRect();if(!rect.height||rect.bottom<0||rect.top>window.innerHeight)continue;
      const state=parallaxState(window.pageYOffset<0?window.pageYOffset:Math.max(0,-rect.top));
      hero.querySelector('.kg-sh-parallax').style.transform=`translate3d(0,${state.y.toFixed(2)}px,0) scale(${state.scale.toFixed(4)})`;
      const copy=hero.querySelector('.kg-sh-hero-copy');copy.style.transform=`translate3d(0,${state.textY.toFixed(2)}px,0) scale(${state.textScale})`;copy.style.opacity='1';copy.style.filter='none';
      hero.querySelector('.kg-sh-scroll-cue').hidden=state.cue<1;
    }
  });}
  function openSeries(film, opener, options){
    return window.KGFilmCard.openDialog({...film,overview:seriesOverview(film),_kgGlobalRelated:true},opener,options);
  }
  function mountDiscovery(host,model){
    const f={...model,original_title:model.originalTitle||model.original_title,vote_average:model.average??model.vote_average,vote_count:model.votes??model.vote_count};
    host.__kgSeriesDiscoveryFilm=f;
    const markup=`<div class="kg-sh kg-sh-discovery" data-selected-film="${f.id}">${heroMarkup(f,{label:'Найденный сериал'})}</div>`;
    if(host.__kgSeriesDiscoveryMarkup!==markup||!host.querySelector('.kg-sh-discovery')){host.innerHTML=markup;host.__kgSeriesDiscoveryMarkup=markup;}
    if(!host.__kgSeriesDiscoveryBound){
      host.__kgSeriesDiscoveryBound=true;
      host.addEventListener('click',event=>{
        if(event.target.closest('[data-kg-bookmark]'))return;
        const open=event.target.closest('[data-sh-open]'),film=host.__kgSeriesDiscoveryFilm;
        if(!open||!film||open.dataset.shOpen!==String(film.id))return;
        const opener=open.matches('button,a')?open:open.querySelector('.kg-sh-primary')||open;
        const button=opener.matches('.kg-sh-showcase-ribbon')?'.kg-sh-showcase-ribbon':'.kg-sh-primary';
        openSeries(film,opener,{
          resolveOpener:()=>host.querySelector(`${button}[data-sh-open="${CSS.escape(String(film.id))}"]`)
        });
      });
    }
    queueParallax();return host.firstElementChild;
  }
  function platformResults(rows,selected){return rows.filter(movieCatalog.allows).map(f=>selected==='all'?f:{...f,_hubService:selected});}
  async function tmdb(path,params={},options={}){
    const query={language:filmLocale,include_adult:'false',...params};
    if(/^tv\/\d+$/.test(path))delete query.include_adult;
    return requestTmdb(path,query,options);
  }
  // One filter per selection, shared by every feed. Never silently widen it.
  function buildStreamingFilter(selected, selectedMode, selectedRegion, ids=[]){
    if(selected==='all')return {};
    if(networkOnly(selected)||selectedMode==='original')return networks[selected]?{with_networks:networks[selected]}:null;
    return ids.length?{with_watch_providers:[...new Set(ids)].join('|'),watch_region:selectedRegion}:null;
  }
  async function networkQuery(selected, selectedMode, selectedRegion){
    if(networkOnly(selected))selectedMode='original';
    if(selected!=='all'&&selectedMode==='available')await loadProviders();
    if(selectedRegion!==region)throw new Error('Region changed');
    if(selected!=='all'&&selectedMode==='available'&&!providerKey)throw new Error('Provider lookup failed');
    const filter=buildStreamingFilter(selected,selectedMode,selectedRegion,providerIds.get(selected)||[]);
    return {filter,notice:filter===null?'Для этой платформы нет данных в выбранной стране или режиме. Попробуйте изменить страну или режим.':''};
  }
  async function discoverFeed(query,filter,page,signal){
    const result=await tmdb('discover/tv',{...query,...filter,page},{signal});
    if(!Array.isArray(result.results))throw new Error('Invalid TMDB results');
    return result;
  }

  /* HOME-AUDIT.08: default all-services selection. */
  const serviceRail={cache:new Map(),credential:null,job:null,paint:null,items:[]};
  function syncServiceRail(force=false){
    const rail=root?.querySelector('[data-sh-service-feed]');
    if(!rail||!window.KGSeries.active)return;
    const s=serviceRail,selected=platform,selectedMode=mode,selectedRegion=region;
    const locale=filmLocale,genreQuery=categoryQuery(category),today=dateKey();
    if(s.credential!==apiKey){s.credential=apiKey;s.cache.clear();s.job?.controller.abort();s.job=null;s.paint=null;}
    const key=JSON.stringify([selected,selectedMode,selectedRegion,locale,category,today]);
    const view=JSON.stringify([key,interfaceLanguage,filmLanguage]);
    function currentRail(){return root?.querySelector('[data-sh-service-feed]');}
    function status(text,retry=false){const el=currentRail();if(!el)return;s.items=[];s.paint=null;el.innerHTML=`<p class="kg-sh-message" role="status">${esc(uiText(text))}${retry?` <button type="button" data-sh-service-retry>${esc(uiText('Повторить'))}</button>`:''}</p>`;}
    function paint(rows){const el=currentRail();if(!el)return;
      s.items=rows.map(f=>localizeFilmListItem(window.KGSeries.normalize(f))).filter(f=>f?.id);
      if(!s.items.length){status('Нет результатов');s.paint={el,view};return;}
      el.innerHTML=s.items.map(f=>`<button type="button" class="kg-trend-card" data-sh-service-open="${esc(f.id)}" data-id="${esc(f.id)}"><span class="kg-trend-poster">${filmPosterMarkup({...f,localizedPoster:{path:f.localizedPoster?.path||f.poster_path,showTitle:false}},'w342')||''}<span class="kg-trend-rating">★ ${esc(interfaceRatingFormat.format(Number(f.vote_average)||0))}</span></span><strong>${esc(title(f))}</strong><small>${esc(String(f.first_air_date||f.release_date||'').slice(0,4))}</small></button>`).join('');
      el.scrollLeft=0;s.paint={el,view};
    }
    if(!apiKey){s.job?.controller.abort();s.job=null;status('Нет данных');rail.setAttribute('aria-busy','false');return;}
    const cached=s.cache.get(key);
    if(!force&&cached&&Date.now()-cached.at<30*60*1000){
      if(s.job){s.job.controller.abort();s.job=null;}
      if(s.paint?.el!==rail||s.paint.view!==view)paint(cached.rows);
      rail.setAttribute('aria-busy','false');return;
    }
    if(!force&&s.job?.view===view){if(!rail.children.length)status('Загружаем…');rail.setAttribute('aria-busy','true');return;}
    s.job?.controller.abort();const job={view,controller:new AbortController()};s.job=job;
    status('Загружаем…');rail.setAttribute('aria-busy','true');
    (async()=>{
      let filter;
      if(selected==='all'){
        await loadProviders();
        if(s.job!==job||region!==selectedRegion)return;
        if(providerKey!==String(apiKey||'')+':'+selectedRegion)throw Error('Provider lookup failed');
        const ids=[...new Set([...providerIds.values()].flat())].filter(id=>Number.isSafeInteger(id)&&id>0).sort((a,b)=>a-b);
        filter=ids.length?{with_watch_providers:ids.join('|'),watch_region:selectedRegion}:null;
      }else{
        filter=(await networkQuery(selected,selectedMode,selectedRegion)).filter;
      }
      if(s.job!==job||!window.KGSeries.active)return;
      if(!filter){s.cache.set(key,{rows:[],at:Date.now()});paint([]);return;}
      const query={...genreQuery,...filter,sort_by:selected==='all'?'vote_average.desc':'popularity.desc',...(selected==='all'?{'vote_count.gte':100}:{}),...(filter.with_watch_providers?{with_watch_monetization_types:'flatrate|free|ads'}:{}),page:1};
      const result=await tmdb('discover/tv',query,{signal:job.controller.signal});
      if(s.job!==job||!window.KGSeries.active)return;
      if(!Array.isArray(result?.results))throw Error('Invalid service results');
      const seen=new Set(),rows=[];
      for(const f of result.results){if(!Number.isSafeInteger(f?.id)||f.id<=0||seen.has(f.id)||!movieCatalog.allows(f))continue;if(selected==='all'&&(!Number.isFinite(f.vote_average)||f.vote_average<=0||Number(f.vote_count)<100))continue;seen.add(f.id);rows.push(f);if(rows.length===12)break;}
      s.cache.set(key,{rows,at:Date.now()});while(s.cache.size>24)s.cache.delete(s.cache.keys().next().value);paint(rows);
    })().catch(()=>{if(s.job===job)status('Не удалось загрузить',true);}).finally(()=>{if(s.job===job){s.job=null;currentRail()?.setAttribute('aria-busy','false');}});
  }

  let activeFilter=null;
  // Successful TV metadata shared across load generations.
  const DETAIL_TTL=30*60*1000;
  const DETAIL_MAX=500;
  const detailMetadataCache=new Map();

  function detailMetadataKey(id){
    return JSON.stringify([
      String(apiKey||''),
      'tv/'+window.KGSeries.rawId(id),
      filmLocale,
      'append_to_response=keywords'
    ]);
  }

  function readDetailMetadata(key){
    const entry=detailMetadataCache.get(key);
    if(!entry)return undefined;

    const age=Date.now()-entry.savedAt;

    if(age<0||age>=DETAIL_TTL||
       !movieCatalog.allows(entry.raw)){
      detailMetadataCache.delete(key);
      return undefined;
    }

    // LRU touch without extending the original TTL.
    detailMetadataCache.delete(key);
    detailMetadataCache.set(key,entry);

    return entry.raw;
  }

  function writeDetailMetadata(key,raw){
    if(!movieCatalog.allows(raw))return;

    const now=Date.now();

    for(const [cachedKey,entry] of detailMetadataCache){
      const age=now-entry.savedAt;
      if(age<0||age>=DETAIL_TTL){
        detailMetadataCache.delete(cachedKey);
      }
    }

    detailMetadataCache.delete(key);
    detailMetadataCache.set(key,{raw,savedAt:now});

    while(detailMetadataCache.size>DETAIL_MAX){
      const oldest=detailMetadataCache.keys().next().value;
      detailMetadataCache.delete(oldest);
    }
  }

  // One metadata scheduler shared by all load generations.
  const detailJobs=[];
  let detailRunning=0;
  let generationController=new AbortController();

  function pumpDetailJobs(){
    while(detailRunning<4&&detailJobs.length){
      const index=detailJobs.findIndex(job=>job.priority>0);
      const job=detailJobs.splice(index<0?0:index,1)[0];

      if(!job.current()){
        job.cancel();
        continue;
      }

      detailRunning++;

      job.run().finally(()=>{
        detailRunning--;
        pumpDetailJobs();
      });
    }
  }

  function cancelDetailGeneration(){
    generationController.abort();

    for(let i=detailJobs.length-1;i>=0;i--){
      const job=detailJobs[i];

      if(!job.current()){
        detailJobs.splice(i,1);
        job.cancel();
      }
    }
  }

  function detailQueue(signal){
    const cache=new Map(),queued=new Map();

    return (f,token,priority=0)=>{
      if(token!==generation||signal.aborted){
        return Promise.resolve(null);
      }

      const key=detailMetadataKey(f.id);

      const current=()=>token===generation&&
        !signal.aborted&&key===detailMetadataKey(f.id);

      const waiting=queued.get(key);

      if(waiting){
        waiting.priority=Math.max(waiting.priority,priority);
      }

      if(!cache.has(key)){
        let resolve;
        const promise=new Promise(r=>{resolve=r;});

        const job={
          key,
          priority,
          current,

          cancel:()=>{
            queued.delete(key);
            resolve(null);
          },

          run:async()=>{
            queued.delete(key);

            try{
              if(!current()){
                resolve(null);
                return;
              }

              let raw=readDetailMetadata(key);

              if(raw===undefined){
                raw=await tmdb(
                  `tv/${window.KGSeries.rawId(f.id)}`,
                  {},
                  {signal}
                );

                if(!current()){
                  resolve(null);
                  return;
                }

                if(movieCatalog.allows(raw)){
                  writeDetailMetadata(key,raw);
                }
              }

              resolve(movieCatalog.allows(raw)?raw:null);

            }catch(error){
              if(!current()){
                resolve(null);
                return;
              }

              console.warn('[SeriesHub v12.2] detail',
                window.KGSeries.rawId(f.id),
                error.code||error.name);

              resolve(error.code==='CATALOG_RESTRICTED'
                ?null:undefined);
            }
          }
        };

        cache.set(key,promise);
        queued.set(key,job);
        detailJobs.push(job);
        pumpDetailJobs();
      }

      const pending=cache.get(key);

      return pending.then(raw=>{
        if(cache.get(key)===pending){
          cache.delete(key);
        }

        if(!current())return null;
        if(raw===undefined)return undefined;
        if(!raw||!movieCatalog.allows(raw))return null;

        return {
          ...f,
          ...localizeFilmListItem(raw),
          _hubService:f._hubService
        };
      });
    };
  }
  let getDetail=detailQueue(generationController.signal);
  function feedMarkup(k){
    if(k==='schedule'&&apiKey&&!scheduleRequested){
      return `<button type="button" class="kg-sh-feed-more kg-sh-more-schedule" data-sh-feed-more="schedule">${esc(uiText('Открыть'))}</button>`;
    }
    const rows=data[k]||[],filtered=rows.filter(x=>platform==='all'||service(k==='schedule'?x.show:x)===platform);
    const cards=filtered.slice(0,limits[k]).map((x,i)=>k==='schedule'?scheduleMarkup(x):k==='popular'?popularMarkup(x):premiereMarkup(x,k==='top',i+1)).join('');
    const more=filtered.length>limits[k]||!pages[k]?.done||errors.has(k);
    const label=uiText(busy.has(k)?'Загрузка…':errors.has(k)?'Повторить':'Ещё');
    return cards+(!cards?`<p class="kg-sh-message">${esc(uiText(busy.has(k)||loading?'Загрузка…':errors.has(k)?'Не удалось загрузить':'Нет результатов'))}</p>`:'')+(more?`<button type="button" class="kg-sh-feed-more ${k==='top'||k==='premieres'?'kg-sh-more-poster':k==='schedule'?'kg-sh-more-schedule':'kg-sh-more-small'}" data-sh-feed-more="${k}" ${busy.has(k)?'disabled':''}><span>＋</span>${esc(label)}</button>`:'');
  }
  // Update only the affected feed; preserve the rail and existing cards.
  function updateFeed(k){
    const rail=root?.querySelector(`[data-sh-feed="${k}"]`);if(!rail)return;
    // Keep controls below a loaded schedule in place while the deferred
    // refresh swaps episode cards for its shorter placeholder.
    if(k==='schedule'){
      if(apiKey && (!scheduleRequested || busy.has(k))){
        if(rail.querySelector('[data-sh-card]')){
          rail.style.minHeight=rail.getBoundingClientRect().height+'px';
        }
      }else{
        rail.style.removeProperty('min-height');
      }
    }
    const left=rail.scrollLeft;
    remember((data[k]||[]).map(x=>k==='schedule'?x.show:x));
    const next=document.createElement('div');next.innerHTML=feedMarkup(k);
    const oldCards=[...rail.querySelectorAll('[data-sh-card]')];
    const newCards=[...next.querySelectorAll('[data-sh-card]')];
    const prefix=oldCards.every((card,i)=>newCards[i]?.outerHTML===card.outerHTML);
    if(prefix){
      for(const child of [...rail.children])if(!child.matches('[data-sh-card]'))child.remove();
      rail.append(...newCards.slice(oldCards.length),...[...next.children].filter(x=>!x.matches('[data-sh-card]')));
    }else{rail.replaceChildren(...next.children);}
    localizeInterfaceMarkup(rail);rail.scrollLeft=left;
    const empty=root.querySelector('[data-sh-empty]');if(empty&&rail.querySelector('[data-sh-card]'))empty.hidden=true;
  }
  function feedQuery(k,today){
    const q=categoryQuery(category,today);
    if(k==='top')return {...q,sort_by:'vote_average.desc','vote_count.gte':platform==='all'?200:20};
    if(k==='popular')return {...q,sort_by:['popularity.desc','vote_average.desc','first_air_date.desc'][sortMode],...(sortMode===1?{'vote_count.gte':platform==='all'?100:20}:sortMode===2?{'first_air_date.lte':today}:{})};
    if(k==='premieres')return {...q,'air_date.gte':category==='week'?today:dayAfter(today,-30),'air_date.lte':dayAfter(today,7)};
    return {...q,'air_date.gte':today,'air_date.lte':dayAfter(today,period)};
  }
  // Resolve the first eligible hero in discovery order.
  // Duplicate IDs retain the last eligible metadata record.
  async function earlyPopularHero(rows,tasks,token){
    const groups=new Map();
    const visited=new Set();

    const isCurrent=()=>
      token===generation&&window.KGSeries.active;

    const eligible=(detail,index)=>{
      if(!detail)return null;

      const item={
        ...detail,
        _hubService:rows[index]._hubService
      };

      return movieCatalog.allows(item)?item:null;
    };

    for(let i=0;i<rows.length;i++){
      const key=String(rows[i].id);

      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(i);
    }

    for(let i=0;i<rows.length;i++){
      if(!isCurrent())return null;

      const detail=await tasks[i];

      if(!isCurrent())return null;

      const first=eligible(detail,i);

      if(!first)continue;

      const key=String(first.id);

      if(visited.has(key))continue;
      visited.add(key);

      const indices=groups.get(key)||[i];

      const values=await Promise.all(
        indices.map(index=>tasks[index])
      );

      if(!isCurrent())return null;

      let candidate=null;

      for(let j=0;j<indices.length;j++){
        const item=eligible(values[j],indices[j]);

        if(item)candidate=item;
      }

      if(candidate?.backdrop_path&&
         movieCatalog.allows(candidate)){
        return candidate;
      }
    }

    return null;
  }

  /* HOME-AUDIT.15: progressive verified TV page hydration */
  async function extendVisiblePage(state,limit,priorIds,resolveBatch,current,needHero=false){
    const ids=new Set(priorIds);
    for(const f of state.verified)ids.add(String(f.id));
    let failed=false;
    while(current()&&state.next<state.rows.length&&
          (ids.size<limit||(needHero&&!state.verified.some(f=>f.backdrop_path)))){
      const start=state.next;
      const count=Math.min(4,Math.max(1,limit-ids.size));
      const chunk=state.rows.slice(start,start+count);
      const details=await resolveBatch(chunk,start);
      if(!current())return {cancelled:true,failed:false};
      if(details.length!==chunk.length)throw Error('Invalid TV detail batch');
      for(let i=0;i<chunk.length;i++){
        const detail=details[i];
        if(detail===undefined){failed=true;continue;}
        if(!detail)continue;
        const film={...detail,_hubService:chunk[i]._hubService};
        state.verified.push(film);ids.add(String(film.id));
      }
      state.next+=chunk.length;
      if(failed)break;
    }
    return {cancelled:!current(),failed};
  }
  async function fetchPage(k,token,onEarlyHero=null){
    if(token!==generation||generationController.signal.aborted||busy.has(k)||pages[k]?.done)return;
    const signal=generationController.signal;
    busy.add(k);errors.delete(k);if(!loading)updateFeed(k);
    try{
      const filter=activeFilter?.filter,selected=platform;if(token!==generation)return;if(filter==null){pages[k]={page:0,done:true};return;}
      const page=(pages[k]?.page||0)+1,today=dateKey();
      const current=()=>token===generation&&!signal.aborted;
      let state=pendingPages[k];
      if(!state||state.page!==page){
        const result=await discoverFeed(feedQuery(k,today),filter,page,signal);
        if(!current())return;
        const rows=platformResults(result.results.map(f=>localizeFilmListItem(window.KGSeries.normalize(f))),selected);
        state={page,rows,next:0,verified:[],received:result.results.length,totalPages:Math.min(result.total_pages||1,500)};
        if(k!=='schedule')pendingPages[k]=state;
      }
      let earlySent=false;
      function resolveBatch(rows,start){
        const tasks=rows.map((f,i)=>getDetail(f,token,loading&&page===1&&k==='popular'&&start+i<4?1:0));
        if(onEarlyHero&&loading&&page===1&&k==='popular'&&!earlySent){
          earlyPopularHero(rows,tasks,token).then(hero=>{
            if(hero&&!earlySent&&current()&&loading&&window.KGSeries.active){earlySent=true;onEarlyHero(hero);}
          }).catch(()=>{});
        }
        return Promise.all(tasks).then(details=>details.map(f=>f===undefined?undefined:f&&movieCatalog.allows(f)?f:null));
      }
      let failed=false,enriched;
      if(k==='schedule'){
        // Scan the full schedule page: later candidates may air sooner.
        const details=await resolveBatch(state.rows,0);
        if(!current())return;
        failed=details.some(f=>f===undefined);
        enriched=state.rows.flatMap((f,i)=>details[i]?[{...details[i],_hubService:f._hubService}]:[]).filter(movieCatalog.allows);
        state.next=state.rows.length;
      }else{
        const priorIds=new Set([...(pageRows[k]||new Map()).entries()].filter(([p])=>p!==page).flatMap(([,items])=>items.map(f=>String(f.id))));
        const outcome=await extendVisiblePage(state,limits[k],priorIds,resolveBatch,current,k==='popular'&&page===1);
        if(outcome.cancelled)return;
        failed=outcome.failed;
        enriched=state.verified.filter(movieCatalog.allows);
      }
      if(failed)errors.add(k);
      const incoming=k==='schedule'?scheduleFor(enriched,today,period):enriched;
      console.info('[SeriesHub v12.2]',selected,k,{page,filter,received:state.received,allowed:state.rows.length,verified:enriched.length,processed:state.next,shown:incoming.length});
      const key=x=>k==='schedule'?`${x.show.id}:${x.episode.season_number}:${x.episode.episode_number}`:String(x.id);
      // Replace the retried page instead of appending
      // recovered items to the end of the feed.
      if(!pageRows[k])pageRows[k]=new Map();
      pageRows[k].set(page,incoming);

      const orderedRows=[...pageRows[k].entries()]
        .sort((a,b)=>a[0]-b[0])
        .flatMap(([,rows])=>rows);

      data[k]=[...new Map(
        orderedRows.map(x=>[key(x),x])
      ).values()];
      if(k==='schedule')data[k].sort((a,b)=>a.episode.air_date.localeCompare(b.episode.air_date));
      if(failed){
        delete pendingPages[k];
      }else if(state.next>=state.rows.length){
        delete pendingPages[k];pages[k]={page,done:page>=state.totalPages};
      }else{
        pages[k]={page:page-1,done:false};
      }
    }catch(error){if(token===generation){errors.add(k);console.warn("[SeriesHub v12.2] feed",k,error.name);}}finally{if(token===generation){busy.delete(k);if(!loading)updateFeed(k);}}
  }
  function selectHero(){
    const firstPage=k=>[
      ...new Map(
        (pageRows[k]?.get(1)||[])
          .map(f=>[String(f.id),f])
      ).values()
    ];
    const hero=firstPage('popular').find(f=>f.backdrop_path)
      ||firstPage('premieres')[0]
      ||firstPage('top')[0];

    data.hero=hero||null;

    if(hero&&platform==='all'){
      featured.set(category,hero);
    }

    return hero;
  }

  function syncHero(){
    updateHero();
  }

  function loadInitialSchedule(){
    if(!window.KGSeries.active||!apiKey||loading||!completedAt||
       loadedKey!==selectionKey()||scheduleRequested)return;
    scheduleRequested=true;
    return fetchPage('schedule',generation);
  }

  function syncScheduleViewport(){
    const section=root.querySelector('.kg-sh-schedule');
    if(!section?.getClientRects().length)return;
    const bounds=section.getBoundingClientRect();
    if(!window.IntersectionObserver||(bounds.bottom>=-150&&bounds.top<=window.innerHeight+150)){
      loadInitialSchedule();
    }
  }

  async function moreFeed(k){
    if(loading||!Object.hasOwn(limits,k)||busy.has(k)||!apiKey)return;
    if(k==='schedule'&&!scheduleRequested)return loadInitialSchedule();
    const token=generation;
    if(errors.has(k)){
      const retryPage=(pages[k]?.page||0)+1;
      await fetchPage(k,token);

      if(
        token===generation &&
        !loading &&
        window.KGSeries.active &&
        !errors.has(k) &&
        k!=='schedule' && retryPage===1
      ){
        syncHero(selectHero());
      }

      return;
    }
    limits[k]+=6;
    /* HOME-AUDIT.15: fill across a progressive page boundary */
    if((data[k]||[]).length<limits[k]&&!pages[k]?.done){
      // The first pass can exhaust the retained candidates without filling
      // the requested six-card increment. Fetch at most one more API page.
      // Keep the schedule's full-page date verification unchanged.
      const passes=k==='schedule'?1:2;
      for(let i=0;i<passes;i++){
        if(token!==generation||generationController.signal.aborted||errors.has(k)||pages[k]?.done||(data[k]||[]).length>=limits[k])break;
        await fetchPage(k,token);
      }
    }else if(token===generation)updateFeed(k);
  }
  function selectionKey(){
    return JSON.stringify([
      String(apiKey||''),
      category,
      platform,
      period,
      sortMode,
      region,
      mode,
      filmLocale,
      interfaceLanguage,
      dateKey()
    ]);
  }

  function canReuseLoaded(){
    const age=Date.now()-completedAt;

    return Boolean(
      root &&
      root.isConnected &&
      apiKey &&
      completedAt>0 &&
      age>=0 &&
      age<REUSE_TTL &&
      loadedKey===selectionKey() &&
      !loading &&
      busy.size===0 &&
      errors.size===0 &&
      providerKey===String(apiKey||'')+':'+region &&
      ['popular','premieres','top'].every(k=>Object.hasOwn(pages,k)) &&
      (!scheduleRequested||Object.hasOwn(pages,'schedule'))
    );
  }

  function leaveSeries(){
    serviceRail.job?.controller.abort();serviceRail.job=null;
    if(loading||busy.size>0){
      completedAt=0;
      generation++;
      cancelDetailGeneration();
      loading=false;
      root?.removeAttribute('aria-busy');
    }
  }

  async function load(force=false){
    if(!root || !window.KGSeries.active)return;
    const key=selectionKey();
    if(!force&&loading&&loadedKey===key)return;
    completedAt=0;
    const token=++generation;
    cancelDetailGeneration();
    generationController=new AbortController();
    resetFeeds();
    getDetail=detailQueue(generationController.signal);
    loadProviders();
    syncServiceRail();
    
    if(!apiKey){root.querySelector('[data-sh-status]').textContent=uiText('Добавьте ключ TMDB, чтобы обновлять сериалы и расписание.');return;}
    loadedKey=key;loading=true;root.setAttribute('aria-busy','true');root.querySelector('[data-sh-empty]').hidden=true;root.querySelector('[data-sh-status]').textContent='';

    try{
      data={hero:null,popular:[],premieres:[],schedule:[],top:[]};
      const resolved=await networkQuery(platform,mode,region);if(token!==generation)return;activeFilter=resolved;
      let earlyHero=null;
      let earlyOpen=true;

      function publishHero(hero){
        if(token!==generation||!window.KGSeries.active)return;

        data.hero=hero||null;


        // Register the early hero before enabling its actions.
        if(hero)remember([hero]);

        // Preserve the viewport when the hero changes height.
        const heroAnchor=[...root.querySelectorAll('.kg-sh-platforms,[data-sh-feed]')]
          .find(el=>el.getBoundingClientRect().bottom>0);
        const heroBefore=heroAnchor?.getBoundingClientRect().top;

        syncHero(hero);

        if(heroAnchor&&Number.isFinite(heroBefore)){
          const delta=heroAnchor.getBoundingClientRect().top-heroBefore;
          if(Math.abs(delta)>1){
            let scroller=heroAnchor.parentElement;
            while(scroller&&scroller!==document.body&&!/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)){
              scroller=scroller.parentElement;
            }
            if(scroller&&scroller!==document.body&&scroller.scrollHeight>scroller.clientHeight){
              scroller.scrollTop+=delta;
            }else{
              window.scrollBy(0,delta);
            }
          }
        }
      }

      // The schedule checks the whole page for episode dates. Load it near its section.
      const feedTasks=Object.fromEntries(
        ['popular','premieres','top']
          .map(k=>[k,fetchPage(k,token,
            k==='popular'?hero=>{
              if(!earlyOpen||token!==generation||!loading||
                 !window.KGSeries.active)return;

              publishHero(hero);
              earlyHero=hero;
            }:null
          )])
      );

      const feedsReady=Promise.allSettled(
        Object.values(feedTasks)
      );

      await feedTasks.popular;
      earlyOpen=false;
      if(token!==generation||!window.KGSeries.active)return;

      if(!data.popular.some(f=>f.backdrop_path)){
        await feedTasks.premieres;
        if(token!==generation||!window.KGSeries.active)return;

        if(!data.premieres.length){
          await feedTasks.top;
          if(token!==generation||!window.KGSeries.active)return;
        }
      }

      const hero=selectHero();

      // Reconcile against the original complete-feed selector.
      if(!earlyHero||
         JSON.stringify(earlyHero)!==JSON.stringify(hero)){
        publishHero(hero);
      }else if(hero){
        remember([hero]);
      }

      // Finalize the remaining feeds without delaying the hero.
      await feedsReady;
      if(token!==generation||!window.KGSeries.active)return;
      const anchor=[...root.querySelectorAll('.kg-sh-platforms,[data-sh-feed]')].find(el=>el.getBoundingClientRect().bottom>0);
      const before=anchor?.getBoundingClientRect().top;
      loading=false;root.removeAttribute('aria-busy');
      for(const k of ['schedule','top','premieres','popular'])updateFeed(k);
      const empty=root.querySelector('[data-sh-empty]');empty.hidden=true;
      const periodButton=root.querySelector('[data-sh-period]');if(periodButton)periodButton.innerHTML=esc(uiText(period===7?'Неделя':'Месяц'))+icon('chevron',14);
      const sortButton=root.querySelector('[data-sh-sort]');if(sortButton)sortButton.innerHTML=esc(uiText(['Популярность','Рейтинг','Новинки'][sortMode]))+icon('chevron',14);
      root.querySelector('[data-sh-status]').textContent=activeFilter?.notice?uiText(activeFilter.notice):'';
      if(anchor&&Number.isFinite(before)){const delta=anchor.getBoundingClientRect().top-before;if(Math.abs(delta)>1){let scroller=anchor.parentElement;while(scroller&&scroller!==document.body&&!/(auto|scroll)/.test(getComputedStyle(scroller).overflowY))scroller=scroller.parentElement;if(scroller&&scroller!==document.body&&scroller.scrollHeight>scroller.clientHeight)scroller.scrollTop+=delta;else window.scrollBy(0,delta);}}
      // Keep the initial load timestamp even when a feed
      // needs retry. canReuseLoaded still requires every
      // feed to be complete and free of errors.
      if(
        loadedKey===selectionKey() &&
        busy.size===0
      ){
        completedAt=Date.now();
        syncScheduleViewport();
      }
    }catch{if(token!==generation)return;completedAt=0;loading=false;root.removeAttribute('aria-busy');root.querySelector('[data-sh-empty]').hidden=true;if(!data.schedule.length)root.querySelector('[data-sh-schedule]').innerHTML=`<div class="kg-sh-message"><p>${esc(uiText('Не удалось загрузить расписание.'))}</p><button type="button" data-sh-retry>${esc(uiText('Повторить'))}</button></div>`;root.querySelector('[data-sh-status]').innerHTML=`${esc(uiText('Не удалось обновить сериалы.'))} <button type="button" data-sh-retry>${esc(uiText('Повторить'))}</button>`;}
  }

  // HOME BLOCK 8 TV: hidden gems, independent of the existing feed scheduler.
  const gemsLabels={ru:'Скрытые шедевры',uk:'Приховані шедеври',en:'Hidden gems',pl:'Ukryte perełki',de:'Verborgene Schätze',fr:'Pépites méconnues',es:'Joyas ocultas',it:'Gemme nascoste'};
  const gemsCardLimit=8;
  const gemsPageLimit=3;
  const gemsCache=new Map();
  let gems=null;
  function gemsId(value){return String(window.KGSeries.rawId(Number(value)));}
  function gemsExcluded(){
    const excluded=new Set();
    const selectors=['#kg-home-trends-tv [data-trend-id]','#kg-home-top-tv [data-sh-id]','#kg-home-personal-tv:not([hidden]) [data-recommendation-action="film"][data-id]','[data-sh-hero] .kg-sh-hero-card[data-sh-open]'];
    for(const node of root.querySelectorAll(selectors.join(','))){
      const id=node.dataset.trendId||node.dataset.shId||node.dataset.id||node.dataset.shOpen;
      if(id && !node.classList.contains('is-hidden'))excluded.add(gemsId(id));
    }
    return excluded;
  }
  function gemsEligible(f){
    return Number.isSafeInteger(Number(f?.id))&&Number(f.id)>0&&movieCatalog.allows(f)&&
      Number.isFinite(Number(f.vote_average))&&Number(f.vote_average)>=7.5&&Number(f.vote_average)<=10&&
      Number.isInteger(Number(f.vote_count))&&Number(f.vote_count)>=100&&Number(f.vote_count)<=1500&&
      /^\/[\w.-]+$/.test(f.poster_path||'');
  }
  function gemsSelection(rows,today,excluded){
    const unique=new Map();
    for(const raw of rows){
      if(!gemsEligible(raw))continue;
      const f=window.KGSeries.normalize(raw);
      if(!f?.id||!window.KGSeries.isSeriesId(f.id))continue;
      const id=gemsId(f.id);
      if(!unique.has(id))unique.set(id,f);
    }
    const pool=[...unique.values()];
    if(!pool.length)return [];
    const day=Math.floor(Date.parse(today+'T00:00:00Z')/DAY);
    const offset=((day*gemsCardLimit)%pool.length+pool.length)%pool.length;
    return pool.slice(offset).concat(pool.slice(0,offset)).filter(f=>!excluded.has(gemsId(f.id))).slice(0,gemsCardLimit).map(localizeFilmListItem);
  }
  function gemsArrows(){
    if(!gems)return;
    const r=gems.rail;
    gems.element.querySelector('[data-trend-arrow="-1"]').disabled=r.scrollLeft<2;
    gems.element.querySelector('[data-trend-arrow="1"]').disabled=r.scrollLeft>=r.scrollWidth-r.clientWidth-2;
  }
  function gemsStatus(text,retry=false){
    const markup=`<p class="kg-sh-message" role="status">${esc(uiText(text))}${retry?` <button type="button" data-gems-retry>${esc(uiText('Повторить'))}</button>`:''}</p>`;
    if(gems.signature===markup)return;
    gems.signature=markup;gems.items=[];gems.rail.innerHTML=markup;gemsArrows();
  }
  function gemsDraw(selected){
    if(!selected.length){gemsStatus('Нет результатов');return;}
    const markup=selected.map(f=>`<button type="button" class="kg-trend-card" data-gems-id="${f.id}"><span class="kg-trend-poster">${filmPosterMarkup({...f,localizedPoster:{path:f.localizedPoster?.path||f.poster_path,showTitle:false}},'w342')||''}<span class="kg-trend-rating">★ ${esc(interfaceRatingFormat.format(Number(f.vote_average)))}</span></span><strong>${esc(title(f))}</strong><small>${esc(String(f.first_air_date||f.release_date||'').slice(0,4))}</small></button>`).join('');
    gems.items=selected;
    if(gems.signature===markup)return;
    const left=gems.rail.scrollLeft,focused=document.activeElement?.dataset.gemsId;
    gems.signature=markup;gems.rail.innerHTML=markup;gems.rail.scrollLeft=left;
    if(focused)gems.rail.querySelector(`[data-gems-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
    gemsArrows();
  }
  function gemsCancel(){
    if(!gems?.pending)return;
    const pending=gems.pending;gems.pending=null;pending.controller.abort();
    gems.rail.removeAttribute('aria-busy');
  }
  function gemsSync(force=false){
    if(!gems||!gems.element.isConnected)return;
    const label=gemsLabels[String(interfaceLanguage).split('-')[0]]||gemsLabels.en;
    if(gems.heading.textContent!==label)gems.heading.textContent=label;
    for(const [direction,text] of [['-1','Назад'],['1','Далее']])gems.element.querySelector(`[data-trend-arrow="${direction}"]`).setAttribute('aria-label',uiText(text));
    if(!window.KGSeries.active||!apiKey){gemsCancel();gemsStatus('Нет данных');return;}
    if(loading){gemsCancel();gemsStatus('Загружаем…');return;}
    const filter=buildStreamingFilter(platform,mode,region,providerIds.get(platform)||[]);
    if(filter===null){gemsCancel();gemsStatus('Нет результатов');return;}
    const today=dateKey(),query={...categoryQuery(category,today),...filter,sort_by:'popularity.desc','vote_average.gte':7.5,'vote_count.gte':100,'vote_count.lte':1500,'first_air_date.lte':today};
    const key=JSON.stringify([String(apiKey),filmLocale,today,query]);
    if(gems.key!==key){gemsCancel();gems.key=key;gems.failed='';gemsStatus('Загружаем…');}
    let catalogue=gemsCache.get(key)||{rows:[],nextPage:1,lastPage:gemsPageLimit};
    let selected=gemsSelection(catalogue.rows,today,gemsExcluded());
    if(selected.length===gemsCardLimit||catalogue.nextPage>catalogue.lastPage){
      gemsDraw(selected);
      return;
    }
    if(!force&&(gems.failed===key||gems.pending?.key===key))return;
    if(!force&&!gems.near){
      if(catalogue.rows.length)gemsDraw(selected);
      return;
    }
    if(gems.pending)gemsCancel();
    const job={key,controller:new AbortController()};gems.pending=job;gems.rail.setAttribute('aria-busy','true');gemsStatus('Загружаем…');
    (async()=>{
      while(selected.length<gemsCardLimit&&catalogue.nextPage<=catalogue.lastPage){
        const page=catalogue.nextPage;
        const result=await tmdb('discover/tv',{...query,page},{signal:job.controller.signal});
        if(gems.pending!==job)return;
        if(!Array.isArray(result?.results))throw new Error('Invalid hidden gems response');
        catalogue={
          rows:catalogue.rows.concat(result.results),
          nextPage:page+1,
          lastPage:Math.min(Number(result.total_pages)||1,gemsPageLimit)
        };
        gemsCache.set(key,catalogue);
        while(gemsCache.size>8)gemsCache.delete(gemsCache.keys().next().value);
        selected=gemsSelection(catalogue.rows,today,gemsExcluded());
      }
      if(gems.pending!==job)return;
      gems.failed='';gemsDraw(selected);
    })().catch(()=>{if(gems.pending===job){gems.failed=key;gemsStatus('Не удалось загрузить',true);}}).finally(()=>{if(gems.pending===job){gems.pending=null;gems.rail.removeAttribute('aria-busy');}});
  }
  function mountGems(){
    if(!gems){
      const element=document.createElement('section');element.id='kg-home-gems-tv';element.className='kg-sh kg-home-trends';element.setAttribute('aria-labelledby','kg-home-gems-tv-title');
      element.innerHTML=`<div class="kg-sh-heading"><h3 id="kg-home-gems-tv-title"></h3><div class="kg-trend-actions"><button type="button" data-trend-arrow="-1"><span style="transform:rotate(180deg)">${icon('chevron')}</span></button><button type="button" data-trend-arrow="1">${icon('chevron')}</button></div></div><div class="kg-trend-rail" data-gems-feed></div>`;
      gems={element,heading:element.querySelector('h3'),rail:element.querySelector('[data-gems-feed]'),items:[],near:false,signature:'',key:'',failed:'',pending:null};
      element.addEventListener('click',event=>{
        const b=event.target.closest('button');if(!b)return;
        if(b.hasAttribute('data-trend-arrow')){gems.rail.scrollBy({left:Number(b.dataset.trendArrow)*gems.rail.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
        if(b.hasAttribute('data-gems-retry')){gemsSync(true);return;}
        const f=gems.items.find(f=>String(f.id)===b.dataset.gemsId);if(f)openSeries(f,b);
      });
      gems.rail.addEventListener('scroll',gemsArrows,{passive:true});
      if(window.ResizeObserver)new ResizeObserver(gemsArrows).observe(gems.rail);
      if(window.IntersectionObserver)new IntersectionObserver(entries=>{gems.near=entries.some(e=>e.isIntersecting);if(gems.near)gemsSync();},{rootMargin:'100px 0px'}).observe(element);
      else gems.near=true;
      // Reapply exclusions when earlier feeds change and fetch only if the cache cannot fill the rail.
      new MutationObserver(records=>{
        if(records.some(r=>!element.contains(r.target)))gemsSync();
      }).observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden','aria-busy']});
      document.addEventListener('kg:media-change',()=>{if(!window.KGSeries.active)gemsCancel();else gemsSync();});
      window.addEventListener('focus',()=>gemsSync());
      document.addEventListener('visibilitychange',()=>{if(!document.hidden)gemsSync();});
    }
    const anchor=root.querySelector('#kg-home-top-tv');
    if(anchor&&anchor.nextElementSibling!==gems.element)anchor.after(gems.element);
    gemsSync();
  }

  function mount(panel){
    if(root)return;root=document.createElement('section');root.id='kg-series-hub';root.className='kg-sh kg-home-full-width';root.setAttribute('aria-label',uiText('Сериалы: новинки и расписание'));panel.append(root);
    region=window.KGLegalWatch.getEffectiveRegion()||'US';mode=readPref('kgSeriesMode')||'original';const sample=seeds();data={hero:sample[0],popular:[sample[8],sample[2],sample[3],sample[1],sample[4],sample[6]],premieres:[sample[5],sample[4],sample[6],sample[7],sample[3]],schedule:[],top:[]};render();
    document.addEventListener('kg:watch-region-change', () => {
      const updatedRegion = window.KGLegalWatch.getEffectiveRegion() || 'US';
      if (region === updatedRegion) return;
      region = updatedRegion;
      regionalExpanded = false;
      selectPlatform('all');
      if (window.KGSeries.active) load(true);
    });
    root.addEventListener('click',event=>{
      if(event.target.closest('[data-sh-service-retry]')){syncServiceRail(true);return;}
      const serviceOpen=event.target.closest('[data-sh-service-open]');if(serviceOpen){const f=serviceRail.items.find(f=>String(f.id)===serviceOpen.dataset.shServiceOpen);if(f)openSeries(f,serviceOpen);return;}
      if(event.target.closest('[data-watch-more]')){regionalExpanded=!regionalExpanded;updatePlatforms();return;}
      const modeButton=event.target.closest('[data-sh-mode]');
      if(modeButton){
        if(networkOnly(platform))return;
        mode=mode==='original'?'available':'original';
        savePref('kgSeriesMode',mode);
        modeButton.textContent=uiText(
          mode==='original'
            ?'Оригинальные сериалы'
            :'Доступны для просмотра'
        )+' ↔';
        load(true);
        return;
      }

      if(event.target.closest('[data-kg-bookmark]'))return;
      if(event.target.closest('[data-release-action="calendar"]')){
        window.KGReleaseFollow.openCalendar(undefined, () => root.querySelector('[data-release-action="calendar"]'));
        return;
      }
      const topArrow=event.target.closest('[data-top-tv-arrow]');if(topArrow){const rail=root.querySelector('[data-sh-feed="top"]');rail?.scrollBy({left:Number(topArrow.dataset.topTvArrow)*rail.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
       const periodButton=event.target.closest('[data-sh-period]');if(periodButton){period=period===7?30:7;load(true);return;}
      if(event.target.closest('[data-sh-sort]')){sortMode=(sortMode+1)%3;load(true);return;}
      const platformButton=event.target.closest('[data-sh-platform]');if(platformButton){selectPlatform(platformButton.dataset.shPlatform);if(networkOnly(platform)){mode='original';savePref('kgSeriesMode',mode)}else if(platform.startsWith('provider_')){mode='available';savePref('kgSeriesMode',mode)}updatePlatforms();load(true);return;}
      if(event.target.closest('[data-sh-reset]')){selectPlatform('all');load();return;}
      const categoryButton=event.target.closest('[data-sh-category]');if(categoryButton){category=categoryButton.dataset.shCategory;expanded=false;render();load();return;}
      const more=event.target.closest('[data-sh-feed-more]');if(more){moreFeed(more.dataset.shFeedMore);return;}
      if(event.target.closest('[data-sh-retry]')){load(true);return;}
      const open=event.target.closest('[data-sh-open]');if(open){const f=open.closest("[data-sh-hero]")
        ?(
          String(displayedEditorialSeries?.id)
            ===open.dataset.shOpen
          ?displayedEditorialSeries:null
        )
        :allShows.get(open.dataset.shOpen);if(f)openSeries(f,open.matches('button,a')?open:open.querySelector('.kg-sh-primary')||open);}
    });
    function refreshEditorialSeries(){
      if(window.KGSeries.active){updateHero();gemsSync();}
    }

    function scheduleEditorialSeriesMidnight(){
      const now=Date.now();
      const next=
        (Math.floor(now/DAY)+1)*DAY;

      setTimeout(()=>{
        refreshEditorialSeries();
        scheduleEditorialSeriesMidnight();
      },Math.max(50,next-now+50));
    }

    window.addEventListener(
      "focus",refreshEditorialSeries
    );

    window.addEventListener(
      "pageshow",refreshEditorialSeries
    );

    document.addEventListener(
      "visibilitychange",()=>{
        if(document.visibilityState==="visible"){
          refreshEditorialSeries();
        }
      }
    );

    scheduleEditorialSeriesMidnight();
    window.addEventListener("kg:editorial-calendar-changed",refreshEditorialSeries);

    window.addEventListener('scroll',queueParallax,{passive:true});window.addEventListener('resize',queueParallax,{passive:true});
    document.addEventListener('kg:media-change',event=>{
      if(event.detail.mediaType==='tv'){
        updateHero();
        if(!canReuseLoaded())load();
        else{
          syncServiceRail();
          syncScheduleViewport();
        }
      }else{
        leaveSeries();
      }
    });
    document.addEventListener('kg-bookmark-change',()=>{if(root)root.querySelectorAll('[data-kg-bookmark]').forEach(b=>paintBookmarkButton(b,kgIsBookmarked(b.dataset.kgBookmark)));});
  }
  window.KGSeriesHub={mount,mountDiscovery,openSeries,heroMarkup,load,scheduleFor,categoryQuery,service,applyPlatform,parallaxState,platformResults,matchesProvider,discoverFeed,buildStreamingFilter};
})();

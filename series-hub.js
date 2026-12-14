/* Series home editorial block, adapted from the supplied Stitch layout. */
(() => {
  const DAY=86400000;
  const REUSE_TTL=30*60*1000;
  const platforms={all:'Все',netflix:'Netflix',prime:'Prime Video',disney:'Disney+',hbomax:'HBO Max',apple:'Apple TV+',hulu:'Hulu',paramount:'Paramount+',peacock:'Peacock',max:'HBO',crunchyroll:'Crunchyroll',fx:'FX',showtime:'Showtime',starz:'Starz',amc:'AMC+'};
  const mainKeys=Object.keys(platforms), networks={netflix:213,apple:2552,max:49,prime:1024,fx:88,disney:2739,hulu:453,paramount:4330,peacock:3353,hbomax:3186,amc:4661,starz:318,showtime:67,crunchyroll:1112};
  const aliases={netflix:/^Netflix$/i,apple:/^Apple TV(?:\+| Plus)?$/i,max:/^HBO$/i,prime:/^Amazon Prime Video$|^Prime Video$/i,fx:/^FX$/i,disney:/^Disney\+$/i,hulu:/^Hulu$/i,paramount:/^Paramount(?: Plus|\+)(?: Premium| Essential)?$/i,peacock:/^Peacock( Premium)?$/i,hbomax:/^Max$|^HBO Max$/i,amc:/^AMC(?:\+| Plus)$/i,starz:/^Starz$/i,showtime:/^Showtime$/i,crunchyroll:/^Crunchyroll$/i};
  const networkOnly=k=>k==='max'||k==='showtime';
  const logos=new Map(),providerIds=new Map();let regions=[],region='US',mode='original',regionToken=0,providerKey='',providerPending=null,regionalExpanded=false;
  const readPref=k=>{try{return localStorage.getItem(k)}catch{return null}};
  const savePref=(k,v)=>{try{localStorage.setItem(k,v)}catch{}};
  function guessRegion(){try{const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;const zones={'Europe/Warsaw':'PL','Europe/Kyiv':'UA','Europe/Kiev':'UA','Europe/Berlin':'DE','Europe/London':'GB','Europe/Paris':'FR','Europe/Prague':'CZ','Europe/Madrid':'ES','Europe/Rome':'IT','Europe/Lisbon':'PT','America/Toronto':'CA','Asia/Tokyo':'JP','Asia/Seoul':'KR'};return zones[zone]||new Intl.Locale(navigator.language).region||'US'}catch{return 'US'}}
  function countryLabel(code){try{return new Intl.DisplayNames([interfaceLanguage],{type:'region'}).of(code)}catch{return code}}
  function platformMarkup(){const keys=regionalExpanded?Object.keys(platforms):mainKeys;return keys.map(key=>{const label=platforms[key],logo=logos.get(key);return `<button type="button" data-sh-platform="${key}" aria-pressed="${platform===key}" title="${esc(label)}">${key==='all'?icon('grid',18):logo?`<img class="kg-sh-official-logo" src="${esc(logo)}" alt="" loading="lazy">`:''}<span>${esc(uiText(label))}</span></button>`}).join('')+(Object.keys(platforms).length>mainKeys.length?`<button type="button" data-sh-regional>${esc(uiText(regionalExpanded?'Свернуть':'Ещё'))}</button>`:'')}
  async function loadProviders(){
    const key=String(apiKey||'')+':'+region;
    if(!apiKey||providerKey===key)return providerPending;
    providerKey=key;const token=++regionToken,requestedRegion=region;
    providerPending=(async()=>{
      const [global,local,available]=await Promise.allSettled([tmdb('watch/providers/tv'),tmdb('watch/providers/tv',{watch_region:requestedRegion}),tmdb('watch/providers/regions')]);
      if(token!==regionToken)return;
      if(available.status==='fulfilled')regions=available.value.results||[];
      providerIds.clear();
      for(const k of Object.keys(platforms))if(!mainKeys.includes(k)){delete platforms[k];logos.delete(k)}
      const rows=local.value?.results||[],world=global.value?.results||[],used=new Set();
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
  function updatePlatforms(){const rail=root?.querySelector('.kg-sh-platform-scroll');if(!rail)return;const left=rail.scrollLeft;rail.innerHTML=platformMarkup();rail.scrollLeft=left;const controls=root.querySelector('.kg-sh-region-controls');if(controls){controls.outerHTML=regionControls();}localizeInterfaceMarkup(root.querySelector('.kg-sh-platforms'));}
  function regionControls(){const codes=[...new Set([region,...regions.map(x=>x.iso_3166_1),'PL','UA','DE','GB','US'])];return `<div class="kg-sh-region-controls"><label>${esc(uiText('Страна'))} <select data-sh-region>${codes.map(c=>`<option value="${esc(c)}" ${c===region?'selected':''}>${esc(countryLabel(c))}</option>`).join('')}</select></label><button type="button" data-sh-mode ${networkOnly(platform)?'disabled':''}>${esc(uiText(mode==='original'?'Оригинальные сериалы':'Доступны для просмотра'))} ↔</button><button type="button" data-sh-auto>${esc(uiText('Авто'))}</button></div>`}

  const penguinId=194764;
  const penguinOverview=()=>filmLanguage==="ru"
    ?"Освальд Кобблпот начинает кровавую битву за власть на тёмных улицах разрушенного Готэма после падения криминальной империи Фальконе."
    :"Oswald Cobblepot begins a bloody battle for power on the dark streets of a devastated Gotham after the fall of Falcone's criminal empire.";

  function seriesOverview(film){
    if(film?._movenEditorial)return film.overview;
    const overview=filmSynopsis(film.overview);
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
    else if(category==='crime')query.with_genres='80|9648';
    else if(category==='scifi')query.with_genres='10765';
    else if(category==='complete')query.with_status='3';
    return query;
  }
  const categories=[['all','Все новинки'],['week','Премьеры недели'],['crime','Триллер & Детектив'],['scifi','Фантастика'],['complete','Завершенные сезоны']];
  let root,category='all',platform='all',generation=0,loadedKey='',loading=false,expanded=false;
  let completedAt=0;
  const networkCache=new Map(),featured=new Map();
  let period=7,sortMode=0,limits={},pages={},pageRows={},busy=new Set(),errors=new Set();
  const resetFeeds=()=>{limits={top:6,premieres:6,popular:6,schedule:6};pages={};pageRows={};busy=new Set();errors=new Set();};resetFeeds();
  let heroFrame=0,heroKey='';
  let data={hero:null,popular:[],premieres:[],schedule:[],top:[]},allShows=new Map();
  const heading=(text,aside='')=>`<div class="kg-sh-heading"><h3>${esc(uiText(text))}</h3>${aside}</div>`;
  const badge=f=>`<span class="kg-sh-score">${icon('star',11)} ${Number(f.vote_average)>0?interfaceRatingFormat.format(Number(f.vote_average)):'—'}</span>`;
  function bookmark(f){return kgBookmarkButton(f);}
  function remember(shows){for(const f of shows)if(f?.id)allShows.set(String(f.id),f);}
  function heroMarkup(f,{label='Выбор Moven'}={}){
    if(!f)return `<div class="kg-sh-hero" data-sh-hero hidden></div>`;
    return `<div class="kg-sh-hero" data-sh-hero data-service="${service(f)}"><button type="button" class="kg-sh-showcase-ribbon" data-sh-open="${f.id}" aria-label="${esc(uiText('Открыть сериал {title}',{title:title(f)}))}"><span><i></i><b>${esc(uiText(label))} · ${esc(serviceLabel(f))}</b></span>${icon('spark',13)}</button><div class="kg-sh-hero-card" data-sh-open="${f.id}"><div class="kg-sh-parallax"><div class="kg-sh-bg-layer is-active" style="background-image:url('${esc(heroImage(f))}')"></div><div class="kg-sh-bg-layer"></div></div><div class="kg-sh-darkness"></div><div class="kg-sh-hero-shade"></div><span class="kg-sh-scroll-cue" aria-hidden="true">↓</span><div class="kg-sh-hero-copy"><div class="kg-sh-content-crossfade"><div class="kg-sh-badges"><span class="kg-sh-exclusive">${esc(uiText(label))}</span><span class="kg-sh-provider" data-sh-hero-platform>${esc(serviceLabel(f))}</span>${badge(f)}<span class="kg-sh-meta-badge">${esc(seasons(f))} · ${esc(episodes(f))}</span><span class="kg-sh-format">${esc(uiText(f.status==='Ended'?'Завершён':'Сериал'))}</span></div><div><h2>${esc(title(f))}</h2><p class="kg-sh-hero-sub">${esc([f.original_title!==title(f)?f.original_title:'',(f.genres||[]).slice(0,3).map(g=>g.name||g).join(', ')].filter(Boolean).join(' · '))}</p></div><p class="kg-sh-synopsis">${esc(seriesOverview(f)||uiText('Откройте карточку, чтобы узнать больше о сериале.'))}</p><div class="kg-sh-hero-actions"><button type="button" class="kg-sh-primary" data-sh-open="${f.id}">${icon('info',20)}${esc(uiText('О сериале'))}</button>${bookmark(f)}</div></div></div></div></div>`;
  }
  function premiereMarkup(f,top=false){
    return `<article class="kg-sh-card kg-sh-premiere" data-sh-card data-sh-id="${f.id}" data-service="${service(f)}"><div class="kg-sh-portrait"><button type="button" class="kg-sh-art-button" data-sh-open="${f.id}" aria-label="${esc(uiText('Открыть сериал {title}',{title:title(f)}))}"><img src="${esc(image(f,true))}" alt="" loading="lazy"></button><span class="kg-sh-ribbon">${esc(uiText(top?'Топ':f._hubReference?'В подборке':Number(f.number_of_seasons)>1?'Новый сезон':'Премьера'))}</span>${bookmark(f)}<div class="kg-sh-poster-foot">${badge(f)}<span class="kg-sh-service">${esc(serviceLabel(f))}</span></div></div><button type="button" class="kg-sh-title" data-sh-open="${f.id}">${esc(title(f))}</button><p class="kg-sh-muted kg-sh-truncate">${esc(seasons(f))}${f.genres?.[0]?' · '+esc(f.genres[0].name||f.genres[0]):''}</p></article>`;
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
    const holder=document.createElement('div');holder.innerHTML=`<div class="kg-sh-categories">${categories.map(([key,text])=>`<button type="button" data-sh-category="${key}" aria-pressed="${category===key}">${key==='all'?icon('spark',14):''}${esc(uiText(text))}</button>`).join('')}</div>${heroMarkup(calendarSeries()||data.hero)}<section class="kg-sh-platforms">${heading('Сервисы')}${regionControls()}<div class="kg-sh-platform-scroll">${platformMarkup()}</div></section><section class="kg-sh-schedule">${heading('График выхода новых серий',`<button type="button" data-sh-period>${esc(uiText(period===7?'Неделя':'Месяц'))}${icon('chevron',14)}</button>`)}<div class="kg-sh-scroll" data-sh-schedule data-sh-feed="schedule">${feedMarkup('schedule')}</div></section><section class="kg-sh-premieres">${heading('Топ лучших сериалов')}<div class="kg-sh-scroll" data-sh-feed="top">${feedMarkup('top')}</div></section><section class="kg-sh-premieres">${heading('Громкие премьеры и продолжения')}<div class="kg-sh-scroll" data-sh-feed="premieres">${feedMarkup('premieres')}</div></section><section class="kg-sh-popular-section">${heading('Популярно в сети',`<button type="button" data-sh-sort>${esc(uiText(['Популярность','Рейтинг','Новинки'][sortMode]))}${icon('chevron',14)}</button>`)}<div class="kg-sh-grid" data-sh-feed="popular">${feedMarkup('popular')}</div></section><div class="kg-sh-empty" data-sh-empty hidden>${icon('info',30)}<h4>${esc(uiText('Релизы не найдены'))}</h4><p>${esc(uiText('На данной платформе пока нет добавленных премьер в этом разделе.'))}</p><button type="button" data-sh-reset>${esc(uiText('Показать все сериалы'))}</button></div><p class="kg-sh-data-status" data-sh-status role="status"></p>`;
    const personal=root.querySelector('#kg-home-personal-tv');

    if(liveHero){
      liveHero.hidden=!(calendarSeries()||data.hero);

      for(const child of [...root.children]){
        if(child!==liveHero&&child!==personal)child.remove();
      }

      let afterPersonal=false;

      for(const child of [...holder.children]){
        if(child.matches('[data-sh-hero]'))continue;

        if(child.matches('.kg-sh-categories')){
          root.insertBefore(child,liveHero);
          continue;
        }

        if(personal&&!afterPersonal){
          root.insertBefore(child,personal);
        }else{
          root.append(child);
        }

        if(child.querySelector('[data-sh-feed="premieres"]')){
          afterPersonal=true;
        }
      }

      updateHero(data.hero);
    }else{
      root.append(...holder.children);
      heroKey='';
      const initialHero=calendarSeries()||data.hero;
      if(initialHero)remember([initialHero]);
      queueParallax();
    }
    localizeInterfaceMarkup(root);root.querySelectorAll('.kg-sh-categories,.kg-sh-platform-scroll,.kg-sh-scroll').forEach((el,i)=>el.scrollLeft=rails[i]||0);if(focused)root.querySelector(`[${focused[0]}="${focused[1]}"]`)?.focus({preventScroll:true});applyPlatform(platform);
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
    const candidates=[...allShows.values()].filter(f=>value==='all'||service(f)===value);
    const selected=value==='all'?(data.hero||featured.get(category)):candidates.find(f=>f.id===data.hero?.id)||candidates[0]||seeds().find(f=>service(f)===value);
    if(selected&&!loading)updateHero(selected);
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

  function updateHero(f){
    f=calendarSeries()||f;
    const hero=root?.querySelector('[data-sh-hero]');if(!hero||!f)return;
    remember([f]);const key=JSON.stringify([f.id,f.vote_average,f.number_of_episodes,f.overview,heroImage(f),service(f)]);if(key===heroKey)return;heroKey=key;
    const next=document.createElement('div');next.innerHTML=heroMarkup(f);const target=next.firstElementChild;
    const content=hero.querySelector('.kg-sh-content-crossfade'),ribbon=hero.querySelector('.kg-sh-showcase-ribbon');
    if(!content||!ribbon){hero.replaceWith(target);queueParallax();return;}
    const layers=[...hero.querySelectorAll('.kg-sh-bg-layer')];
    layers[0].style.backgroundImage=target.querySelector('.kg-sh-bg-layer').style.backgroundImage;
    layers.forEach((layer,index)=>layer.classList.toggle('is-active',index===0));
    content.innerHTML=target.querySelector('.kg-sh-content-crossfade').innerHTML;ribbon.innerHTML=target.querySelector('.kg-sh-showcase-ribbon').innerHTML;
    ribbon.dataset.shOpen=String(f.id);ribbon.setAttribute('aria-label',target.querySelector('.kg-sh-showcase-ribbon').getAttribute('aria-label'));hero.querySelector('.kg-sh-hero-card').dataset.shOpen=String(f.id);
    hero.dataset.service=service(f);localizeInterfaceMarkup(hero);queueParallax();
  }
  function parallaxState(scroll){
    if(scroll<0){const pull=Math.min(-scroll/240,1);return {y:0,scale:1.08+pull*.20,dark:.30,textY:0,textScale:1+pull*.04,opacity:1,blur:0,cue:1};}
    return {y:scroll*.38,scale:1.08,dark:.30,textY:-scroll*.16,textScale:1,opacity:1,blur:0,cue:Math.max(0,1-scroll/80)};
  }
  function queueParallax(){if(heroFrame)return;heroFrame=requestAnimationFrame(()=>{
    heroFrame=0;if(!window.KGSeries.active||window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)return;
    for(const hero of document.querySelectorAll('.kg-sh-hero-card')){
      const rect=hero.getBoundingClientRect();if(!rect.height||rect.bottom<0||rect.top>window.innerHeight)continue;
      const state=parallaxState(window.pageYOffset<0?window.pageYOffset:Math.max(0,-rect.top));
      hero.querySelector('.kg-sh-parallax').style.transform=`translate3d(0,${state.y.toFixed(2)}px,0) scale(${state.scale.toFixed(4)})`;
      hero.querySelector('.kg-sh-darkness').style.opacity='.30';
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
    const rows=data[k]||[],filtered=rows.filter(x=>platform==='all'||service(k==='schedule'?x.show:x)===platform);
    const cards=filtered.slice(0,limits[k]).map(x=>k==='schedule'?scheduleMarkup(x):k==='popular'?popularMarkup(x):premiereMarkup(x,k==='top')).join('');
    const more=filtered.length>limits[k]||!pages[k]?.done||errors.has(k);
    const label=uiText(busy.has(k)?'Загрузка…':errors.has(k)?'Повторить':'Ещё');
    return cards+(!cards?`<p class="kg-sh-message">${esc(uiText(busy.has(k)||loading?'Загрузка…':errors.has(k)?'Не удалось загрузить':'Нет результатов'))}</p>`:'')+(more?`<button type="button" class="kg-sh-feed-more ${k==='top'||k==='premieres'?'kg-sh-more-poster':k==='schedule'?'kg-sh-more-schedule':'kg-sh-more-small'}" data-sh-feed-more="${k}" ${busy.has(k)?'disabled':''}><span>＋</span>${esc(label)}</button>`:'');
  }
  // Update only the affected feed; preserve the rail and existing cards.
  function updateFeed(k){
    const rail=root?.querySelector(`[data-sh-feed="${k}"]`);if(!rail)return;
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

  async function fetchPage(k,token,onEarlyHero=null){
    if(token!==generation||generationController.signal.aborted||busy.has(k)||pages[k]?.done)return;
    const signal=generationController.signal;
    busy.add(k);errors.delete(k);if(!loading)updateFeed(k);
    try{
      const filter=activeFilter?.filter,selected=platform;if(token!==generation)return;if(filter==null){pages[k]={page:0,done:true};return;}
      const page=(pages[k]?.page||0)+1,today=dateKey();
      const result=await discoverFeed(feedQuery(k,today),filter,page,signal);if(token!==generation)return;
      const rows=platformResults(result.results.map(f=>localizeFilmListItem(window.KGSeries.normalize(f))),selected);
      const detailTasks=rows.map((f,i)=>
        getDetail(f,token,loading&&page===1&&k==='popular'&&i<4?1:0)
      );

      const detailsReady=Promise.all(detailTasks);

      if(onEarlyHero&&loading&&page===1&&k==='popular'){
        earlyPopularHero(rows,detailTasks,token)
          .then(hero=>{
            if(hero&&token===generation&&loading&&window.KGSeries.active){
              onEarlyHero(hero);
            }
          })
          .catch(()=>{});
      }

      const details=await detailsReady;
      if(token!==generation)return;
      const enriched=rows.flatMap((f,i)=>details[i]?[{...details[i],_hubService:f._hubService}]:[]).filter(movieCatalog.allows);
      if(details.some(f=>f===undefined))errors.add(k);
      const incoming=k==='schedule'?scheduleFor(enriched,today,period):enriched;
      console.info('[SeriesHub v12.2]',selected,k,{page,filter,received:result.results.length,allowed:rows.length,verified:enriched.length,shown:incoming.length});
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
      if(!details.some(f=>f===undefined))pages[k]={page,done:page>=Math.min(result.total_pages||1,500)};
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

  function syncHero(hero){
    hero=calendarSeries()||hero;
    const live=root.querySelector('[data-sh-hero]');

    if(!hero){
      if(live)live.hidden=true;
      return;
    }

    if(live){
      live.hidden=false;
      updateHero(hero);
    }else{
      const holder=document.createElement('div');
      holder.innerHTML=heroMarkup(hero);
      root.querySelector('.kg-sh-categories')
        .after(...holder.children);
      queueParallax();
    }
  }

  async function moreFeed(k){
    if(loading||!Object.hasOwn(limits,k)||busy.has(k)||!apiKey)return;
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
    if((data[k]||[]).length<limits[k]&&!pages[k]?.done)await fetchPage(k,token);
    else if(token===generation)updateFeed(k);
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
      ['popular','premieres','schedule','top']
        .every(k=>Object.hasOwn(pages,k))
    );
  }

  function leaveSeries(){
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

      // Start all feeds concurrently.
      const feedTasks=Object.fromEntries(
        ['popular','premieres','schedule','top']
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
      }
    }catch{if(token!==generation)return;completedAt=0;loading=false;root.removeAttribute('aria-busy');root.querySelector('[data-sh-empty]').hidden=true;if(!data.schedule.length)root.querySelector('[data-sh-schedule]').innerHTML=`<div class="kg-sh-message"><p>${esc(uiText('Не удалось загрузить расписание.'))}</p><button type="button" data-sh-retry>${esc(uiText('Повторить'))}</button></div>`;root.querySelector('[data-sh-status]').innerHTML=`${esc(uiText('Не удалось обновить сериалы.'))} <button type="button" data-sh-retry>${esc(uiText('Повторить'))}</button>`;}
  }
  function mount(panel){
    if(root)return;root=document.createElement('section');root.id='kg-series-hub';root.className='kg-sh kg-home-full-width';root.setAttribute('aria-label',uiText('Сериалы: новинки и расписание'));panel.append(root);
    region=readPref('kgSeriesRegion')||guessRegion();mode=readPref('kgSeriesMode')||'original';const sample=seeds();data={hero:sample[0],popular:[sample[8],sample[2],sample[3],sample[1],sample[4],sample[6]],premieres:[sample[5],sample[4],sample[6],sample[7],sample[3]],schedule:[],top:[]};render();
    root.addEventListener('change',event=>{if(event.target.matches('[data-sh-region]')){region=event.target.value;savePref('kgSeriesRegion',region);platform='all';loadProviders();load(true)}});
    root.addEventListener('click',event=>{
      if(event.target.closest('[data-sh-regional]')){regionalExpanded=!regionalExpanded;updatePlatforms();return;}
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
      if(event.target.closest('[data-sh-auto]')){region=guessRegion();savePref('kgSeriesRegion',region);platform='all';loadProviders();load(true);return;}

      if(event.target.closest('[data-kg-bookmark]'))return;
      const periodButton=event.target.closest('[data-sh-period]');if(periodButton){period=period===7?30:7;load(true);return;}
      if(event.target.closest('[data-sh-sort]')){sortMode=(sortMode+1)%3;load(true);return;}
      const platformButton=event.target.closest('[data-sh-platform]');if(platformButton){selectPlatform(platformButton.dataset.shPlatform);if(networkOnly(platform)){mode='original';savePref('kgSeriesMode',mode)}else if(platform.startsWith('provider_')){mode='available';savePref('kgSeriesMode',mode)}updatePlatforms();load(true);return;}
      if(event.target.closest('[data-sh-reset]')){selectPlatform('all');load();return;}
      const categoryButton=event.target.closest('[data-sh-category]');if(categoryButton){category=categoryButton.dataset.shCategory;expanded=false;render();load();return;}
      const more=event.target.closest('[data-sh-feed-more]');if(more){moreFeed(more.dataset.shFeedMore);return;}
      if(event.target.closest('[data-sh-retry]')){load(true);return;}
      const open=event.target.closest('[data-sh-open]');if(open){const f=allShows.get(open.dataset.shOpen);if(f)openSeries(f,open.matches('button,a')?open:open.querySelector('.kg-sh-primary')||open);}
    });
    window.addEventListener("kg:editorial-calendar-changed",()=>syncHero(data.hero));
    function scheduleSeriesMidnight(){
      const now=Date.now();
      const next=(Math.floor(now/DAY)+1)*DAY;
      setTimeout(()=>{
        syncHero(data.hero);
        scheduleSeriesMidnight();
      },next-now+50);
    }
    scheduleSeriesMidnight();
    window.addEventListener('scroll',queueParallax,{passive:true});window.addEventListener('resize',queueParallax,{passive:true});
    document.addEventListener('kg:media-change',event=>{
      if(event.detail.mediaType==='tv'){
        if(!canReuseLoaded())load();
      }else{
        leaveSeries();
      }
    });
    document.addEventListener('kg-bookmark-change',()=>{if(root)root.querySelectorAll('[data-kg-bookmark]').forEach(b=>paintBookmarkButton(b,kgIsBookmarked(b.dataset.kgBookmark)));});
  }
  window.KGSeriesHub={mount,mountDiscovery,openSeries,heroMarkup,load,scheduleFor,categoryQuery,service,applyPlatform,parallaxState,platformResults,matchesProvider,discoverFeed,buildStreamingFilter};
})();

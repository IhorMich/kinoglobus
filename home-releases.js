/* Streaming, digital and theatrical releases on the film home screen. */
(() => {
  const root = document.getElementById("kg-home-releases");
  const categories = document.getElementById("kg-home-quick-categories");
  const quickGenres = [
    ["", "Все жанры"],
    ["878", "Фантастика"],
    ["18", "Драма"],
    ["53", "Триллер"],
    ["35", "Комедия"],
    ["80", "Криминал"],
    ["12", "Приключения"],
    ["9648", "Детектив"]
  ];
  const sections = [
    {id: "digital", icon: "high_quality", title: "Новинки в качестве", subtitle: "Уже в цифровом релизе", type: "4", from: -60, to: 0, limit: 6},
    {id: "cinema", icon: "theaters", title: "Сейчас в кинотеатрах", subtitle: "Недавние премьеры на большом экране", theatrical: true, type: "3|2", from: -21, to: 0, limit: 7},
    {id: "upcoming", icon: "theaters", title: "Скоро в кинотеатрах", subtitle: "Премьеры на ближайшие 30 дней", theatrical: true, type: "3|2", from: 1, to: 30, limit: 7}
  ].map(section => ({...section, films: [], expanded: false}));
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[char]
  );
  const copy = (source, params) => escape(uiText(source, params));
  const icon = name => `<span class="material-symbols-outlined text-[18px]" aria-hidden="true">${name}</span>`;
  const title = film => film.title || film.original_title || uiText("Фильм");
  const day = (today, offset) => {
    const date = new Date(today);
    date.setDate(date.getDate() + offset);
    const month = String(date.getMonth()+1).padStart(2,"0");
    return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2,"0")}`;
  };
  const releaseDate = film => {
    const date = new Date(film.release_date + "T12:00:00");
    return Number.isNaN(+date) || day(date, 0) !== film.release_date
      ? "" : date.toLocaleDateString(interfaceLanguage, {day:"numeric", month:"short"});
  };
  const ratingFormat = new Intl.NumberFormat(interfaceLanguage, {minimumFractionDigits:1, maximumFractionDigits:1});
  const rating = film => Number(film.vote_average) > 0
    ? `<span class="px-2 py-1 rounded-full bg-surface-container-lowest/90 text-primary font-label-sm text-label-sm whitespace-nowrap">★ ${ratingFormat.format(film.vote_average)}</span>`
    : "";

  let activeDetail = "";
  let context;
  let genre = "";
  categories.setAttribute("aria-label", uiText("Категории"));
  categories.innerHTML = quickGenres.map(([id, label]) =>
    `<button type="button" data-home-release-genre="${id}" aria-pressed="${id === genre}">${copy(label)}</button>`
  ).join("");
  categories.addEventListener("click", event => {
    const button = event.target.closest("[data-home-release-genre]");
    if (!button || button.dataset.homeReleaseGenre === genre) return;
    genre = button.dataset.homeReleaseGenre;
    for (const item of categories.children) {
      item.setAttribute("aria-pressed", String(item === button));
    }
    refresh();
    loadStreamingFilms();
    window.KGHomeTrends.refresh("movie");
    refreshTop();
  });
  function closeDetails(restoreFocus = false) {
    if (activeDetail) window.KGCloseFilmFromRelated(activeDetail,restoreFocus);
    activeDetail = "";
  }

  for (const section of sections) {
    const element = document.createElement("section");
    element.className = "flex flex-col gap-3.5";
    element.setAttribute("aria-labelledby", `kg-release-${section.id}-title`);
    element.innerHTML = `
      <div class="flex items-end justify-between gap-2">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5 ${section.id==="digital"?"text-primary-container":"text-secondary"}">
            ${icon(section.icon)}<h2 id="kg-release-${section.id}-title" class="font-headline-sm text-headline-sm text-on-surface font-semibold tracking-tight">${copy(section.title)}</h2>
          </div>
          <p class="font-body-sm text-body-sm text-on-surface-variant" data-release-subtitle></p>
        </div>
        ${window.KGReleaseFollow.calendarShortcut()}
      </div>
      <div>
        <div id="kg-release-${section.id}-feed"></div>
        <div id="kg-release-${section.id}-detail" class="w-full mt-2" data-home-inline-film hidden></div>
      </div>`;
    if (section.id === "upcoming") {
      document.getElementById("kg-home-editorial").prepend(element);
    } else {
      root.appendChild(element);
    }
    section.element = element;
    section.feed = element.querySelector(`#kg-release-${section.id}-feed`);
    section.detailId = `kg-release-${section.id}-detail`;
    element.addEventListener("click", event => {
      const button = event.target.closest("[data-release-action], [data-act=close-film]");
      if (!button) return;
      const action = button.dataset.releaseAction;
      if (button.dataset.act === "close-film") { closeDetails(true); return; }
      if (action === "calendar") {
        window.KGReleaseFollow.openCalendar(undefined, button);
      } else if (action === "key") {
        document.getElementById("tmdb-key-input").focus();
      } else if (action === "retry") {
        loadSection(section, context);
      } else if (action === "expand") {
        expandTheatrical(section, button);
      } else if (action === "film") {
        openDetails(section, button);
      }
    });
  }

  function openDetails(section, button) {
    const film = section.films.find(item => String(item.id) === button.dataset.id);
    if (!film) return;
    if (activeDetail !== section.detailId) closeDetails();
    activeDetail = section.detailId;
    window.KGOpenFilmFromRelated({...film, _kgGlobalRelated:true}, "related", activeDetail, {opener:button});
  }

  function posterCard(film, section) {
    const digital = section.id === "digital";
    const localizedPoster = film.localizedPoster || {path:film.poster_path, showTitle:true};
    const poster = digital
      ? filmPosterMarkup({...film, localizedPoster:{path:localizedPoster.path || film.poster_path || film.backdrop_path, showTitle:false}}, "w342")
      : filmPosterMarkup({...film, localizedPoster:{path:localizedPoster.path || film.poster_path, showTitle:false}}, "w342");
    return `<div class="kg-bookmark-card kg-home-release-card w-40 shrink-0 snap-start"><button type="button" data-release-action="film" data-id="${film.id}" class="group w-full flex flex-col gap-1.5 text-left">
      <span class="relative block w-full aspect-[2/3] overflow-hidden rounded-xl bg-surface-container-high shadow-md">
        ${digital ? poster : `<span aria-hidden="true">${poster || '<span class="material-symbols-outlined absolute inset-0 grid place-items-center text-primary-container">movie</span>'}</span>`}
        <span class="absolute inset-x-1.5 top-1.5 flex flex-wrap justify-between gap-0.5">
          ${digital ? `<span class="px-1.5 py-1 rounded bg-surface-container-lowest/90 text-secondary font-label-sm text-label-sm kg-digital-release-badge">${copy("Цифровой релиз")}</span>` : ""}
          ${rating(film)}
        </span>
      </span>
      <span class="font-label-md text-label-md text-on-surface group-hover:text-primary leading-snug line-clamp-2">${escape(title(film))}</span>
      <span class="font-micro-caption text-micro-caption text-text-muted">${escape(releaseDate(film))}</span>
    </button>${window.KGReleaseFollow.compactButton(film)}</div>`;
  }

  const railClass = "flex gap-3.5 overflow-x-auto snap-x -mx-margin-mobile px-margin-mobile py-1";

  function theatricalMore(section) {
    if (section.visible >= section.films.length && section.page >= section.totalPages) return "";
    return `<button type="button" data-release-action="expand"
      class="grid w-40 shrink-0 snap-start self-start aspect-[2/3] place-items-center rounded-xl bg-surface-container-lowest border border-surface-border-subtle text-primary font-label-md text-label-md hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      ${copy("Ещё")}
    </button>`;
  }

  async function expandTheatrical(section, button) {
    const current = context;
    const start = section.visible;
    const rail = button.parentElement;
    if (start >= section.films.length) {
      button.disabled = true;
      button.textContent = uiText("Загружаем фильмы…");
      try {
        const page = section.page + 1;
        const result = await requestTmdb("discover/movie", {...section.params, page});
        if (context !== current || !button.isConnected) return;
        const known = new Set(section.films.map(film => film.id));
        for (const film of releaseFilms(result)) {
          if (known.has(film.id)) continue;
          section.films.push(film);
          known.add(film.id);
        }
        section.page = page;
        section.totalPages = Math.min(result.total_pages || page, 500);
      } catch {
        if (button.isConnected) {
          button.disabled = false;
          button.textContent = uiText("Повторить загрузку");
        }
        return;
      }
    }
    section.visible = section.films.length;
    const previous = button.previousElementSibling;
    button.insertAdjacentHTML("beforebegin", section.films.slice(start).map(film => posterCard(film, section)).join(""));
    const firstAdded = previous?.nextElementSibling;
    button.insertAdjacentHTML("afterend", theatricalMore(section));
    const nextButton = button.nextElementSibling;
    button.remove();
    const next = firstAdded && firstAdded !== button ? firstAdded : nextButton;
    const target = next?.matches("button") ? next : next?.querySelector("button");
    if (target) {
      target.focus({preventScroll: true});
      const offset = next.getBoundingClientRect().left - rail.getBoundingClientRect().left;
      rail.scrollBy({left: offset - parseFloat(getComputedStyle(rail).paddingLeft), behavior: "auto"});
    }
  }

  function message(section, text, action, label) {
    section.feed.innerHTML = `<div class="rounded-xl bg-surface-panel p-3">
      <p role="status" class="font-body-sm text-body-sm text-text-muted">${copy(text)}</p>
      ${action ? `<button type="button" data-release-action="${action}" class="mt-2 rounded-lg bg-surface-container-high px-3 py-2 font-label-sm text-label-sm text-primary">${copy(label)}</button>` : ""}
    </div>`;
  }

  function render(section) {
    const {films, feed} = section;
    if (!films.length) {
      message(section, "За этот период в выбранном регионе релизов нет.");
      return;
    }
    feed.innerHTML = `<div class="${railClass}">${films.slice(0, section.visible).map(film => posterCard(film, section)).join("")}${theatricalMore(section)}</div>`;
  }

  const releaseFilms = result => (result.results || [])
    .filter(film => Number.isSafeInteger(film.id))
    .map(localizeFilmListItem);

  const streamingRoot = document.getElementById("kg-home-streaming");
  const watch = window.KGLegalWatch;
  let provider = "";
  let providerContext;
  let streamRequest = 0;
  let providerRows = [];
  const streamCache = new Map();
  let streamCredential;
  /* HOME-AUDIT.08: default all-services selection. */
  let providersExpanded = false;
  streamingRoot.innerHTML = `
    <div class="kg-sh-heading"><h3 id="kg-home-streaming-title">${copy("Сервисы")}</h3></div>
    <div class="kg-sh-platform-scroll" role="group" aria-labelledby="kg-home-streaming-title" data-film-streaming-providers hidden></div>
    <div data-film-streaming-feed aria-busy="false"></div>
    <div id="kg-film-streaming-detail" class="w-full" data-home-inline-film hidden></div>`;
  const streaming = {
    id:"streaming", films:[], detailId:"kg-film-streaming-detail",
    feed:streamingRoot.querySelector("[data-film-streaming-feed]")
  };
  const providerRail = streamingRoot.querySelector("[data-film-streaming-providers]");

  function showProviders(rows) {
    const tile = (id, name, logo) => `<button type="button" data-film-provider="${id}" aria-pressed="${provider === id}" title="${escape(name)}">${logo}<span class="kg-sh-platform-label">${escape(name)}</span></button>`;
    const tiles = rows.slice(0, 16).map(row => {
      const {provider_id:id, provider_name:name, logo_path:logo} = row;
      const url = /^\/[\w.-]+$/.test(logo || "") ? `https://image.tmdb.org/t/p/w185${logo}` : "";
      return tile(String(id), name, watch.logoMarkup(name, url));
    });
    tiles.unshift(tile("",uiText("Все"),`<span class="kg-provider-logo kg-service-all-icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg></span>`));
    providerRail.innerHTML = watch.serviceRowsMarkup(tiles, providersExpanded, "kg-film-services-extra");
    providerRail.hidden = !rows.length;
  }

  function resetStreamingFilms() {
    streamRequest++;
    if (activeDetail === streaming.detailId) closeDetails();
    streaming.films = [];
    streaming.feed.replaceChildren();
    streaming.feed.setAttribute("aria-busy", "false");
  }

  async function loadStreamingFilms() {
    if (!providerContext?.key || !providerRows.length) return;
    if(streamCredential!==apiKey){streamCredential=apiKey;streamCache.clear();}
    const selected=provider;
    const ids=selected||[...new Set(providerRows.map(row=>row.provider_id))].sort((a,b)=>a-b).join('|');
    const key=JSON.stringify([providerContext.region,filmLocale,genre,selected,ids]);
    resetStreamingFilms();
    const request = streamRequest;
    streaming.feed.setAttribute("aria-busy", "true");
    message(streaming, "Загружаем фильмы…");
    try {
      const cached=streamCache.get(key);
      const result = cached&&Date.now()-cached.at<30*60*1000?cached.result:await requestTmdb("discover/movie", {
        language:filmLocale, include_adult:"false", sort_by:selected?"popularity.desc":"vote_average.desc",
        ...(!selected?{"vote_count.gte":100}:{}),watch_region:providerContext.region, with_watch_providers:ids,
        with_watch_monetization_types:"flatrate|free|ads", ...(genre ? {with_genres:genre} : {})
      });
      if (request !== streamRequest) return;
      if(!Array.isArray(result?.results))throw Error('Invalid service results');
      if(cached?.result!==result){streamCache.set(key,{result,at:Date.now()});while(streamCache.size>24)streamCache.delete(streamCache.keys().next().value);}
      const seen=new Set();streaming.films = releaseFilms(result).filter(f=>movieCatalog.allows(f)&&(selected||Number(f.vote_count)>=100&&Number(f.vote_average)>0)&&!seen.has(f.id)&&seen.add(f.id)).slice(0, 12);
      if (streaming.films.length) {
        streaming.feed.innerHTML = `<div class="${railClass}">${streaming.films.map(film => posterCard(film, streaming)).join("")}</div>`;
      } else {
        message(streaming, "Фильмы не найдены");
      }
    } catch {
      if (request === streamRequest) message(streaming, "Не удалось загрузить", "stream-retry", "Повторить");
    } finally {
      if (request === streamRequest) streaming.feed.setAttribute("aria-busy", "false");
    }
  }

  async function refreshProviders() {
    const region = watch.getEffectiveRegion() || "US";
    if (providerContext?.region === region && providerContext.key === apiKey && providerContext.locale === filmLocale) return;
    const current = providerContext = {region, key:apiKey, locale:filmLocale};
    provider = "";
    providersExpanded = false;
    resetStreamingFilms();
    showProviders(providerRows = []);
    if (!current.key) {
      message(streaming, "Добавьте ключ TMDB, чтобы загрузить релизы.", "key", "Добавить ключ TMDB");
      return;
    }
    message(streaming, "Загружаем…");
    try {
      const {results = []} = await requestTmdb("watch/providers/movie", {language:filmLocale, watch_region:region});
      if (providerContext !== current) return;
      const rows = [...new Map(results.filter(row =>
        Number.isSafeInteger(row?.provider_id) && row.provider_id > 0 && typeof row.provider_name === "string" && row.provider_name.trim() && Number(row?.provider_id) !== 2 && !/^Apple TV Store(?:\s|$)/i.test(String(row?.provider_name||"").trim())
      ).map(row => [row.provider_id,row])).values()].sort((a,b) =>
        (a.display_priority ?? Infinity) - (b.display_priority ?? Infinity) ||
        a.provider_name.localeCompare(b.provider_name, interfaceLanguage)
      );
      showProviders(providerRows = rows);
      if (rows.length) loadStreamingFilms();
      else message(streaming, "Нет данных");
    } catch {
      if (providerContext !== current) return;
      providerContext = undefined;
      message(streaming, "Не удалось загрузить", "providers-retry", "Повторить");
    }
  }

  document.addEventListener("kg:watch-region-change", refreshProviders);
  streamingRoot.addEventListener("click", event => {
    if (event.target.closest("[data-watch-more]")) {
      providersExpanded = !providersExpanded;
      showProviders(providerRows);
      providerRail.querySelector("[data-watch-more]").focus({preventScroll:true});
      return;
    }
    const tile = event.target.closest("[data-film-provider]");
    if (tile) {
      provider = tile.dataset.filmProvider;
      for (const button of streamingRoot.querySelectorAll("[data-film-provider]")) {
        button.setAttribute("aria-pressed", String(button === tile));
      }
      loadStreamingFilms();
      return;
    }
    const button = event.target.closest("[data-release-action], [data-act=close-film]");
    if (!button) return;
    if (button.dataset.act === "close-film") closeDetails(true);
    else if (button.dataset.releaseAction === "film") openDetails(streaming, button);
    else if (button.dataset.releaseAction === "stream-retry") loadStreamingFilms();
    else if (button.dataset.releaseAction === "providers-retry") refreshProviders();
    else if (button.dataset.releaseAction === "key") document.getElementById("tmdb-key-input").focus();
  });

  async function loadSection(section, current) {
    if (!current.key) {
      message(section, "Добавьте ключ TMDB, чтобы загрузить релизы.", "key", "Добавить ключ TMDB");
      return;
    }
    message(section, "Загружаем фильмы…");
    try {
      const params = {
        language: filmLocale, include_adult: "false",
        with_release_type: section.type, "release_date.gte": day(current.today, section.from),
        "release_date.lte": day(current.today, section.to), sort_by: "popularity.desc"
      };
      if (current.region) params.region = current.region;
      if (current.genre) params.with_genres = current.genre;
      const result = await requestTmdb("discover/movie", params);
      if (context !== current) return;
      section.films = releaseFilms(result);
      section.params = params;
      section.page = 1;
      section.totalPages = Math.min(result.total_pages || 1, 500);
      section.visible = section.limit;
      render(section);
      const featured = section.films.slice(0, section.theatrical ? 1 : 3);
      await Promise.allSettled(featured.map(async film => {
        const details = await filmDetails(film.id);
        if (context !== current) return;
        Object.assign(film, {title:details.title || film.title, localizedPoster:details.localizedPoster});
        {
          const card = section.feed.querySelector(`[data-release-action="film"][data-id="${film.id}"]`)?.parentElement;
          if (card && !card.contains(document.activeElement)) card.outerHTML = posterCard(film, section);
        }
      }));

    } catch {
      if (context === current) message(section, "Не удалось загрузить релизы.", "retry", "Повторить загрузку");
    }
  }

  function refresh() {
    const region = window.KGLegalWatch.getEffectiveRegion();
    const today = new Date();
    const dateKey = day(today, 0);
    if (context?.key === apiKey && context.region === region && context.dateKey === dateKey && context.genre === genre) return;
    closeDetails();
    context = {key:apiKey, region, regionName:region ? interfaceRegionNames.of(region) : "", today, dateKey, genre};
    for (const section of sections) {
      section.expanded = false;
      section.films = [];
      section.element.querySelector("[data-release-subtitle]").textContent = context.regionName
        ? uiText("{subtitle} · {region}", {subtitle:uiText(section.subtitle), region:context.regionName})
        : uiText(section.subtitle);
      loadSection(section, context);
    }
  }

  for (const [id, event] of [["tmdb-key-save","click"], ["settings","close"]]) {
    document.getElementById(id).addEventListener(event, refresh);
    document.getElementById(id).addEventListener(event, refreshProviders);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  window.KGHomeTrends.mount("movie",streamingRoot,()=>genre,(film,button,state)=>{
    openDetails({films:state.items,detailId:"kg-film-trends-detail"},button);
  },restore=>{if(activeDetail==="kg-film-trends-detail")closeDetails(restore);});

  // HOME BLOCK 6: independent movie rating rail; no changes to globe rankings.
  const topElement=document.createElement('section');
  topElement.id='kg-home-top-movie';
  topElement.className='kg-sh kg-home-trends kg-home-ranked';
  topElement.setAttribute('aria-labelledby','kg-home-top-movie-title');
  topElement.innerHTML=`<div class="kg-sh-heading"><h3 id="kg-home-top-movie-title"></h3><div class="kg-trend-actions"><button type="button" data-top-arrow="-1"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button><button type="button" data-top-arrow="1"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button></div></div><div class="kg-trend-rail" data-top-feed></div><div id="kg-film-top-detail" data-home-inline-film hidden></div>`;
  document.getElementById('kg-home-trends-movie').after(topElement);
  const topState={id:'top',films:[],detailId:'kg-film-top-detail',feed:topElement.querySelector('[data-top-feed]')};
  const topLabels={ru:'Топ фильмов',uk:'Топ фільмів',en:'Top movies',pl:'Najlepsze filmy',de:'Top-Filme',fr:'Meilleurs films',es:'Mejores películas',it:'Migliori film'};
  const topCache=new Map();let topToken=0,topPending='',topView='';
  function topArrows(){
    const rail=topState.feed;
    topElement.querySelector('[data-top-arrow="-1"]').disabled=rail.scrollLeft<2;
    topElement.querySelector('[data-top-arrow="1"]').disabled=rail.scrollLeft>=rail.scrollWidth-rail.clientWidth-2;
  }
  function topStatus(text,retry=false){
    topState.films=[];
    topState.feed.innerHTML=`<p class="kg-sh-message" role="status">${copy(text)}${retry?` <button type="button" data-top-retry>${copy('Повторить')}</button>`:''}</p>`;
    topArrows();
  }
  function drawTop(rows){
    const unique=new Map();
    for(const f of rows){
      if(!Number.isSafeInteger(f?.id)||f.id<=0||f.adult!==false||Number(f.vote_count)<200||!Number.isFinite(Number(f.vote_count))||!movieCatalog.allows(f))continue;
      if(genre&&!(f.genre_ids||[]).map(String).includes(genre))continue;
      if(!unique.has(f.id))unique.set(f.id,f);
    }
    topState.films=[...unique.values()].sort((a,b)=>Number(b.vote_average)-Number(a.vote_average)||Number(b.vote_count)-Number(a.vote_count)||a.id-b.id).slice(0,8).map(localizeFilmListItem);
    if(!topState.films.length){topStatus('Нет результатов');return;}
    topState.feed.innerHTML=topState.films.map((f,i)=>`<button type="button" class="kg-trend-card" data-top-id="${f.id}" data-id="${f.id}"><span class="kg-trend-poster">${filmPosterMarkup({...f,localizedPoster:{path:f.localizedPoster?.path||f.poster_path,showTitle:false}},'w342')||''}<span class="kg-trend-rating">★ ${escape(interfaceRatingFormat.format(Number(f.vote_average)||0))}</span></span><strong>${escape(title(f))}</strong><small>${escape(String(f.release_date||'').slice(0,4))}</small></button>`).join('');
    topState.feed.scrollLeft=0;topArrows();
  }
  function refreshTop(force=false){
    topElement.querySelector('h3').textContent=topLabels[String(interfaceLanguage).split('-')[0]]||topLabels.en;
    topElement.querySelector('[data-top-arrow="-1"]').setAttribute('aria-label',uiText('Назад'));
    topElement.querySelector('[data-top-arrow="1"]').setAttribute('aria-label',uiText('Далее'));
    if(window.KGSeries?.active)return;
    const key=JSON.stringify([String(apiKey||''),filmLocale,genre]);
    const view=JSON.stringify([key,interfaceLanguage,filmLanguage]);
    if(!apiKey){topToken++;topPending='';topView='';topStatus('Нет данных');topState.feed.removeAttribute('aria-busy');return;}
    const cached=topCache.get(key);
    if(!force&&cached&&Date.now()-cached.at<30*60*1000){
      if(topView!==view||topPending){topToken++;topPending='';if(activeDetail===topState.detailId)closeDetails();drawTop(cached.rows);topView=view;topState.feed.removeAttribute('aria-busy');}return;
    }
    if(!force&&topPending===key)return;
    if(activeDetail===topState.detailId)closeDetails();
    const token=++topToken;topPending=key;topView='';topStatus('Загружаем…');topState.feed.setAttribute('aria-busy','true');
    requestTmdb('discover/movie',{language:filmLocale,include_adult:'false',sort_by:'vote_average.desc','vote_count.gte':200,...(genre?{with_genres:genre}:{})}).then(result=>{
      if(token!==topToken)return;
      if(!Array.isArray(result?.results))throw new Error('Invalid rating results');
      topCache.set(key,{rows:result.results,at:Date.now()});while(topCache.size>8)topCache.delete(topCache.keys().next().value);
      if(!window.KGSeries?.active){drawTop(result.results);topView=view;}
    }).catch(()=>{if(token===topToken)topStatus('Не удалось загрузить',true);}).finally(()=>{if(token===topToken){topPending='';topState.feed.removeAttribute('aria-busy');}});
  }
  topElement.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-top-arrow')){topState.feed.scrollBy({left:Number(b.dataset.topArrow)*topState.feed.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
    if(b.hasAttribute('data-top-retry')){refreshTop(true);return;}
    if(b.dataset.act==='close-film'){if(activeDetail===topState.detailId)closeDetails(true);return;}
    if(b.dataset.topId){const f=topState.films.find(x=>String(x.id)===b.dataset.topId);if(f)openDetails(topState,b);}
  });
  topState.feed.addEventListener('scroll',topArrows,{passive:true});
  if(window.ResizeObserver)new ResizeObserver(topArrows).observe(topState.feed);
  for(const [id,event] of [['tmdb-key-save','click'],['settings','close']])document.getElementById(id)?.addEventListener(event,()=>refreshTop());
  document.addEventListener('kg:media-change',()=>refreshTop());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshTop();});
  refreshTop();

  // HOME BLOCK 7: lazy, bounded, daily TMDB movie collections.
  const franchiseRoot=document.createElement('section');
  franchiseRoot.id='kg-home-franchises';
  franchiseRoot.className='kg-sh kg-home-trends';
  franchiseRoot.setAttribute('aria-labelledby','kg-home-franchises-title');
  const franchiseArrow=d=>`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d<0?'M15 18l-6-6 6-6':'M9 18l6-6-6-6'}"/></svg>`;
  franchiseRoot.innerHTML=`<div class="kg-sh-heading"><h3 id="kg-home-franchises-title"></h3><div class="kg-trend-actions"><button type="button" data-trend-arrow="-1">${franchiseArrow(-1)}</button><button type="button" data-trend-arrow="1">${franchiseArrow(1)}</button></div></div><div class="kg-trend-rail" data-franchise-feed></div><div data-franchise-expanded hidden></div><div id="kg-film-franchise-detail" data-home-inline-film hidden></div>`;
  topElement.after(franchiseRoot);
  const franchiseRail=franchiseRoot.querySelector('[data-franchise-feed]');
  const franchisePanel=franchiseRoot.querySelector('[data-franchise-expanded]');
  const franchiseState={id:'franchise',films:[],detailId:'kg-film-franchise-detail'};
  const franchiseLabels={
    ru:['Франшизы и киновселенные','Фильмы','Закрыть','По дате выхода'],
    uk:['Франшизи та кіновсесвіти','Фільми','Закрити','За датою виходу'],
    en:['Franchises & cinematic universes','Movies','Close','By release date'],
    pl:['Franczyzy i uniwersa filmowe','Filmy','Zamknij','Według daty premiery'],
    de:['Filmreihen & Filmuniversen','Filme','Schließen','Nach Erscheinungsdatum'],
    fr:['Franchises et univers cinématographiques','Films','Fermer','Par date de sortie'],
    es:['Franquicias y universos cinematográficos','Películas','Cerrar','Por fecha de estreno'],
    it:['Saghe e universi cinematografici','Film','Chiudi','Per data di uscita']
  };
  const franchiseText=()=>franchiseLabels[String(interfaceLanguage).split('-')[0]]||franchiseLabels.en;
  const franchiseStorage='kgHomeFranchises.v2';
  const franchiseId=x=>Number.isSafeInteger(x)&&x>0;
  const franchiseSafe=f=>franchiseId(f?.id)&&movieCatalog.allows(f)&&(!f.media_type||f.media_type==='movie');
  const franchiseImage=p=>/^\/[\w.-]+$/.test(p||'')?p:'';
  const franchiseDate=f=>/^\d{4}-\d{2}-\d{2}$/.test(f.release_date||'')?f.release_date:'9999-12-31';
  const franchiseUnique=rows=>[...new Map(rows.map(f=>[f.id,f])).values()];
  function normalizeFranchise(raw){
    if(!franchiseId(raw?.id)||typeof raw.name!=='string'||!raw.name.trim()||!Array.isArray(raw.parts)||!movieCatalog.allows({id:0,adult:false,title:raw.name,original_title:raw.original_name}))return null;
    const parts=franchiseUnique(raw.parts.filter(franchiseSafe)).sort((a,b)=>franchiseDate(a).localeCompare(franchiseDate(b))||a.id-b.id);
    if(parts.length<2)return null;
    // Avoid collection art if the API returned any excluded part.
    const poster=raw.parts.every(franchiseSafe)?franchiseImage(raw.poster_path):'';
    return {id:raw.id,name:raw.name,original_name:raw.original_name,poster_path:poster||franchiseImage(parts.find(f=>franchiseImage(f.poster_path))?.poster_path),parts};
  }
  let franchiseRows=[],franchiseView='',franchisePending='',franchiseToken=0,franchiseNear=false,franchiseController=null,franchiseOpener=null;
  let franchiseMemory={},franchiseCredential;

  try{const x=JSON.parse(localStorage.getItem(franchiseStorage)||'{}');if(x&&typeof x==='object'&&!Array.isArray(x))franchiseMemory=x;}catch{}
  function franchiseCache(locale){
    const value=franchiseMemory[locale];
    if(!value||value.day!==day(new Date(),0)||!Array.isArray(value.rows))return null;
    return franchiseUnique(value.rows.map(normalizeFranchise).filter(Boolean)).slice(0,8);
  }
  function saveFranchiseCache(locale,rows){
    franchiseMemory[locale]={day:day(new Date(),0),rows};
    franchiseMemory=Object.fromEntries(Object.entries(franchiseMemory).filter(([,v])=>v?.day===day(new Date(),0)).slice(-8));
    try{localStorage.setItem(franchiseStorage,JSON.stringify(franchiseMemory));}catch{}
  }
  function franchiseArrows(){
    franchiseRoot.querySelector('[data-trend-arrow="-1"]').disabled=franchiseRail.scrollLeft<2;
    franchiseRoot.querySelector('[data-trend-arrow="1"]').disabled=franchiseRail.scrollLeft>=franchiseRail.scrollWidth-franchiseRail.clientWidth-2;
  }
  function franchiseClose(restore=false){
    if(activeDetail===franchiseState.detailId)closeDetails();
    franchiseOpener?.setAttribute('aria-expanded','false');
    franchiseState.films=[];franchisePanel.hidden=true;franchisePanel.replaceChildren();
    if(restore&&franchiseOpener?.isConnected)franchiseOpener.focus({preventScroll:true});
    franchiseOpener=null;
  }
  function franchisePoster(path){return path?`<img src="https://image.tmdb.org/t/p/w342${escape(path)}" loading="lazy" decoding="async" alt="">`:'';}
  function franchiseStatus(text,retry=false){
    franchiseRail.innerHTML=`<p class="kg-sh-message" role="status">${copy(text)}${retry?` <button type="button" data-franchise-retry>${copy('Повторить')}</button>`:''}</p>`;
    franchiseArrows();
  }
  function franchiseSkeleton(){
    franchiseRail.innerHTML=Array.from({length:6},()=>'<div class="kg-trend-card" aria-hidden="true"><span class="kg-trend-poster"></span><strong>&nbsp;</strong><small>&nbsp;</small></div>').join('');
    franchiseArrows();
  }
  function drawFranchises(rows){
    franchiseRows=rows.map(normalizeFranchise).filter(Boolean);
    if(!franchiseRows.length){franchiseStatus('Нет результатов');return;}
    franchiseRail.innerHTML=franchiseRows.map(c=>`<button type="button" class="kg-trend-card" data-franchise-id="${c.id}" aria-expanded="false" title="${escape(c.name)}"><span class="kg-trend-poster">${franchisePoster(c.poster_path)}</span><strong>${escape(c.name)}</strong><small>${escape(franchiseText()[1])}: ${c.parts.length}</small></button>`).join('');
    franchiseRail.scrollLeft=0;franchiseArrows();
  }
  async function franchisePool(items,fn,signal){
    const out=new Array(items.length);let next=0;
    await Promise.all(Array.from({length:Math.min(3,items.length)},async()=>{
      while(next<items.length&&!signal.aborted){const i=next++;try{out[i]={value:await fn(items[i])};}catch(error){out[i]={error};}}
    }));return out;
  }
  const franchiseSeeds=Object.freeze([
    [1241,671], // Harry Potter
    [119,120], // The Lord of the Rings
    [10,11], // Star Wars
    [295,22], // Pirates of the Caribbean
    [263,272], // The Dark Knight
    [2344,603], // The Matrix
    [87359,954], // Mission: Impossible
    [264,105], // Back to the Future
    [328,329], // Jurassic Park
    [84,85], // Indiana Jones
    [9485,9799], // Fast & Furious
    [10194,862], // Toy Story
    [2150,808], // Shrek
    [645,646], // James Bond
    [131635,70160], // The Hunger Games
    [9888,771], // Home Alone
    [8650,1858], // Transformers
    [8091,348], // Alien
    [1575,1366], // Rocky
    [86066,20352], // Despicable Me
    [726871,438631], // Dune
    [453993,293660], // Deadpool
    [137697,12], // Finding Nemo
    [121938,49051] // The Hobbit
  ]);
  function franchiseDailyOrder(){
    const now=new Date();
    const ordinal=Math.floor(Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000);
    const offset=((ordinal*5)%franchiseSeeds.length+franchiseSeeds.length)%franchiseSeeds.length;
    return [...franchiseSeeds.slice(offset),...franchiseSeeds.slice(0,offset)];
  }
  async function fetchFranchises(locale,signal){
    const order=franchiseDailyOrder();
    const rows=[];let partial=false;
    // Eight cards and four reserves, at most twelve collection requests.
    for(let i=0;i<12&&rows.length<8&&!signal.aborted;){
      const batch=order.slice(i,i+Math.min(3,8-rows.length,12-i));i+=batch.length;
      const results=await franchisePool(batch,async ([id,anchor])=>{
        const raw=await requestTmdb('collection/'+id,{language:locale},{signal});
        if(raw?.id!==id||!Array.isArray(raw.parts))throw Error('Invalid collection');
        const collection=normalizeFranchise(raw);
        if(!collection||!collection.parts.some(f=>f.id===anchor))return null;
        return collection;
      },signal);
      for(const result of results){if(result?.error)partial=true;else if(result?.value)rows.push(result.value);}
    }
    if(signal.aborted)throw Error('Aborted');
    if(partial&&!rows.length)throw Error('Collections unavailable');
    return {rows,partial:partial&&rows.length<8};
  }
  function refreshFranchises(force=false){
    franchiseRoot.querySelector('h3').textContent=franchiseText()[0];
    franchiseRoot.querySelector('[data-trend-arrow="-1"]').setAttribute('aria-label',uiText('Назад'));
    franchiseRoot.querySelector('[data-trend-arrow="1"]').setAttribute('aria-label',uiText('Далее'));
    if(franchiseCredential!==apiKey){franchiseController?.abort();franchiseToken++;franchisePending='';franchiseView='';franchiseCredential=apiKey;}
    if(window.KGSeries?.active||!apiKey){franchiseController?.abort();franchiseToken++;franchisePending='';franchiseRoot.hidden=!apiKey;franchiseRail.removeAttribute('aria-busy');return;}
    franchiseRoot.hidden=false;
    if(!franchiseNear)return;
    const locale=filmLocale,key=JSON.stringify([locale,interfaceLanguage,day(new Date(),0)]);
    const cached=franchiseCache(locale);
    if(!force&&cached){if(franchiseView!==key){franchiseController?.abort();franchiseToken++;franchisePending='';franchiseRail.removeAttribute('aria-busy');franchiseClose();drawFranchises(cached);franchiseView=key;}return;}
    if(!force&&(franchisePending===key||franchiseView===key))return;
    franchiseController?.abort();const controller=franchiseController=new AbortController();const token=++franchiseToken;
    franchisePending=key;franchiseView='';franchiseClose();franchiseSkeleton();franchiseRail.setAttribute('aria-busy','true');
    fetchFranchises(locale,controller.signal).then(({rows,partial})=>{
      if(token!==franchiseToken)return;
      if(!partial&&rows.length===8)saveFranchiseCache(locale,rows);
      drawFranchises(rows);franchiseView=key;
      if(partial||rows.length<8)franchiseRail.insertAdjacentHTML('beforeend',`<button type="button" class="kg-trend-card" data-franchise-retry>${copy('Повторить')}</button>`);
      franchiseArrows();
    }).catch(()=>{if(token===franchiseToken){franchiseStatus('Не удалось загрузить',true);franchiseView=key;}}).finally(()=>{if(token===franchiseToken){franchisePending='';franchiseRail.removeAttribute('aria-busy');}});
  }
  function openFranchise(c,b){
    if(franchiseOpener===b&&!franchisePanel.hidden){b.setAttribute('aria-expanded','false');franchiseClose(true);return;}
    franchiseOpener?.setAttribute('aria-expanded','false');franchiseClose();franchiseOpener=b;b.setAttribute('aria-expanded','true');
    franchiseState.films=c.parts.filter(franchiseSafe).map(f=>localizeFilmListItem({...f}));
    franchisePanel.innerHTML=`<div class="kg-sh-heading"><div class="min-w-0"><h3>${escape(c.name)}</h3><small>${escape(franchiseText()[3])}</small></div><button type="button" data-franchise-close>${escape(franchiseText()[2])}</button></div><div class="kg-trend-rail" data-franchise-parts>${franchiseState.films.map(f=>`<button type="button" class="kg-trend-card" data-franchise-part="${f.id}" data-id="${f.id}"><span class="kg-trend-poster">${franchisePoster(franchiseImage(f.localizedPoster?.path||f.poster_path))}${Number(f.vote_average)>0?`<span class="kg-trend-rating">★ ${escape(interfaceRatingFormat.format(Number(f.vote_average)))}</span>`:''}</span><strong>${escape(title(f))}</strong><small>${escape(String(f.release_date||'').slice(0,4))}</small></button>`).join('')}</div>`;
    franchisePanel.hidden=false;
    franchisePanel.querySelector('[data-franchise-close]').focus({preventScroll:true});
    franchisePanel.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  franchiseRoot.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-trend-arrow')){franchiseRail.scrollBy({left:Number(b.dataset.trendArrow)*franchiseRail.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
    if(b.hasAttribute('data-franchise-retry')){refreshFranchises(true);return;}
    if(b.hasAttribute('data-franchise-close')){franchiseOpener?.setAttribute('aria-expanded','false');franchiseClose(true);return;}
    if(b.dataset.act==='close-film'){if(activeDetail===franchiseState.detailId)closeDetails(true);return;}
    if(b.dataset.franchiseId){const c=franchiseRows.find(x=>String(x.id)===b.dataset.franchiseId);if(c)openFranchise(c,b);return;}
    if(b.dataset.franchisePart)openDetails(franchiseState,b);
  });
  franchiseRail.addEventListener('scroll',franchiseArrows,{passive:true});
  if(window.ResizeObserver)new ResizeObserver(franchiseArrows).observe(franchiseRail);
  franchiseSkeleton();refreshFranchises();
  if(window.IntersectionObserver)new IntersectionObserver(entries=>{franchiseNear=entries.some(e=>e.isIntersecting);if(franchiseNear)refreshFranchises();},{rootMargin:'160px 0px'}).observe(franchiseRoot);
  else{franchiseNear=true;refreshFranchises();}
  for(const [id,event] of [['tmdb-key-save','click'],['settings','close']])document.getElementById(id)?.addEventListener(event,()=>refreshFranchises());
  document.addEventListener('kg:media-change',()=>refreshFranchises());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshFranchises();});


  // HOME BLOCK 8: worldwide lifetime revenue reported by TMDB, not weekly ticket sales.
  const boxOfficeRoot=document.createElement('section');
  boxOfficeRoot.id='kg-home-boxoffice';
  boxOfficeRoot.className='kg-sh kg-home-trends';
  boxOfficeRoot.setAttribute('aria-labelledby','kg-home-boxoffice-title');
  boxOfficeRoot.innerHTML=`<div class="kg-sh-heading"><h3 id="kg-home-boxoffice-title"></h3><div class="kg-trend-actions"><button type="button" data-boxoffice-arrow="-1">${franchiseArrow(-1)}</button><button type="button" data-boxoffice-arrow="1">${franchiseArrow(1)}</button></div></div><div class="kg-trend-rail" data-boxoffice-feed></div><div id="kg-film-boxoffice-detail" data-home-inline-film hidden></div>`;
  franchiseRoot.after(boxOfficeRoot);
  const boxOfficeRail=boxOfficeRoot.querySelector('[data-boxoffice-feed]');
  const boxOfficeState={id:'boxoffice',films:[],detailId:'kg-film-boxoffice-detail'};
  const boxOfficeLabels={ru:'Самые кассовые фильмы',uk:'Найкасовіші фільми',en:'Highest-grossing movies',pl:'Najbardziej dochodowe filmy (wpływy)',de:'Umsatzstärkste Filme',fr:'Plus grands succès au box-office',es:'Películas más taquilleras',it:'Film con i maggiori incassi'};
  const boxOfficeStorage='kgHomeBoxOffice.v1';
  let boxOfficeCache={},boxOfficeNear=false,boxOfficeToken=0,boxOfficePending='',boxOfficeView='',boxOfficeController,boxOfficeCredential;
  try{const x=JSON.parse(localStorage.getItem(boxOfficeStorage)||'{}');if(x&&typeof x==='object'&&!Array.isArray(x))boxOfficeCache=x;}catch{}
  function boxOfficeSafe(f){
    return franchiseSafe(f)&&Number.isSafeInteger(f.revenue)&&f.revenue>0&&/^\d{4}-\d{2}-\d{2}$/.test(f.release_date||'')&&f.release_date<=day(new Date(),0);
  }
  function boxOfficeRows(rows){return franchiseUnique(rows.filter(boxOfficeSafe)).sort((a,b)=>b.revenue-a.revenue||a.id-b.id).slice(0,8);}
  function boxOfficeArrows(){
    boxOfficeRoot.querySelector('[data-boxoffice-arrow="-1"]').disabled=boxOfficeRail.scrollLeft<2;
    boxOfficeRoot.querySelector('[data-boxoffice-arrow="1"]').disabled=boxOfficeRail.scrollLeft>=boxOfficeRail.scrollWidth-boxOfficeRail.clientWidth-2;
  }
  function boxOfficeStatus(text,retry=false){
    boxOfficeState.films=[];
    boxOfficeRail.innerHTML=`<p class="kg-sh-message" role="status">${copy(text)}${retry?` <button type="button" data-boxoffice-retry>${copy('Повторить')}</button>`:''}</p>`;
    boxOfficeArrows();
  }
  function boxOfficeSkeleton(){
    boxOfficeRail.innerHTML=Array.from({length:6},()=>'<div class="kg-trend-card" aria-hidden="true"><span class="kg-trend-poster"></span><strong>&nbsp;</strong><small>&nbsp;</small></div>').join('');boxOfficeArrows();
  }
  function drawBoxOffice(rows){
    boxOfficeState.films=boxOfficeRows(rows).map(f=>({...localizeFilmListItem(f),revenue:f.revenue}));
    if(!boxOfficeState.films.length){boxOfficeStatus('Нет результатов',true);return;}
    const fmt=new Intl.NumberFormat(interfaceLanguage,{style:'currency',currency:'USD',currencyDisplay:'narrowSymbol',notation:'compact',maximumFractionDigits:2});
    const full=new Intl.NumberFormat(interfaceLanguage,{style:'currency',currency:'USD',maximumFractionDigits:0});
    boxOfficeRail.innerHTML=boxOfficeState.films.map(f=>`<button type="button" class="kg-trend-card" data-boxoffice-id="${f.id}" data-id="${f.id}"><span class="kg-trend-poster">${filmPosterMarkup({...f,localizedPoster:{path:f.localizedPoster?.path||f.poster_path,showTitle:false}},'w342')||''}<span class="kg-trend-rating">★ ${escape(interfaceRatingFormat.format(Number(f.vote_average)||0))}</span></span><strong>${escape(title(f))}</strong><small data-boxoffice-revenue="${f.revenue}" title="${escape(full.format(f.revenue))}">${escape(fmt.format(f.revenue))}</small></button>`).join('');
    boxOfficeRail.scrollLeft=0;boxOfficeArrows();
  }
  async function fetchBoxOffice(locale,signal){
    const response=await requestTmdb('discover/movie',{language:locale,include_adult:'false',sort_by:'revenue.desc','primary_release_date.lte':day(new Date(),0),page:1},{signal});
    if(!Array.isArray(response?.results))throw Error('Invalid box office results');
    const candidates=franchiseUnique(response.results.filter(franchiseSafe)).slice(0,12);
    // One discovery request + at most 12 details, concurrency <=3.
    const details=await franchisePool(candidates,async f=>{
      const d=await requestTmdb('movie/'+f.id,{language:locale},{signal});
      if(d?.id!==f.id||!franchiseSafe(d))return null;
      window.KGHomeMetadata?.rememberFranchise(f.id,d);
      const item={...f,title:d.title||f.title,original_title:d.original_title||f.original_title,poster_path:d.poster_path||f.poster_path,release_date:d.release_date||f.release_date,vote_average:d.vote_average??f.vote_average,vote_count:d.vote_count??f.vote_count,revenue:d.revenue,adult:d.adult,keywords:d.keywords};
      return boxOfficeSafe(item)?item:null;
    },signal);
    if(signal.aborted)throw Error('Aborted');
    const rows=boxOfficeRows(details.map(x=>x?.value).filter(Boolean));
    const partial=details.some(x=>x?.error&&x.error.code!=='CATALOG_RESTRICTED');
    if(partial&&!rows.length)throw Error('Box office unavailable');
    return {rows,partial};
  }
  function refreshBoxOffice(force=false){
    boxOfficeRoot.querySelector('h3').textContent=boxOfficeLabels[String(interfaceLanguage).split('-')[0]]||boxOfficeLabels.en;
    boxOfficeRoot.querySelector('[data-boxoffice-arrow="-1"]').setAttribute('aria-label',uiText('Назад'));
    boxOfficeRoot.querySelector('[data-boxoffice-arrow="1"]').setAttribute('aria-label',uiText('Далее'));
    if(boxOfficeCredential!==apiKey){boxOfficeController?.abort();boxOfficeToken++;boxOfficePending='';boxOfficeView='';boxOfficeCredential=apiKey;}
    if(window.KGSeries?.active||!apiKey){boxOfficeController?.abort();boxOfficeToken++;boxOfficePending='';boxOfficeRoot.hidden=!apiKey;boxOfficeRail.removeAttribute('aria-busy');return;}
    boxOfficeRoot.hidden=false;
    if(!boxOfficeNear)return;
    const locale=filmLocale,today=day(new Date(),0),key=JSON.stringify([locale,interfaceLanguage,today]);
    const cached=boxOfficeCache[locale];
    if(!force&&cached?.day===today&&Array.isArray(cached.rows)&&boxOfficeRows(cached.rows).length===8){
      if(boxOfficeView!==key){boxOfficeController?.abort();boxOfficeToken++;boxOfficePending='';if(activeDetail===boxOfficeState.detailId)closeDetails();drawBoxOffice(cached.rows);boxOfficeView=key;boxOfficeRail.removeAttribute('aria-busy');}return;
    }
    if(!force&&(boxOfficePending===key||boxOfficeView===key))return;
    boxOfficeController?.abort();const controller=boxOfficeController=new AbortController(),token=++boxOfficeToken;
    boxOfficePending=key;boxOfficeView='';if(activeDetail===boxOfficeState.detailId)closeDetails();boxOfficeSkeleton();boxOfficeRail.setAttribute('aria-busy','true');
    fetchBoxOffice(locale,controller.signal).then(({rows,partial})=>{
      if(token!==boxOfficeToken)return;
      if(!partial&&rows.length===8){boxOfficeCache[locale]={day:today,rows};boxOfficeCache=Object.fromEntries(Object.entries(boxOfficeCache).filter(([,v])=>v?.day===today).slice(-8));try{localStorage.setItem(boxOfficeStorage,JSON.stringify(boxOfficeCache));}catch{}}
      drawBoxOffice(rows);boxOfficeView=key;
      if(rows.length&&(partial||rows.length<8))boxOfficeRail.insertAdjacentHTML('beforeend',`<button type="button" class="kg-trend-card" data-boxoffice-retry>${copy('Повторить')}</button>`);
      boxOfficeArrows();
    }).catch(()=>{if(token===boxOfficeToken){boxOfficeStatus('Не удалось загрузить',true);boxOfficeView=key;}}).finally(()=>{if(token===boxOfficeToken){boxOfficePending='';boxOfficeRail.removeAttribute('aria-busy');}});
  }
  boxOfficeRoot.addEventListener('click',event=>{
    const b=event.target.closest('button');if(!b)return;
    if(b.hasAttribute('data-boxoffice-arrow')){boxOfficeRail.scrollBy({left:Number(b.dataset.boxofficeArrow)*boxOfficeRail.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});return;}
    if(b.hasAttribute('data-boxoffice-retry')){refreshBoxOffice(true);return;}
    if(b.dataset.act==='close-film'){if(activeDetail===boxOfficeState.detailId)closeDetails(true);return;}
    if(b.dataset.boxofficeId)openDetails(boxOfficeState,b);
  });
  boxOfficeRail.addEventListener('scroll',boxOfficeArrows,{passive:true});
  if(window.ResizeObserver)new ResizeObserver(boxOfficeArrows).observe(boxOfficeRail);
  boxOfficeSkeleton();refreshBoxOffice();
  if(window.IntersectionObserver)new IntersectionObserver(entries=>{boxOfficeNear=entries.some(e=>e.isIntersecting);if(boxOfficeNear)refreshBoxOffice();},{rootMargin:'160px 0px'}).observe(boxOfficeRoot);
  else{boxOfficeNear=true;refreshBoxOffice();}
  for(const [id,event] of [['tmdb-key-save','click'],['settings','close']])document.getElementById(id)?.addEventListener(event,()=>refreshBoxOffice());
  document.addEventListener('kg:media-change',()=>refreshBoxOffice());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshBoxOffice();});

  // HOME-AUDIT.11: historical premieres after box office.
  window.KGHomeHistory?.mount('movie',boxOfficeRoot,(film,button,state)=>{
    openDetails({films:state.items,detailId:'kg-film-history-detail'},button);
  },restore=>{if(activeDetail==='kg-film-history-detail')closeDetails(restore);});
  window.KGHomeCinema?.mount('movie',document.getElementById('kg-home-history-movie')||boxOfficeRoot,(film,button,state)=>{
    openDetails({films:state.items,detailId:'kg-film-cinema-detail'},button);
  },restore=>{if(activeDetail==='kg-film-cinema-detail')closeDetails(restore);});

  refresh();
  refreshProviders();
})();

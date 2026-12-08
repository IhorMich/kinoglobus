(function(){
  const moods=[
    {id:"wine",icon:"wine_bar",image:"assets/vibes/wine.jpg",title:"«Для уютного вечера с бокалом»",tag:"#Уют #Эстетика",description:"Тёплый вечер, приглушённый свет, изящные диалоги и живописная эстетика европейских улиц.",countries:["FR","IT","ES","PT","AR"],genres:[18,10749],labels:["🇫🇷 Франция","🇮🇹 Италия","🇪🇸 Испания"],genreLabel:"Романтика · Драма"},
    {id:"mindfuck",icon:"neurology",image:"assets/vibes/mindfuck.jpg",title:"«Взрыв мозга / Психоделика»",tag:"#ЛабиринтыРазума",description:"Запутанные сюжетные петли, сюрреализм, гипнотический саундтрек и глубокий экзистенциальный шок.",countries:["JP","KR","GB","US","FR"],genres:[53,9648,878],labels:["🇯🇵 Япония","🇬🇧 Великобритания","🇰🇷 Южная Корея"],genreLabel:"Неонуар · Триллер"},
    {id:"adrenaline",icon:"speed",image:"assets/vibes/adrenaline.jpg",title:"«Динамичный вечер / Адреналин»",tag:"#Драйв #Неон",description:"Пульсирующий темп, филигранная хореография боёв, погони в неоновом дожде и чистый драйв.",countries:["HK","KR","ID","US"],genres:[28,80,53],labels:["🇭🇰 Гонконг","🇰🇷 Южная Корея","🇮🇩 Индонезия"],genreLabel:"Боевик · Криминал"},
    {id:"melancholy",icon:"rainy",image:"assets/vibes/melancholy.jpg",title:"«Меланхолия и дождь»",tag:"#Скандинавия #СеверныйВетер",description:"Свинцовое северное небо, холодные фьорды, неспешный ритм и философское одиночество.",countries:["DK","SE","IS","NO","FI"],genres:[18,9648],labels:["🇩🇰 Дания","🇸🇪 Швеция","🇮🇸 Исландия"],genreLabel:"Скандинавский нуар"},
    {id:"sunshine",icon:"sunny",image:"assets/vibes/sunshine.jpg",title:"«Солнечный побег / Дофамин»",tag:"#Солнце #Энергия",description:"Искренний юмор, тёплое побережье, жизнеутверждающая драма без фальши.",countries:["MX","BR","AR","ES","IN"],genres:[35,12,10751],labels:["🇲🇽 Мексика","🇧🇷 Бразилия","🇦🇷 Аргентина"],genreLabel:"Комедия · Драма"},
    {id:"slow-evening",icon:"hotel_class",image:"assets/vibes/slow-evening.jpg",title:"«Тихий вечер»",tag:"#Уединение #Тепло",description:"Неспешные истории о близких людях, тихих переменах и маленьких радостях жизни.",countries:["JP","FR","GB","IT"],genres:[18,10749],labels:["🇯🇵 Япония","🇫🇷 Франция","🇮🇹 Италия"],genreLabel:"Драма · Романтика"},
    {id:"mystery",icon:"hotel_class",image:"assets/vibes/mystery.jpg",title:"«Тайна до финальных титров»",tag:"#Загадка #Интрига",description:"Улики, подозреваемые и загадка, которую захочется разгадать раньше героев.",countries:["GB","US","KR","FR"],genres:[9648,53,80],labels:["🇬🇧 Великобритания","🇰🇷 Южная Корея","🇺🇸 США"],genreLabel:"Детектив · Триллер"},
    {id:"fantasy",icon:"auto_awesome",image:"assets/vibes/fantasy.jpg",title:"«В другой мир»",tag:"#Приключение #Магия",description:"Путешествие в необычные миры, где за горизонтом начинаются настоящие приключения.",countries:["NZ","GB","US","JP"],genres:[12,14,10751],labels:["🇳🇿 Новая Зеландия","🇬🇧 Великобритания","🇯🇵 Япония"],genreLabel:"Фэнтези · Приключения"},
    {id:"laughs",icon:"sentiment_satisfied",image:"assets/vibes/laughs.jpg",title:"«Вечер без забот»",tag:"#Комедия #Лёгкость",description:"Остроумные диалоги и комичные ситуации, чтобы просто расслабиться и посмеяться.",countries:["FR","IT","US","GB"],genres:[35],labels:["🇫🇷 Франция","🇮🇹 Италия","🇺🇸 США"],genreLabel:"Комедия"},
    {id:"animation",icon:"palette",image:"assets/vibes/animation.jpg",title:"«Красивые миры анимации»",tag:"#Анимация #Вдохновение",description:"Визуально яркие истории для любого возраста — от волшебных приключений до трогательных драм.",countries:["JP","US","FR","GB"],genres:[16,14,10751],labels:["🇯🇵 Япония","🇺🇸 США","🇫🇷 Франция"],genreLabel:"Анимация · Фэнтези"},
    ...window.KGMoodVibeAdditions.cards.map(card => ({...card}))
  ];
  const runtimes=[
    {id:"any",label:"Любой хронометраж",button:"любая длительность",icon:"all_inclusive",test:()=>true},
    {id:"classic",label:"90–120 минут",button:"90–120 мин",icon:"schedule",test:m=>m>=90&&m<=120},
    {id:"epic",label:"150+ минут",button:"150+ мин",icon:"movie",test:m=>m>=150},
    {id:"short",label:"До 90 минут",button:"до 90 мин",icon:"bolt",test:m=>m>0&&m<90}
  ];
  const episodeRuntimes=[
    {id:"any",label:"Любая длительность серии",button:"любая длительность серии",icon:"all_inclusive",test:()=>true},
    {id:"short",label:"До 30 минут",button:"до 30 мин",icon:"bolt",test:m=>m>0&&m<=30},
    {id:"classic",label:"31–60 минут",button:"31–60 мин",icon:"schedule",test:m=>m>30&&m<=60},
    {id:"epic",label:"Более 60 минут",button:"более 60 мин",icon:"movie",test:m=>m>60}
  ];
  const runtimeOptions=series=>series?episodeRuntimes:runtimes;
  let series=false;
  const esc=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const poster=(path,size="w185")=>path?`https://image.tmdb.org/t/p/${size}${path}`:"";
const state={mood:"wine",runtime:"any",films:[],shown:4,loading:false,loadedKey:"",token:0,spinToken:0,spinFrame:0,spinning:false,skipSpin:false,page:0,totalPages:0,jobs:null};  const reelStep=90,reelPadding=8,reelCellWidth=80;
  const prefersReducedMotion=()=>window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches||false;
  let boundRoot=null;
  let moodDependencies=null;
  let moodPreferencesPending=false;
  let moodPageActive=false;
  const activeMoods=()=>series?window.KGMoodVibeAdditions.seriesCards:moods;
  const currentMood=()=>activeMoods().find(m=>m.id===state.mood)||activeMoods()[0];
  const currentRuntime=()=>runtimeOptions(series).find(r=>r.id===state.runtime)||runtimeOptions(series)[0];
  const activeCard=root=>root.querySelector(`.mood-card[data-mood-card="${state.mood}"]`);
  const activeElement=(root,selector)=>activeCard(root)?.querySelector(selector)||null;
  function filtered(){return state.films.filter(f=>currentRuntime().test(f.runtime||0));}

  function visibleFilms(){
    const films=filtered();

    return series
      ? films
      : window.KGViewingPreferences?.filter("collections",films)??films;
  }
  function scrollToMoodResult(panel,moodId=state.mood){
    requestAnimationFrame(()=>{
      if(!panel.isConnected||moodId!==state.mood)return;
      const top=window.scrollY+panel.getBoundingClientRect().top-96;
      window.scrollTo({top:Math.max(0,top),behavior:"smooth"});
    });
  }
  function updateLaunchLabel(root){
    const launch=activeElement(root,"[data-mood-launch-label]");
    if(launch&&!state.spinning)launch.textContent=uiText("Крутить этот вайб ({runtime})", {runtime: uiText(currentRuntime().button)});
  }
  let moodCatalogLayout="list",moodFilmLayout="list";
  function renderFilms(root,deps){
    const box=activeElement(root,"[data-mood-films]");if(!box)return;
    const films=visibleFilms();
    if(state.loading){box.replaceChildren();return;}
    if(!films.length){
      const hiddenWatched=!series
        && window.KGViewingPreferences?.get("collections")
        && filtered().length>0;

      const message=hiddenWatched
        ?"В загруженной подборке нет непросмотренных фильмов."
        :"Нет фильмов для выбранного настроения и хронометража. Выберите другой интервал или настроение.";

      box.innerHTML=`<p role="status" class="font-body-sm text-body-sm text-text-muted p-3 rounded-xl bg-surface-panel">${uiText(message)}</p>`;
      const emptyMore=activeElement(root,"[data-mood-more]");if(emptyMore)emptyMore.hidden=state.page>=state.totalPages;
      return;
    }
    const visible=films.slice(0,state.shown);
    box.innerHTML=moodFilmLayout==="grid"?deps.moodFilmGrid(visible,"mood"):visible.map(f=>{
      const target=`mood-film-detail-${f.id}`,detail=f.detail||{},year=(f.release_date||"").slice(0,4);
      return `<article class="flex flex-col gap-2 p-3 rounded-xl bg-surface-panel shadow-md"><div class="kg-bookmark-row"><button type="button" class="flex items-center gap-3 text-left" data-mood-film="${f.id}" data-detail-target="${target}">
<span class="relative w-16 h-24 shrink-0 rounded-lg overflow-hidden bg-surface-container-lowest">${f.poster_path?`<img class="w-full h-full object-cover" loading="lazy" alt="Постер «${esc(f.title||f.original_title)}»" src="${poster(f.poster_path)}">`:'<span class="material-symbols-outlined w-full h-full flex items-center justify-center text-primary-container">movie</span>'}<span class="absolute bottom-1 left-1 px-1 rounded bg-canvas-obsidian/85 text-primary font-micro-caption text-micro-caption font-bold">★ ${interfaceRatingFormat.format(Number(f.vote_average||0))}</span></span>
<span class="min-w-0 flex-1"><span class="block font-micro-caption text-micro-caption text-text-muted">${year}${detail.runtime?` · ${uiText("{minutes} мин", {minutes: detail.runtime})}`:""}</span><span class="block font-headline-sm text-headline-sm text-on-surface font-semibold">${esc(f.title||f.original_title||"Фильм")}</span><span class="block font-body-sm text-body-sm text-text-muted line-clamp-2 mt-1">${esc(detail.overview||f.overview||"Описание пока недоступно.")}</span><span class="block font-micro-caption text-micro-caption text-primary-container mt-1">Трейлер и подробности</span></span></button></div><div id="${target}"></div></article>`;
    }).join("");
    const more=activeElement(root,"[data-mood-more]");
    if(more){
      more.hidden=films.length<=state.shown&&state.page>=state.totalPages;
      more.textContent=films.length>state.shown?uiText(series?"Показать ещё сериалы":"Показать ещё фильмы"):state.page<state.totalPages?uiText(series?"Загрузить ещё сериалы":"Загрузить ещё фильмы"):uiText(series?"Больше сериалов нет":"Больше фильмов нет");
    }
    if(deps?.refreshFilm)deps.refreshFilm();
  }
  function refreshMoodPreferences(){
    if(!moodPageActive||series||!boundRoot||!moodDependencies)return;

    const box=activeElement(boundRoot,"[data-mood-films]");
    if(!box)return;

    if(state.loading)return;

    if(box.querySelector("[data-selected-film]")){
      moodPreferencesPending=true;
      return;
    }

    moodPreferencesPending=false;
    renderFilms(boundRoot,moodDependencies);
  }

  window.addEventListener("kg:viewing-preferences-changed",event=>{
    if(event.detail?.scope==="collections"){
      refreshMoodPreferences();
    }
  });

  document.addEventListener("kg:watched-change",()=>{
    if(window.KGViewingPreferences?.get("collections")){
      refreshMoodPreferences();
    }
  });

  function ensureStyle(){
    if(document.getElementById("kg-mood-style"))return;
    const s=document.createElement("style");s.id="kg-mood-style";
    s.textContent="#view-mood [hidden]{display:none !important}#view-mood{box-sizing:border-box;width:min(calc(100vw - 12px),1100px);max-width:none;margin-left:50%;transform:translateX(-50%);padding-left:8px;padding-right:8px}@media(max-width:360px){#view-mood{width:calc(100vw - 8px);padding-left:5px;padding-right:5px}#view-mood .mood-runtime-strip{margin-left:-9px;margin-right:-9px}}";
    document.head.appendChild(s);
  }
  function render(root,deps){
    ensureStyle();
    if(boundRoot===root)stop(root);
    series=deps.series;
    moodDependencies=deps;
    moodPreferencesPending=false;
    moodPageActive=true;
    root.innerHTML=`
<div class="flex flex-col w-full pb-8">
<div class="flex items-center justify-between pt-2 pb-1"><button type="button" data-mood-back class="flex items-center gap-1.5 text-on-surface-variant hover:text-primary"><span class="material-symbols-outlined text-[20px]">arrow_back</span><span class="font-label-sm text-label-sm">${uiText("Подборки")}</span></button><span class="font-micro-caption text-micro-caption text-primary/80 uppercase tracking-widest">Mood &amp; Vibe</span></div>
<div class="relative w-full rounded-2xl overflow-hidden bg-surface-container-low p-3.5 shadow-xl mb-2">
<div class="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-cinema-amber-glow blur-3xl pointer-events-none"></div><div class="absolute -bottom-10 -left-10 w-44 h-44 rounded-full bg-cinema-velvet-glow blur-2xl pointer-events-none"></div>
<div class="relative z-10 flex flex-col gap-1.5"><div class="flex items-center gap-1.5 self-start px-2 py-0.5 rounded-full bg-primary-container/15 text-primary-fixed-dim"><span class="material-symbols-outlined text-[14px]">sensors</span><span class="font-micro-caption text-micro-caption tracking-widest uppercase">${uiText("Эмоциональный навигатор")}</span></div>
<h1 class="font-headline-lg text-headline-lg text-primary tracking-tight">${uiText(series?"Сериалы под твоё настроение":"Кино под твоё настроение")}</h1><p class="font-body-sm text-body-sm text-text-muted leading-relaxed">${uiText(series?"Выберите атмосферу вечера, и Moven подберёт сериалы под ваше настроение.":"Забудьте сухие жанры. Выбирайте атмосферу вечера, а Moven подберёт шедевры мирового кино.")}</p></div></div>
<section class="flex flex-col mb-4"><div class="flex items-center justify-between mb-1 px-1"><div class="flex items-center gap-1.5 text-primary-fixed-dim"><span class="material-symbols-outlined text-[18px]">timelapse</span><span class="font-label-md text-label-md tracking-wide">${uiText(series?"Длительность серии":"Хронометраж сеанса")}</span></div></div>
<div class="mood-runtime-strip flex items-center gap-2 overflow-x-auto py-1 -mx-gutter-mobile px-gutter-mobile">${runtimeOptions(series).map((r,i)=>`<button class="mood-runtime shrink-0 flex items-center gap-2 px-3.5 py-2.5 rounded-full ${i===0?"bg-primary-container text-on-primary shadow-[0_0_18px_rgb(var(--kg-primary-container)/0.28)]":"bg-surface-container text-text-muted"} font-label-sm text-label-sm transition-all active:scale-95" data-runtime="${r.id}" type="button"><span class="material-symbols-outlined text-[16px]">${r.icon}</span><span>${esc(uiText(r.label))}</span></button>`).join("")}</div>
<div class="mt-2 px-3 py-2 rounded-xl bg-surface-container-lowest/80 flex items-start gap-2"><span class="material-symbols-outlined text-primary-container text-[16px] mt-0.5">tips_and_updates</span><p class="font-micro-caption text-micro-caption text-text-muted italic">${uiText(series?"Показываем длительность одной серии.":"«Мало времени вечером? Никаких трёхчасовых драм — только кино под ваш ритм»")}</p></div></section>
<section class="flex flex-col gap-2 mb-6"><div class="flex items-center justify-between px-1"><div class="flex items-center gap-1.5 text-on-surface"><span class="material-symbols-outlined text-secondary text-[20px]">filter_vintage</span><span class="font-headline-sm text-headline-sm tracking-wide">${uiText("Палитра вайбов")}</span></div>${deps.layoutSwitch(moodCatalogLayout,"mood-catalog")}</div>
<div class="${moodCatalogLayout==="grid"?"kg-three-columns":"flex flex-col gap-3"}" id="mood-cards">${activeMoods().map((m,i)=>`<article class="mood-card relative flex flex-col overflow-hidden rounded-2xl ${i===0?"bg-surface-container-high shadow-lg shadow-black/40":"bg-surface-container shadow-md shadow-black/30"} transition-all duration-200" data-mood-card="${m.id}">
<div data-mood-glow class="absolute inset-0 rounded-2xl bg-gradient-to-r from-cinema-amber-glow to-transparent ${i===0?"opacity-20":"opacity-0"} pointer-events-none"></div>
<button type="button" data-mood-select data-mood-id="${m.id}" aria-pressed="${i===0}" class="relative z-10 w-full h-40 overflow-hidden text-left"><img class="absolute inset-0 w-full h-full object-cover" src="${m.image}" alt="" style="object-position: ${m.imagePosition || "center"}"><span class="absolute inset-0 bg-gradient-to-t from-surface-container-high via-surface-container-high/35 to-transparent"></span><span class="absolute top-3 left-3 w-9 h-9 rounded-xl bg-surface-container-lowest/80 backdrop-blur-md flex items-center justify-center text-primary-container border border-surface-border-subtle"><span class="material-symbols-outlined text-[20px]">${m.icon}</span></span><span class="kg-mood-cover-copy absolute bottom-3 left-4 right-12"><span class="mood-title block font-headline-sm text-headline-sm ${i===0?"text-primary":"text-on-surface"} leading-snug">${uiText(m.title)}</span><span class="kg-mood-secondary block font-micro-caption text-micro-caption text-text-muted mt-1">${uiText(m.tag)}</span></span><span class="mood-radio absolute right-3 bottom-3 w-6 h-6 rounded-full ${i===0?"bg-primary-container text-on-primary shadow-md":"bg-surface-container-highest text-transparent"} flex items-center justify-center"><span class="material-symbols-outlined text-[16px]">check</span></span></button>
<p class="kg-mood-secondary relative px-4 font-body-sm text-body-sm text-on-surface-variant mb-3 leading-snug">${uiText(series&&m.id==="chemistry"?"Случайные встречи, флирт и признания, которых ждёшь весь сериал.":m.description)}</p>
<div class="kg-mood-secondary relative px-4 flex flex-wrap items-center gap-1.5 pt-1">${m.labels.map(x=>`<span class="font-label-sm text-label-sm px-2.5 py-1 rounded-full bg-surface-container-low text-text-muted">${uiText(x)}</span>`).join("")}<span class="font-micro-caption text-micro-caption px-2 py-1 rounded-full bg-surface-container-low text-on-surface-variant ml-auto">${uiText(m.genreLabel)}</span></div>
<div data-mood-workbench class="kg-mood-secondary relative z-10 mx-4 mt-4 mb-4 flex flex-col gap-3 border-t border-surface-border-subtle pt-3">
<div class="flex justify-end"><button class="flex items-center gap-1 text-on-surface-variant hover:text-primary" data-mood-surprise type="button"><span class="material-symbols-outlined text-[15px]">shuffle</span><span class="font-micro-caption text-micro-caption underline">${uiText("Другой вайб")}</span></button></div>
<button class="w-full h-12 rounded-xl bg-primary-container text-on-primary font-label-lg text-label-lg flex items-center justify-center gap-2 shadow-[0_0_24px_rgb(var(--kg-primary-container)/0.35)] active:scale-[0.98] transition-all" data-mood-spin type="button"><span class="material-symbols-outlined text-[20px]">casino</span><span data-mood-launch-label>${uiText("Крутить этот вайб")}</span></button>
<p class="font-body-sm text-body-sm text-feedback-error" data-mood-error role="status" hidden></p><button class="self-start px-3 py-2 rounded-lg bg-surface-container-high text-primary font-label-sm text-label-sm" data-mood-retry type="button" hidden>${uiText("Повторить загрузку")}</button>
<div data-mood-result></div><section class="flex flex-col gap-2"><button class="flex items-center justify-between gap-2 text-left" data-mood-films-toggle type="button" aria-expanded="false"><span class="font-label-md text-label-md text-on-surface">${uiText(series?"Сериалы в этом вайбе":"Фильмы в этом вайбе")}</span><span class="material-symbols-outlined text-primary-container" data-mood-films-icon>expand_more</span></button><div data-mood-films-panel hidden><div class="flex justify-end mb-2">${deps.layoutSwitch(moodFilmLayout,"mood-films")}</div><div class="flex flex-col gap-2" data-mood-films></div><button class="w-full py-2.5 rounded-xl bg-surface-container-high text-primary font-label-sm text-label-sm" data-mood-more type="button" hidden>${uiText(series?"Показать ещё сериалы":"Показать ещё фильмы")}</button></div></section></div></article>`).join("")}</div></section>
<button class="self-start mb-3 flex items-center gap-1 text-on-surface-variant hover:text-primary" id="mood-surprise" type="button"><span class="material-symbols-outlined text-[15px]">shuffle</span><span class="font-micro-caption text-micro-caption underline">${uiText("Удиви меня")}</span></button></div>`;
    state.mood=activeMoods()[0].id;state.runtime="any";state.shown=4;state.films=[];state.loadedKey="";state.page=0;state.totalPages=0;state.jobs=null;
    updateLaunchLabel(root);
    collapseMoodFilms(root);
    if(boundRoot!==root){
      root.addEventListener("click",e=>handleClick(e,root,deps));
      boundRoot=root;
    }
    loadMood(root,deps);
    renderFilms(root,deps);
  }
  function paintSelection(root){
    root.querySelectorAll(".mood-card").forEach(card=>{
      const active=card.dataset.moodCard===state.mood;
      card.className=`mood-card relative flex flex-col overflow-hidden rounded-2xl ${active?"bg-surface-container-high shadow-lg shadow-black/40":"bg-surface-container shadow-md shadow-black/30"} transition-all duration-200 cursor-pointer`;
      const title=card.querySelector(".mood-title");title.className=`mood-title block font-headline-sm text-headline-sm ${active?"text-primary":"text-on-surface"} leading-snug`;
      const radio=card.querySelector(".mood-radio");radio.className=`mood-radio w-6 h-6 shrink-0 rounded-full ${active?"bg-primary-container text-on-primary shadow-md":"bg-surface-container-highest text-transparent"} flex items-center justify-center`;
      card.querySelector("[data-mood-glow]").classList.toggle("opacity-20",active);
      card.querySelector("[data-mood-glow]").classList.toggle("opacity-0",!active);
      const select=card.querySelector("[data-mood-select]");if(select)select.setAttribute("aria-pressed",String(active));
    });
  }
  function stopSpin(root){
    const wasSpinning=state.spinning;
    state.spinToken++;cancelAnimationFrame(state.spinFrame);state.spinning=false;state.skipSpin=false;
    const button=activeElement(root,"[data-mood-spin]"),label=activeElement(root,"[data-mood-launch-label]"),skip=activeElement(root,"[data-mood-skip]");
    if(button)button.disabled=false;
    if(label)label.textContent=uiText("Крутить этот вайб");
    if(skip)skip.hidden=true;
    if(wasSpinning&&typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();
  }
  function collapseMoodFilms(root){
    root.querySelectorAll("[data-mood-films-panel]").forEach(panel=>{panel.hidden=true;});
    root.querySelectorAll("[data-mood-films-toggle]").forEach(button=>{
      button.setAttribute("aria-expanded","false");
      const icon=button.querySelector("[data-mood-films-icon]");
      if(icon)icon.textContent="expand_more";
    });
  }
  function selectMood(id,root,deps){
    if(!activeMoods().some(m=>m.id===id))return;
    collapseMoodFilms(root);
    if(id===state.mood)return;
    stopSpin(root);deps.closeFilm("mood");
    root.querySelectorAll("[data-mood-result],[data-mood-films]").forEach(el=>el.replaceChildren());
    state.autoSpin=null;
    moodPreferencesPending=false;
    state.mood=id;state.films=[];state.shown=4;state.loadedKey="";state.page=0;state.totalPages=0;state.jobs=null;
    paintSelection(root);loadMood(root,deps);renderFilms(root,deps);updateLaunchLabel(root);
  }
    async function loadMood(root,deps,targetCount=20){
    const token=++state.token,key=state.mood;
    state.loading=true;renderFilms(root,deps);
    const error=activeElement(root,"[data-mood-error]"),retry=activeElement(root,"[data-mood-retry]");if(error){error.hidden=true;error.textContent="";}if(retry)retry.hidden=true;
    const showLoadError=message=>{
      if(error){error.textContent=message;error.hidden=false;}
      if(retry)retry.hidden=false;
    };
    const loadFailure=series?"Не удалось загрузить сериалы. Попробуйте ещё раз.":"Не удалось загрузить фильмы. Попробуйте ещё раз.";
    if(!deps.hasKey()){state.loading=false;renderFilms(root,deps);if(error){error.textContent=uiText("Добавьте ключ TMDB на экране «Глобус», чтобы загружать подборки.");error.hidden=false;}return;}
    const mix=a=>{const r=[...a];for(let i=r.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[r[i],r[j]]=[r[j],r[i]];}return r;};
    try{
      const mood=currentMood();
      if(!state.jobs){
        const filters = await window.KGMoodVibeAdditions.discoverFilters(mood, deps.searchKeywords, deps.series);
        if(token!==state.token||key!==state.mood)return;
        const base=cc=>({with_origin_country:cc,...filters,"vote_count.gte":30,"vote_average.gte":5.5,sort_by:"popularity.desc",include_adult:"false"});
        const firsts=await Promise.allSettled(mood.countries.map(cc=>deps.api({...base(cc),page:1})));
        if(token!==state.token||key!==state.mood)return;
        const jobs=[];
        firsts.forEach((r,i)=>{
          if(r.status!=="fulfilled")return;
          const cc=mood.countries[i],pages=Math.min(r.value.total_pages||1,4);
          const params = base(cc);
          jobs.push({cc,params,page:1,data:r.value});
          for(let p=2;p<=pages;p++)jobs.push({cc,params,page:p,data:null});
        });
        if(!jobs.length){
          const bad=firsts.find(r=>r.status==="rejected");
          if(bad)throw bad.reason;
          showLoadError(uiText(series?"Для этого настроения сериалов не нашлось.":"Для этого настроения фильмов не нашлось."));
          return;
        }
        state.jobs=mix(jobs);state.totalPages=state.jobs.length;state.page=0;
      }
      let detailFailures=0,attempted=0;
      while(state.page<state.jobs.length&&filtered().length<targetCount){
        const job=state.jobs[state.page];
        const result=job.data||await deps.api({...job.params,page:job.page});
        if(token!==state.token||key!==state.mood)return;
        job.data=null;
        const candidates=(result.results||[]).filter(f=>f.poster_path&&(!deps.series||f.origin_country?.includes(job.cc))&&!state.films.some(item=>item.id===f.id));
        const details=[];
        await mapLimit(candidates,4,async f=>{
          try{details.push([f.id,await deps.details(f.id)]);}catch(error){detailFailures++;details.push([f.id,error.code==="CATALOG_RESTRICTED"?false:null]);}
        });
        if(token!==state.token||key!==state.mood)return;
        attempted+=candidates.length;
        const byId=new Map(details);
        state.films.push(...candidates.filter(f=>byId.get(f.id)!==false).map(f=>{
          const d=byId.get(f.id)||null;
          const cc=deps.series?job.cc:(d&&d.countries||[]).find(c=>mood.countries.includes(c))||(d&&d.countries||[])[0]||job.cc;
          return {...f,title:d?.title||f.title,overview:d?.overview||f.overview,_cc:cc,runtime:d?.runtime||0,detail:d};
        }).filter(f=>deps.series||f.runtime>0));
        state.page++;
        renderFilms(root,deps);
      }
      state.loadedKey=key;
      if(!deps.series&&attempted&&!state.films.length&&detailFailures===attempted){
        showLoadError(uiText("Не удалось получить хронометраж из TMDB. Проверьте API-ключ и подключение."));
        return;
      }
      renderFilms(root,deps);
    }catch(e){
      if(token===state.token)showLoadError(tmdbRequestErrorText([e],loadFailure));
    }finally{
      if(token===state.token){
        state.loading=false;renderFilms(root,deps);
        if(state.autoSpin===state.mood){state.autoSpin=null;launch(root,deps);}
      }
    }
  }
  async function mapLimit(items,limit,fn){
    let next=0;
    await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
      while(next<items.length){const index=next++;await fn(items[index],index);}
    }));
  }
  function handleClick(e,root,deps){
    const catalogToggle=e.target.closest('[data-kg-layout="mood-catalog"]');
    if(catalogToggle){
      moodCatalogLayout=catalogToggle.dataset.mode;
      root.querySelector("#mood-cards").className=moodCatalogLayout==="grid"?"kg-three-columns":"flex flex-col gap-3";
      deps.syncLayout(root,moodCatalogLayout,"mood-catalog");
      return;
    }
    const filmToggleLayout=e.target.closest('[data-kg-layout="mood-films"]');
    if(filmToggleLayout){
      if(moodFilmLayout===filmToggleLayout.dataset.mode)return;
      if(activeElement(root,"[data-mood-films]")?.querySelector("[data-selected-film]"))deps.closeFilm("mood");
      moodFilmLayout=filmToggleLayout.dataset.mode;
      deps.syncLayout(root,moodFilmLayout,"mood-films");
      renderFilms(root,deps);
      return;
    }
    if(e.target.closest("[data-mood-back]")){deps.back();return;}
    if(e.target.closest('[data-act="close-film"]')){
      deps.closeFilm("mood",true);

      if(moodPreferencesPending){
        refreshMoodPreferences();
      }

      return;
    }
    const ownerCard=e.target.closest(".mood-card");
    if(ownerCard&&ownerCard.dataset.moodCard!==state.mood&&!e.target.closest("[data-mood-select]")&&e.target.closest("[data-mood-workbench]"))selectMood(ownerCard.dataset.moodCard,root,deps);
    const select=e.target.closest("[data-mood-select]");
    if(select){selectMood(select.dataset.moodId,root,deps);return;}
    const runtime=e.target.closest("[data-runtime]");
    if(runtime){
      stopSpin(root);
      deps.closeFilm("mood");
      activeElement(root,"[data-mood-result]")?.replaceChildren();
      state.runtime=runtime.dataset.runtime;
      root.querySelectorAll(".mood-runtime").forEach(b=>b.className=`mood-runtime shrink-0 flex items-center gap-2 px-3.5 py-2.5 rounded-full ${b===runtime?"bg-primary-container text-on-primary shadow-[0_0_18px_rgb(var(--kg-primary-container)/0.28)]":"bg-surface-container text-text-muted"} font-label-sm text-label-sm transition-all active:scale-95`);
      state.shown=4;renderFilms(root,deps);if(!filtered().length&&!state.loading&&state.page<state.totalPages)loadMood(root,deps);return;
    }
    if(e.target.closest("#mood-surprise,[data-mood-surprise]")){
      const m=moods[Math.floor(Math.random()*moods.length)];
      selectMood(m.id,root,deps);root.querySelector(`[data-mood-card="${m.id}"]`)?.scrollIntoView({behavior:"smooth",block:"center"});return;
    }
    if(e.target.closest("[data-mood-spin]")){audio();launch(root,deps);return;}
    if(e.target.closest("[data-mood-skip]")){state.skipSpin=true;return;}
    if(e.target.closest("[data-mood-retry]")){loadMood(root,deps);return;}
    const filmToggle=e.target.closest("[data-mood-films-toggle]");
    if(filmToggle){
      const panel=activeElement(root,"[data-mood-films-panel]");
      if(panel){
        panel.hidden=!panel.hidden;
        filmToggle.setAttribute("aria-expanded",String(!panel.hidden));
        const icon=filmToggle.querySelector("[data-mood-films-icon]");
        if(icon)icon.textContent=panel.hidden?"expand_more":"expand_less";
        if(!panel.hidden)panel.scrollIntoView({behavior:"smooth",block:"nearest"});
      }
      return;
    }
    if(e.target.closest("[data-mood-more]")){
      state.shown+=4;
      if(visibleFilms().length<state.shown&&state.page<state.totalPages){
        const hidden=filtered().length-visibleFilms().length;
        loadMood(root,deps,Math.max(filtered().length+1,state.shown+hidden));
      }
      else renderFilms(root,deps);
      return;
    }
    const film=e.target.closest("[data-mood-film]");
    if(film){
      const item=state.films.find(f=>String(f.id)===film.dataset.moodFilm);
      if(item)deps.openFilm({...item,_kgRelatedPool:filtered()},"mood",film.dataset.detailTarget||"mood-roulette-detail",{opener:film});
    }
  }
  async function launch(root,deps){
    if(state.spinning)return;
    deps.closeFilm("mood");
    const error=activeElement(root,"[data-mood-error]");
    const originalPool=filtered();
    const pool=series
      ? originalPool
      : window.KGViewingPreferences?.filter("roulette",originalPool)??originalPool;
    if(error){error.hidden=true;error.textContent="";}
    if(state.loading){state.autoSpin=state.mood;if(error){error.textContent=uiText("Подборка загружается — рулетка запустится сама.");error.hidden=false;}return;}
    if(!pool.length){
      const hiddenWatched=!series
        && originalPool.length>0
        && window.KGViewingPreferences?.get("roulette");

      const message=series
        ?"В выбранном настроении нет сериалов с такой длительностью серии."
        :hiddenWatched
          ?"В загруженной подборке нет непросмотренных фильмов. Выберите другое настроение или хронометраж."
          :"В выбранном настроении и хронометраже фильмов не нашлось. Выберите другой хронометраж.";

      if(error){
        error.textContent=uiText(message);
        error.hidden=false;
      }
      return;
    }
    const moodId=state.mood,film=pool[Math.floor(Math.random()*pool.length)],winnerDetailId=`mood-roulette-winner-detail-${moodId}`;
    const token=++state.spinToken,winnerIndex=26,others=pool.filter(item=>item.id!==film.id),sequence=[];
    const showWinner = () => {
      window.playFilmFoundSound?.();
      deps.openFilm({...film,_kgRelatedPool:pool},"mood",winnerDetailId);
    };
    for(let i=0;i<winnerIndex;i++)sequence.push(others.length?others[Math.floor(Math.random()*others.length)]:film);
    sequence.push(film);
    for(let i=0;i<6;i++)sequence.push(others.length?others[Math.floor(Math.random()*others.length)]:film);
    const panel=activeElement(root,"[data-mood-result]");
    state.spinning=true;state.skipSpin=false;
    const launchButton=activeElement(root,"[data-mood-spin]"),launchLabel=activeElement(root,"[data-mood-launch-label]");
    if(launchButton)launchButton.disabled=true;
    if(launchLabel)launchLabel.textContent=uiText("Плёнка крутится…");
    if(!panel){state.spinning=false;return;}
    panel.innerHTML=`<div class="relative overflow-hidden rounded-2xl bg-surface-panel p-4 shadow-xl"><div class="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-cinema-amber-glow blur-3xl pointer-events-none"></div><h2 class="relative font-headline-sm text-headline-sm text-primary mb-3">${uiText("Кинорулетка настроения")}</h2>${window.KGCinemaReel.render({content:sequence.map(item=>`<div class="kgr-cell">${item.poster_path?`<img alt="${esc(item.title||item.original_title)}" draggable="false" src="${poster(item.poster_path)}">`:`<div class="nop">${esc(item.title||item.original_title)}</div>`}<span class="yr">${(item.release_date||"").slice(0,4)}</span></div>`).join(""),frameAttr:"data-mood-reel-frame"})}<div class="flex items-center justify-between px-1"><span data-mood-frame-counter class="font-mono text-micro-caption text-primary-fixed font-semibold tracking-wide">${uiText("Кадр {current} / {total}", {current: "--", total: String(pool.length).padStart(2,"0")})}</span><button type="button" data-mood-skip class="font-micro-caption text-micro-caption text-text-muted hover:text-primary underline">${uiText("Пропустить")}</button></div><div id="${winnerDetailId}"></div></div>`;
    if(window.KGCinemaReel?.isProjectionMode?.()){
      panel.scrollIntoView({behavior:"smooth",block:"center"});if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const landed=await window.KGCinemaReel.spinProjectionTrack(panel,sequence,film,{reducedMotion:prefersReducedMotion()||!others.length,cancelled:()=>token!==state.spinToken||!panel.isConnected,shouldSkip:()=>state.skipSpin,meta:{country:film._cc||"КИНОПОИСК"},onFrame:(_f,index,total)=>{const c=activeElement(root,"[data-mood-frame-counter]");if(c)c.textContent=uiText("Кадр")+" "+String(index+1).padStart(2,"0")+" / "+String(total).padStart(2,"0");}});
      if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();if(!landed||token!==state.spinToken||!panel.isConnected){state.spinning=false;if(launchButton)launchButton.disabled=false;return;}
      state.spinning=false;state.skipSpin=false;const c=activeElement(root,"[data-mood-frame-counter]");if(c)c.textContent=uiText(series?"Сериал":"Фильм")+" "+String(pool.indexOf(film)+1).padStart(2,"0")+" / "+String(pool.length).padStart(2,"0");
      if(launchButton)launchButton.disabled=false;if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз");
      const skip=activeElement(root,"[data-mood-skip]");if(skip)skip.hidden=true;showWinner();
      return;
    }
    if(window.KGCinemaReel?.isCassetteMode?.()){
      panel.scrollIntoView({behavior:"smooth",block:"center"});if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const onOpen=f=>deps.openFilm({...f,_kgRelatedPool:pool},"mood",winnerDetailId);
      const landed=await window.KGCinemaReel.spinCassetteDeck(panel,pool,sequence,film,{reducedMotion:prefersReducedMotion()||!others.length,cancelled:()=>token!==state.spinToken||!panel.isConnected,shouldSkip:()=>state.skipSpin,onOpen,onFrame:(_f,index,total)=>{const c=activeElement(root,"[data-mood-frame-counter]");if(c)c.textContent=uiText(series?"Сериал":"Фильм")+" "+String(index+1).padStart(2,"0")+" / "+String(total).padStart(2,"0");}});
      if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();if(!landed||token!==state.spinToken||!panel.isConnected){state.spinning=false;if(launchButton)launchButton.disabled=false;return;}
      state.spinning=false;state.skipSpin=false;const c=activeElement(root,"[data-mood-frame-counter]");if(c)c.textContent=uiText(series?"Сериал":"Фильм")+" "+String(pool.indexOf(film)+1).padStart(2,"0")+" / "+String(pool.length).padStart(2,"0");
      if(launchButton)launchButton.disabled=false;if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз ({runtime})", {runtime: uiText(currentRuntime().button)});
      const skip=activeElement(root,"[data-mood-skip]");if(skip)skip.hidden=true;showWinner();
      return;
    }
    if(window.KGCinemaReel?.isTicketMode?.()){
      panel.scrollIntoView({behavior:"smooth",block:"center"});
      if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const landed=await window.KGCinemaReel.animateTicketDeck(panel,sequence,film,{duration:4600,reducedMotion:prefersReducedMotion()||!others.length,meta:{country:film._cc||"КИНОПОИСК"},cancelled:()=>token!==state.spinToken||!panel.isConnected,shouldSkip:()=>state.skipSpin,onFrame:(_candidate,index,total)=>{const c=activeElement(root,"[data-mood-frame-counter]");if(c)c.textContent="Билет "+String(index+1).padStart(2,"0")+" / "+String(total).padStart(2,"0");}});
      if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();
      if(!landed||token!==state.spinToken||!panel.isConnected){state.spinning=false;if(launchButton)launchButton.disabled=false;return;}
      window.KGCinemaReel.presentTicket(panel,film,{country:film._cc||"КИНОПОИСК"});state.spinning=false;state.skipSpin=false;
      const c=activeElement(root,"[data-mood-frame-counter]");if(c)c.textContent="Билет "+String(pool.indexOf(film)+1).padStart(2,"0")+" / "+String(pool.length).padStart(2,"0");
      if(launchButton)launchButton.disabled=false;if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз ({runtime})", {runtime: uiText(currentRuntime().button)});
      const skip=activeElement(root,"[data-mood-skip]");if(skip)skip.hidden=true;
      showWinner();
      return;
    }
    const run=panel.querySelector(".kgr-run"),cells=[...run.children],viewport=panel.querySelector(".kgr-win"),frame=panel.querySelector("[data-mood-reel-frame]"),skip=panel.querySelector("[data-mood-skip]");
    const offsetFor=index=>reelPadding+index*reelStep+reelCellWidth/2-viewport.clientWidth/2;
    const start=offsetFor(0),finish=offsetFor(winnerIndex),total=pool.length;
    const complete=()=>{
      if(token!==state.spinToken||!panel.isConnected)return;
      window.KGCinemaReel?.presentTicket(panel,film,{country:film._cc||"КИНОПОИСК"});
      window.KGCinemaReel?.updateIMAX(panel.querySelector(".kg-imax-stage"),film,{country:film._cc||"КИНОПОИСК",state:"ФИЛЬМ В КАДРЕ"});
      state.spinning=false;state.skipSpin=false;
      cells.forEach((cell,index)=>{cell.classList.remove("spin");cell.classList.toggle("chosen",index===winnerIndex);});
      run.style.transform=`translateX(${-finish}px)`;
      panel.querySelector("[data-mood-frame-counter]").textContent=uiText("Кадр {current} / {total}", {current: String(pool.indexOf(film)+1).padStart(2,"0"), total: String(total).padStart(2,"0")});
      if(launchButton)launchButton.disabled=false;
      if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз ({runtime})", {runtime: uiText(currentRuntime().button)});
      if(skip)skip.hidden=true;
      frame.classList.remove("hit");void frame.offsetWidth;frame.classList.add("hit");
      showWinner();
    };
    if(prefersReducedMotion()||!others.length){
      run.style.transform=`translateX(${-finish}px)`;complete();
    }else{
      cells.forEach(cell=>cell.classList.add("spin"));
      run.style.transform=`translateX(${-start}px)`;run.classList.add("fast");
      if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const startTime=performance.now(),duration=window.KGCinemaReel.SEARCH_REEL_DURATION;
      const step=now=>{
        if(token!==state.spinToken||!panel.isConnected)return;
        const progress=state.skipSpin?1:Math.min(1,(now-startTime)/duration);
        const position=start+(finish-start)*window.KGCinemaReel.searchReelProgress(progress);
        run.style.transform=`translateX(${-position}px)`;
        if(progress>.4)run.classList.remove("fast");
        if(progress<1){
          window.setFilmReelLevel?.(window.KGCinemaReel.searchReelSpeed(progress),Math.abs(position-start)/reelStep);
          state.spinFrame=requestAnimationFrame(step);return;
        }
        if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();
        complete();
      };
      state.spinFrame=requestAnimationFrame(step);
    }
    scrollToMoodResult(panel,moodId);
  }
  function stop(root){
    stopSpin(root);
    state.token++;
    state.loading=false;
    state.autoSpin=null;
    moodPageActive=false;
    moodPreferencesPending=false;
  }
  window.KGMoodPage={render,stop,runtimeOptions,getRuntime:()=>state.runtime};
})();

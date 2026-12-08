(function(){
  const movieMoods=[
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
  const {runtimeOptions, getRuntime} = window.KGMoodPage;
  const extra={
    wine:{crumb:"Уют и тепло",pill:"ТЕПЛО И ДУША",badge:["local_fire_department","100% уют"],tags:["#Тепло","#ФранцияИталия","#Диалоги","#МедленноеКино"],heading:"Уют и бокал вина",hero:"Неспешные вечерние разговоры, мерцание свечей в парижских бистро, залитые золотым солнцем холмы Тосканы и искренние человеческие чувства. Фильмы, укутывающие словно кашемировый плед.",effect:["spa","Антистресс"],projector:"Винный кинопроектор",spin:"Крутить этот вайб (Случайный уютный фильм)",chips:[["chat_bubble","text-primary","Камерные диалоги"],["restaurant","text-secondary","Кулинария и вино"],["wb_sunny","text-primary-fixed-dim","Солнечный юг"],["hourglass_bottom","text-tertiary","Неспешный ритм"]],coll:"Коллекция согревающих картин",sub:"Отобрано с любовью для тихого вечера",short:"Уют",shortSub:"Тепло и вино",jewel:"Жемчужина вайба · Выбор куратора"},
    mindfuck:{crumb:"Лабиринты разума",pill:"ВЗРЫВ МОЗГА",badge:["psychology","Мозг на пределе"],tags:["#Психоделика","#Неонуар","#Загадки","#ПетлиСюжета"],heading:"Взрыв мозга и психоделика",hero:"Запутанные сюжетные петли, сюрреализм, гипнотический саундтрек и глубокий экзистенциальный шок. Фильмы, после которых хочется пересмотреть всё с начала.",effect:["psychology_alt","Переосмысление"],projector:"Психоделический кинопроектор",spin:"Крутить этот вайб (Случайный мозговзрыв)",chips:[["neurology","text-primary","Лабиринты разума"],["blur_on","text-secondary","Сюрреализм"],["troubleshoot","text-primary-fixed-dim","Неожиданные финалы"],["hourglass_bottom","text-tertiary","Глубокое погружение"]],coll:"Коллекция для взрыва мозга",sub:"Сюжеты, которые обсуждают после титров",short:"Взрыв мозга",shortSub:"Психоделика"},
    adrenaline:{crumb:"Драйв и темп",pill:"ДРАЙВ И НЕОН",badge:["bolt","100% драйв"],tags:["#Драйв","#Неон","#Погони","#Хореография"],heading:"Адреналин и неоновый дождь",hero:"Пульсирующий темп, филигранная хореография боёв, погони в неоновом дожде и чистый драйв. Фильмы, после которых невозможно сидеть спокойно.",effect:["bolt","Заряд энергии"],projector:"Неоновый кинопроектор",spin:"Крутить этот вайб (Случайный боевик)",chips:[["sports_martial_arts","text-primary","Хореография боёв"],["directions_car","text-secondary","Погони"],["flash_on","text-primary-fixed-dim","Высокий темп"],["location_city","text-tertiary","Неоновые города"]],coll:"Коллекция адреналина",sub:"Для вечера, когда хочется скорости",short:"Адреналин",shortSub:"Драйв и темп"},
    melancholy:{crumb:"Дождь и север",pill:"МЕЛАНХОЛИЯ",badge:["rainy","Северный ветер"],tags:["#Скандинавия","#СеверныйВетер","#Тишина","#Философия"],heading:"Меланхолия и дождь",hero:"Свинцовое северное небо, холодные фьорды, неспешный ритм и философское одиночество. Фильмы, которые хочется смотреть под шум дождя.",effect:["self_improvement","Катарсис"],projector:"Северный кинопроектор",spin:"Крутить этот вайб (Случайная северная драма)",chips:[["rainy","text-primary","Дождливая атмосфера"],["landscape","text-secondary","Фьорды и север"],["psychology_alt","text-primary-fixed-dim","Философия"],["hourglass_bottom","text-tertiary","Неспешный ритм"]],coll:"Коллекция северной меланхолии",sub:"Тихие истории для дождливого вечера",short:"Меланхолия",shortSub:"Дождь и север"},
    sunshine:{crumb:"Солнце и энергия",pill:"СОЛНЕЧНЫЙ ПОБЕГ",badge:["wb_sunny","100% дофамин"],tags:["#Солнце","#Энергия","#Юмор","#Побережье"],heading:"Солнечный побег",hero:"Искренний юмор, тёплое побережье, жизнеутверждающая драма без фальши. Фильмы, которые заряжают энергией на целую неделю.",effect:["mood","Дофамин"],projector:"Солнечный кинопроектор",spin:"Крутить этот вайб (Случайный солнечный фильм)",chips:[["sentiment_satisfied","text-primary","Искренний юмор"],["beach_access","text-secondary","Тёплое побережье"],["wb_sunny","text-primary-fixed-dim","Позитив"],["celebration","text-tertiary","Жизнелюбие"]],coll:"Коллекция солнечных картин",sub:"Заряд хорошего настроения",short:"Солнце",shortSub:"Дофамин"},
    "slow-evening":{crumb:"Тишина и тепло",pill:"ТИХИЙ ВЕЧЕР",badge:["bedtime","100% тишина"],tags:["#Уединение","#Тепло","#Близкие","#Нежность"],heading:"Тихий вечер",hero:"Неспешные истории о близких людях, тихих переменах и маленьких радостях жизни. Фильмы, которые согревают без лишних слов.",effect:["spa","Спокойствие"],projector:"Кинопроектор тихих вечеров",spin:"Крутить этот вайб (Случайный тихий фильм)",chips:[["favorite","text-primary","Близкие люди"],["coffee","text-secondary","Маленькие радости"],["chat_bubble","text-primary-fixed-dim","Тихие диалоги"],["hourglass_bottom","text-tertiary","Неспешный темп"]],coll:"Коллекция тихих историй",sub:"Для вечера без спешки",short:"Тихий вечер",shortSub:"Тишина и тепло"},
    mystery:{crumb:"Загадка и интрига",pill:"ТАЙНА ДО ТИТРОВ",badge:["visibility","100% интрига"],tags:["#Загадка","#Интрига","#Детектив","#Улики"],heading:"Тайна до финальных титров",hero:"Улики, подозреваемые и загадка, которую захочется разгадать раньше героев. Фильмы, где развязка всегда неожиданна.",effect:["search","Азарт"],projector:"Детективный кинопроектор",spin:"Крутить этот вайб (Случайный детектив)",chips:[["search","text-primary","Расследования"],["visibility","text-secondary","Улики и догадки"],["theater_comedy","text-primary-fixed-dim","Неожиданные финалы"],["hourglass_bottom","text-tertiary","Напряжение"]],coll:"Коллекция загадок",sub:"Разгадай раньше героев",short:"Тайна",shortSub:"До титров"},
    fantasy:{crumb:"Магия и приключения",pill:"В ДРУГОЙ МИР",badge:["auto_awesome","100% магия"],tags:["#Приключение","#Магия","#Миры","#Путешествие"],heading:"В другой мир",hero:"Путешествие в необычные миры, где за горизонтом начинаются настоящие приключения. Фильмы, в которые хочется переехать жить.",effect:["travel_explore","Побег"],projector:"Кинопроектор иных миров",spin:"Крутить этот вайб (Случайное приключение)",chips:[["castle","text-primary","Волшебные миры"],["explore","text-secondary","Путешествия"],["auto_awesome","text-primary-fixed-dim","Магия"],["pets","text-tertiary","Фантастические существа"]],coll:"Коллекция иных миров",sub:"Билет в сказку для взрослых",short:"В другой мир",shortSub:"Фэнтези"},
    laughs:{crumb:"Лёгкость и смех",pill:"ВЕЧЕР БЕЗ ЗАБОТ",badge:["sentiment_very_satisfied","100% смех"],tags:["#Комедия","#Лёгкость","#Остроумие","#Улыбка"],heading:"Вечер без забот",hero:"Остроумные диалоги и комичные ситуации, чтобы просто расслабиться и посмеяться. Фильмы, после которых улыбка не сходит с лица.",effect:["sentiment_satisfied","Улыбка"],projector:"Комедийный кинопроектор",spin:"Крутить этот вайб (Случайная комедия)",chips:[["chat_bubble","text-primary","Остроумные диалоги"],["theater_comedy","text-secondary","Комичные ситуации"],["celebration","text-primary-fixed-dim","Лёгкость"],["hourglass_bottom","text-tertiary","Без напряжения"]],coll:"Коллекция хорошего настроения",sub:"Чтобы просто посмеяться",short:"Без забот",shortSub:"Комедия"},
    animation:{crumb:"Мир анимации",pill:"МИРЫ АНИМАЦИИ",badge:["palette","100% краски"],tags:["#Анимация","#Вдохновение","#Краски","#Сказка"],heading:"Красивые миры анимации",hero:"Визуально яркие истории для любого возраста — от волшебных приключений до трогательных драм. Фильмы, нарисованные с любовью.",effect:["brush","Вдохновение"],projector:"Анимационный кинопроектор",spin:"Крутить этот вайб (Случайный мультфильм)",chips:[["palette","text-primary","Яркая картинка"],["auto_awesome","text-secondary","Волшебство"],["family_restroom","text-primary-fixed-dim","Для всех возрастов"],["favorite","text-tertiary","Трогательные сюжеты"]],coll:"Коллекция анимации",sub:"Нарисованные миры для вечера",short:"Анимация",shortSub:"Красивые миры"}
  };
  movieMoods.forEach(m=>{m.x=extra[m.id] || window.KGMoodVibeAdditions.details[m.id];});
  const esc=s=>String(s||"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const poster=(path,size="w185")=>path?`https://image.tmdb.org/t/p/${size}${path}`:"";
  const flag=cc=>/^[A-Za-z]{2}$/.test(cc||"")?String.fromCodePoint(...[...cc.toUpperCase()].map(c=>127397+c.charCodeAt(0))):"";
  const plural=(n,f)=>{const a=Math.abs(n)%100,b=a%10;return a>10&&a<20?f[2]:b>1&&b<5?f[1]:b===1?f[0]:f[2];};
  const titleUnit=(count,movieForms)=>interfaceLanguage==="en"?(series?"series":(count===1?"film":"films")):
    plural(count,series?["сериал","сериала","сериалов"]:movieForms);
  const state={view:"list",sort:"rating",mood:"wine",runtime:"any",country:"all",films:[],shown:4,loading:false,loadedKey:"",token:0,spinToken:0,spinFrame:0,spinning:false,skipSpin:false,page:0,totalPages:0,jobs:null,autoSpin:null,pendingDetails:new Map(),pendingDiscovery:new Map()};
  const reelStep=90,reelPadding=8,reelCellWidth=80;
  const prefersReducedMotion=()=>window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches||false;
  let host=null,series=false;
  let vibeDependencies=null,renderedCollectionKey=null;

  function collectionKey(){
    return JSON.stringify(filtered().map(f=>f.id));
  }

  function refreshVibeCollection(){
    if(!host?.isConnected||!vibeDependencies)return;
    if(!host.getClientRects().length)return;
    if(state.loading||state.spinning)return;
    if(collectionKey()===renderedCollectionKey)return;

    // Preserve open details until the user returns.
    if(host.querySelector(
      "[data-vibe-jewel] [data-selected-film], "+
      "[data-vibe-films] [data-selected-film]"
    ))return;

    if(document.querySelector("dialog[open]"))return;

    renderFilms(host,vibeDependencies);
  }
  const moods=()=>series?window.KGMoodVibeAdditions.seriesCards:movieMoods;
  const currentMood=()=>moods().find(m=>m.id===state.mood)||moods()[0];
  const currentRuntime=()=>runtimeOptions(series).find(r=>r.id===state.runtime)||runtimeOptions(series)[0];
  const activeCard=root=>root.querySelector(`.vibe-card[data-vibe-card="${state.mood}"]`);
  const activeElement=(root,selector)=>activeCard(root)?.querySelector(selector)||null;
  function filtered(scope="collections"){
    const pool=state.films.filter(f=>currentRuntime().test(f.runtime||0)&&(state.country==="all"||f._cc===state.country));
    return window.KGViewingPreferences?.filter(scope,pool)??pool;
  }
  function split(){
    const list=filtered();let best=null;
    list.forEach(f=>{if(!best||(f.vote_average||0)>(best.vote_average||0))best=f;});
    return {best,rest:list.filter(f=>f!==best),list};
  }
  function scrollToMoodResult(panel,moodId=state.mood,align="start"){
    if(!panel.isConnected||moodId!==state.mood)return;
    const skip=panel.querySelector("[data-vibe-skip]");
    if(!state.spinning||!skip||skip.hidden||!skip.getClientRects().length){
      requestAnimationFrame(()=>{
        if(!panel.isConnected||moodId!==state.mood)return;
        if(align==="center"){
          panel.scrollIntoView({behavior:"smooth",block:"center"});
        }else{
          const top=window.scrollY+panel.getBoundingClientRect().top-96;
          window.scrollTo({top:Math.max(0,top),behavior:"smooth"});
        }
      });
      return;
    }
    const header=document.querySelector(".kg-main-header");
    const nav=document.querySelector(".kg-bottom-nav");
    const headerRect=header?.getBoundingClientRect();
    const navRect=nav?.getBoundingClientRect();
    const safeTop=Math.max(0,headerRect?.height?headerRect.bottom:0)+12;
    const safeBottom=Math.min(window.innerHeight,
      navRect?.height?navRect.top:window.innerHeight)-12;
    const buttonRect=skip.getBoundingClientRect();
    const panelRect=panel.getBoundingClientRect();
    const preferred=align==="center"
      ? panelRect.top+(panelRect.height-window.innerHeight)/2
      : panelRect.top-96;
    const minDelta=buttonRect.bottom-safeBottom;
    const maxDelta=buttonRect.top-safeTop;
    const delta=minDelta<=maxDelta
      ? Math.max(minDelta,Math.min(maxDelta,preferred))
      : (buttonRect.top+buttonRect.bottom-safeTop-safeBottom)/2;
    window.scrollTo({
      top:Math.max(0,window.scrollY+delta),
      behavior:"instant"
    });
  }
  const launchTitle = () => state.runtime === "any"
    ? uiText(series?"Крутить этот вайб":currentMood().x.spin)
    : uiText("Крутить этот вайб ({runtime})", {runtime: uiText(currentRuntime().button)});
  function updateLaunchLabel(root){
    const launch=activeElement(root,"[data-vibe-launch-label]");
    if(launch&&!state.spinning)launch.textContent=launchTitle();
  }
  const switchTones=[["bg-error-container/40","text-error"],["bg-surface-container-highest","text-primary-fixed-dim"],["bg-secondary-container/40","text-secondary"]];
  function detailHtml(m,deps){
    const x=m.x;
    const others=moods().filter(o=>o.id!==m.id).sort(()=>Math.random()-.5).slice(0,3);
    return `<div class="vibe-card flex flex-col w-full gap-space-lg pb-8" data-vibe-card="${m.id}">
<div class="flex items-center justify-between gap-space-sm"><button type="button" data-vibe-all class="h-11 px-space-xs flex items-center gap-1 text-on-surface-variant hover:text-primary transition-colors active:scale-95"><span class="material-symbols-outlined text-lg leading-none">arrow_back_ios_new</span><span class="font-label-md text-label-md tracking-tight">${uiText("Все вайбы")}</span></button><div class="flex-1 min-w-0 flex items-center justify-center"><div class="inline-flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-surface-panel/90 shadow-[inset_0_1px_0_rgb(var(--kg-primary-container)/0.2)] max-w-full"><span class="w-1.5 h-1.5 rounded-full bg-primary-container shadow-[0_0_8px_rgb(var(--kg-primary-container)/0.9)] shrink-0"></span><span class="font-micro-caption text-micro-caption tracking-wider uppercase text-on-surface truncate">${esc(uiText("ВАЙБ НАСТРОЕНИЯ · {name}", {name: uiText(x.crumb).toLocaleUpperCase(interfaceLanguage)}))}</span></div></div><div class="w-11 shrink-0"></div></div>
<section class="relative w-full rounded-2xl overflow-hidden bg-surface-container-low shadow-[0_20px_45px_rgb(var(--kg-canvas-obsidian)/0.7)]">
<div class="relative w-full h-[270px] bg-cover bg-center overflow-hidden" style="${window.KGMoodVibeAdditions.coverStyle(m)}">
<div class="absolute inset-0 bg-gradient-to-t from-surface-container-low via-surface-container-low/60 to-transparent"></div>
<div class="absolute inset-0 bg-radial-at-c from-cinema-velvet-glow via-transparent to-black/40 mix-blend-multiply"></div>
<div class="absolute top-space-md left-space-md flex items-center gap-1.5 px-space-sm py-1 rounded-full bg-surface-panel/90 backdrop-blur-md shadow-[0_4px_16px_rgb(var(--kg-black)/0.6)]"><span class="material-symbols-outlined text-[16px] text-secondary">${m.icon}</span><span class="font-micro-caption text-micro-caption tracking-widest uppercase text-tertiary">${esc(uiText(x.pill))}</span></div>
<div class="absolute top-space-md right-space-md flex items-center gap-1 px-space-sm py-1 rounded-full bg-cinema-velvet-deep/80 backdrop-blur-md text-secondary"><span class="material-symbols-outlined text-[15px] text-primary-container" style="font-variation-settings: 'FILL' 1;">${x.badge[0]}</span><span class="font-label-sm text-label-sm text-on-surface">${esc(uiText(x.badge[1]))}</span></div>
</div>
<div class="relative p-space-md -mt-16 flex flex-col gap-space-sm">
<div class="flex flex-col gap-1"><h1 class="font-display-hero-mobile text-display-hero-mobile text-primary tracking-tight">${esc(uiText(x.heading))}</h1><p class="font-body-md text-body-md text-on-surface-variant line-clamp-3 leading-relaxed">${esc(uiText(series?m.description:x.hero))}</p></div>
<div class="grid grid-cols-3 gap-space-xs mt-1 pt-space-xs">
<div class="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-surface-panel/80 shadow-[0_2px_8px_rgb(var(--kg-black)/0.4)]"><span class="font-label-sm text-label-sm text-primary flex items-center gap-1"><span class="material-symbols-outlined text-[14px]">${m.icon}</span><span data-mv-count>…</span></span><span class="font-micro-caption text-micro-caption text-text-muted mt-0.5">${uiText("В каталоге")}</span></div>
<div class="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-surface-panel/80 shadow-[0_2px_8px_rgb(var(--kg-black)/0.4)]"><span class="font-label-sm text-label-sm text-primary-container flex items-center gap-0.5"><span class="material-symbols-outlined text-[14px]" style="font-variation-settings: 'FILL' 1;">star</span><span data-mv-avg>—</span></span><span class="font-micro-caption text-micro-caption text-text-muted mt-0.5">${uiText("Средний балл")}</span></div>
<div class="flex flex-col items-center justify-center py-2 px-1 rounded-xl bg-surface-panel/80 shadow-[0_2px_8px_rgb(var(--kg-black)/0.4)]"><span class="font-label-sm text-label-sm text-secondary flex items-center gap-1"><span class="material-symbols-outlined text-[14px]">${x.effect[0]}</span> ${esc(uiText(x.effect[1]))}</span><span class="font-micro-caption text-micro-caption text-text-muted mt-0.5">${uiText("Эффект")}</span></div>
</div></div></section>
<section class="flex flex-col gap-space-sm p-space-md rounded-2xl bg-surface-panel shadow-[0_12px_32px_rgb(var(--kg-canvas-obsidian)/0.85)] relative overflow-hidden">
<button class="w-full h-12 rounded-xl bg-primary-container text-on-primary-fixed font-label-lg text-label-lg flex items-center justify-center gap-2 shadow-[0_0_24px_rgb(var(--kg-primary-container)/0.35)] active:scale-[0.98] transition-all hover:brightness-105" data-vibe-spin type="button"><span class="material-symbols-outlined text-[20px]">casino</span><span data-vibe-launch-label>${esc(launchTitle())}</span></button>
${deps.sortBar(state.sort)}
<p class="font-body-sm text-body-sm text-feedback-error" data-vibe-error role="status" hidden></p><button class="self-start px-3 py-2 rounded-lg bg-surface-container-high text-primary font-label-sm text-label-sm" data-vibe-retry type="button" hidden>${uiText("Повторить загрузку")}</button>
<div data-vibe-result></div>
</section>
<section class="flex flex-col gap-space-sm">
<div class="flex items-center justify-between"><h2 class="font-headline-sm text-headline-sm text-primary">${uiText("География и темп")}</h2><span class="font-label-sm text-label-sm text-on-surface-variant">${uiText("{count} подтемы", {count: x.chips.length})}</span></div>
<div class="flex gap-2 overflow-x-auto pb-1 -mx-margin-mobile px-margin-mobile" data-vibe-pills></div>
<div class="flex flex-wrap gap-2">${x.chips.map(c=>`<span class="px-3 py-1.5 rounded-full bg-surface-container-high text-on-surface font-label-sm text-label-sm flex items-center gap-1.5 shadow-sm"><span class="material-symbols-outlined text-[15px] ${c[1]}">${c[0]}</span> ${esc(uiText(c[2]))}</span>`).join("")}</div>
</section>
<section class="flex flex-col gap-space-xs p-space-md rounded-2xl bg-gradient-to-b from-surface-panel to-surface-container-low shadow-[0_16px_36px_rgb(var(--kg-canvas-obsidian)/0.8)] relative overflow-hidden" data-vibe-jewel hidden></section>
<section class="flex flex-col gap-space-md">
<div class="flex items-center justify-between gap-2"><div class="flex flex-col min-w-0"><h2 class="font-headline-md text-headline-md text-primary">${esc(uiText(series?"Сериалы в этом вайбе":x.coll))}</h2>${series?"":`<span class="font-body-sm text-body-sm text-text-muted">${esc(uiText(x.sub))}</span>`}</div>${deps.layoutSwitch(state.view,"vibe-films")}</div>
<div class="flex flex-col gap-space-sm" data-vibe-films></div>
<button class="w-full py-3.5 rounded-xl bg-surface-panel hover:bg-surface-bright text-primary font-label-md text-label-md flex items-center justify-center gap-2 shadow-[0_4px_16px_rgb(var(--kg-canvas-obsidian)/0.6)] active:scale-95 transition-all" data-vibe-more type="button" hidden><span data-vibe-more-label>${uiText("Показать ещё")}</span><span class="material-symbols-outlined text-[18px]">expand_more</span></button>
</section>
<section class="flex flex-col gap-space-sm pt-space-xs">
<div class="flex items-center justify-between"><h3 class="font-headline-sm text-headline-sm text-tertiary">${uiText("Сменить настроение")}</h3><span class="font-label-sm text-label-sm text-text-muted">${uiText("Другие вайбы")}</span></div>
<div class="grid grid-cols-3 gap-space-xs">${others.map((o,i)=>`<button type="button" data-vibe-goto="${o.id}" class="p-space-sm rounded-xl bg-surface-panel flex flex-col gap-2 items-center text-center active:scale-95 transition-transform shadow-md"><div class="w-10 h-10 rounded-full ${switchTones[i][0]} flex items-center justify-center ${switchTones[i][1]}"><span class="material-symbols-outlined text-[22px]">${o.icon}</span></div><div class="flex flex-col min-w-0 w-full"><span class="font-label-sm text-label-sm text-on-surface font-semibold truncate w-full">${esc(uiText(o.x.short))}</span><span class="font-micro-caption text-micro-caption text-text-muted truncate">${esc(uiText(o.x.shortSub))}</span></div></button>`).join("")}</div>
</section></div>`;
  }
  function filmCardHtml(f,deps){
    const d=f.detail||{},year=(f.release_date||"").slice(0,4),target=`mood-film-detail-v${f.id}`;
    const orig=f.original_title&&f.original_title!==f.title?`${esc(f.original_title)} · `:"";
    const country=f._cc?` · ${esc(deps.countryName(f._cc)||f._cc)}`:"";
    const dir=(d.dirsFull||[]).slice(0,2).map(p=>`<button type="button" data-kg-person-id="${p.id}" data-kg-person-name="${esc(p.name)}" data-kg-person-role="Режиссёр" class="kg-person-link">${esc(p.name)}</button>`).join(", ")||esc((d.dirs||[]).slice(0,2).join(", "));
    const genre=uiText((d.genres||[])[0]||"");
    return `<div class="flex flex-col"><article data-vibe-film="${f.id}" data-detail-target="${target}" class="p-space-sm rounded-xl bg-surface-panel shadow-[0_6px_20px_rgb(var(--kg-canvas-obsidian)/0.5)] flex gap-space-sm active:bg-surface-container-high transition-colors cursor-pointer">
<div class="relative w-20 h-28 rounded-lg overflow-hidden bg-surface-container-high shrink-0">${f.poster_path?`<img class="w-full h-full object-cover" loading="lazy" alt="${esc(uiText("Постер «{title}»",{title:f.title||f.original_title}))}" src="${poster(f.poster_path)}">`:'<span class="material-symbols-outlined w-full h-full flex items-center justify-center text-primary-container">movie</span>'}<div class="absolute bottom-1 left-1 px-1 py-0.2 rounded bg-black/80 flex items-center gap-0.5 text-primary-container"><span class="material-symbols-outlined text-[10px]" style="font-variation-settings: 'FILL' 1;">star</span><span class="font-micro-caption text-micro-caption font-bold">${interfaceRatingFormat.format(Number(f.vote_average||0))}</span></div></div>
<div class="flex flex-col justify-between flex-1 min-w-0 py-0.5"><div class="flex flex-col"><div class="flex items-start justify-between gap-1"><h4 class="font-headline-sm text-headline-sm text-on-surface truncate">${esc(f.title||f.original_title||uiText(series?"Сериал":"Фильм"))}</h4></div>
<p class="font-micro-caption text-micro-caption text-text-muted truncate">${orig}${year}${country}</p>
<p class="font-body-sm text-body-sm text-tertiary-fixed-dim mt-1 truncate">${dir?`${esc(uiText("Реж."))} ${dir}`:"&nbsp;"}${d.runtime?` · ${uiText("{minutes} мин", {minutes: d.runtime})}`:""}</p></div>
<div class="flex items-center justify-between pt-1"><span class="px-2 py-0.5 rounded-full bg-surface-container-highest text-secondary font-label-sm text-label-sm truncate">${esc(genre||uiText(series?"Сериал":"Фильм"))}</span><div class="flex items-center gap-1 text-primary-container font-label-sm text-label-sm"><span class="material-symbols-outlined text-[16px]">play_circle</span></div></div></div>
</article><div id="${target}"></div></div>`;
  }
  function jewelHtml(f,deps){
    const d=f.detail||{},year=(f.release_date||"").slice(0,4),target=`mood-film-detail-v${f.id}`;
    const dir=(d.dirsFull||[]).slice(0,2).map(p=>`<button type="button" data-kg-person-id="${p.id}" data-kg-person-name="${esc(p.name)}" data-kg-person-role="Режиссёр" class="kg-person-link">${esc(p.name)}</button>`).join(", ")||esc((d.dirs||[]).slice(0,2).join(", "));
    const orig=f.original_title&&f.original_title!==f.title?esc(f.original_title):"&nbsp;";
    const genres=(d.genres||[]).slice(0,2).map(genre=>uiText(genre));
    return `<div class="flex items-center gap-1.5 text-secondary"><span class="material-symbols-outlined text-[18px]">verified</span><span class="font-label-sm text-label-sm uppercase tracking-wider font-semibold">${esc(uiText(currentMood().x.jewel||"Жемчужина вайба · Выбор куратора"))}</span></div>
<div data-vibe-film="${f.id}" data-detail-target="${target}" class="grid grid-cols-[108px_1fr] gap-space-md mt-1 cursor-pointer active:bg-surface-container-high transition-colors">
<div class="relative w-full aspect-[2/3] rounded-xl overflow-hidden bg-surface-container-high shadow-lg">${f.poster_path?`<img class="w-full h-full object-cover" alt="${esc(uiText("Постер «{title}»",{title:f.title||f.original_title}))}" src="${poster(f.poster_path,"w342")}">`:""}<div class="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/75 backdrop-blur-md flex items-center gap-0.5 text-primary-container"><span class="material-symbols-outlined text-[12px]" style="font-variation-settings: 'FILL' 1;">star</span><span class="font-label-sm text-label-sm font-bold">${interfaceRatingFormat.format(Number(f.vote_average||0))}</span></div></div>
<div class="flex flex-col justify-between min-w-0"><div class="flex flex-col gap-1"><div class="flex items-start justify-between gap-1"><h3 class="font-headline-md text-headline-md text-primary truncate leading-tight">${esc(f.title||f.original_title||uiText(series?"Сериал":"Фильм"))}</h3><div class="flex items-center gap-1 shrink-0"><span class="px-2 py-0.5 rounded-full bg-secondary-container/60 text-secondary font-label-sm text-label-sm shrink-0">${year}${f._cc?` · ${flag(f._cc)}`:""}</span></div></div>
<p class="font-micro-caption text-micro-caption text-text-muted">${orig}</p>
<p class="font-body-sm text-body-sm text-tertiary mt-0.5">${dir?`${esc(uiText("Реж."))} ${dir}`:""}${dir&&d.runtime?" · ":""}${d.runtime?`${uiText("{minutes} мин", {minutes: d.runtime})}`:""}</p>
<div class="flex flex-wrap gap-1 mt-1.5">${genres.map((g,i)=>`<span class="px-2 py-0.5 rounded ${i?"bg-secondary-container/30 text-secondary-fixed":"bg-surface-container-highest text-tertiary"} font-label-sm text-label-sm">${esc(g)}</span>`).join("")}</div></div>
<p class="font-body-sm text-body-sm text-on-surface-variant line-clamp-2 mt-2">${esc(d.overview||f.overview||uiText("Описание пока недоступно."))}</p></div></div>
<div id="${target}"></div>`;
  }
  function renderFilms(root,deps){
    const card=activeCard(root);if(!card)return;
    renderedCollectionKey=collectionKey();
    const m=currentMood(),{best,rest}=split(),all=state.films;
    const sel=s=>card.querySelector(s);
    const rtFiltered=all.filter(f=>currentRuntime().test(f.runtime||0));
    const count=sel("[data-mv-count]"),avg=sel("[data-mv-avg]");
    const countForRuntime = rtFiltered.length;
    if(count)count.textContent=state.loading&&!countForRuntime?"…":`${countForRuntime} ${titleUnit(countForRuntime,["картина","картины","картин"])}`;
    if(avg)avg.textContent=countForRuntime?interfaceRatingFormat.format(rtFiltered.reduce((s,f)=>s+(Number(f.vote_average)||0),0)/countForRuntime):"—";
    const reel=sel("[data-vibe-reel]");
    if(reel&&!state.spinning){
      const cells=rtFiltered.slice(0,16);
      reel.innerHTML=cells.length?cells.map(f=>{const img=f.backdrop_path?poster(f.backdrop_path,"w300"):poster(f.poster_path,"w185");return `<div class="relative min-w-[124px] h-[78px] rounded-lg overflow-hidden bg-surface-container-high shrink-0 shadow-md"><div class="w-full h-full bg-cover bg-center" style="background-image: url('${img}')"></div><div class="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent flex items-end p-1.5"><span class="font-micro-caption text-micro-caption text-primary font-bold truncate">${esc(f.title||f.original_title)}</span></div></div>`;}).join(""):Array.from({length:4},()=>'<div class="min-w-[124px] h-[78px] rounded-lg bg-surface-container-high shrink-0 animate-pulse"></div>').join("");
    }
    const pills=sel("[data-vibe-pills]");
    if(pills){
      const counts={};rtFiltered.forEach(f=>{if(f._cc)counts[f._cc]=(counts[f._cc]||0)+1;});
      const top=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,4).map(e=>e[0]);
      if(state.country!=="all"&&!top.includes(state.country))top.push(state.country);
      const pill=(cc,label,active)=>`<button type="button" data-vibe-country="${cc}" class="${active?"h-9 px-4 rounded-full bg-primary-container text-on-primary-fixed font-label-md text-label-md whitespace-nowrap shadow-[0_0_12px_rgb(var(--kg-primary-container)/0.3)] shrink-0":"h-9 px-3.5 rounded-full bg-surface-panel text-on-surface-variant hover:text-on-surface font-label-md text-label-md whitespace-nowrap shrink-0"}">${label}</button>`;
      pills.innerHTML=pill("all",uiText("Все страны ({count})", {count: rtFiltered.length}),state.country==="all")+top.map(cc=>pill(cc,`${esc(deps.countryName(cc)||cc)} ${flag(cc)} (${counts[cc]||0})`,state.country===cc)).join("");
    }
    const jewel=sel("[data-vibe-jewel]");
    if(jewel){
      if(best){jewel.innerHTML=jewelHtml(best,deps);jewel.hidden=false;}
      else{jewel.innerHTML="";jewel.hidden=true;}
    }
    const box=sel("[data-vibe-films]");
    if(box){
      if(state.loading&&!rest.length&&!best){
        box.innerHTML=`<p class="font-body-sm text-body-sm text-text-muted p-3 rounded-xl bg-surface-panel">${uiText(series?"Загружаем сериалы…":"Загружаем фильмы…")}</p>`;
      }else if(!best){
        box.innerHTML=`<p class="font-body-sm text-body-sm text-text-muted p-3 rounded-xl bg-surface-panel">${uiText(series?"Нет сериалов для выбранного настроения. Выберите другую страну или настроение.":"Нет фильмов для выбранного настроения. Выберите другую страну или настроение.")}</p>`;
      }else{
        const films=deps.sortCollectionFilms(rest,state.sort).slice(0,state.shown);
        box.innerHTML=state.view==="grid"?deps.moodFilmGrid(films,"vibe"):films.map(f=>filmCardHtml(f,deps)).join("");
      }
    }
    const more=sel("[data-vibe-more]");
    if(more){
      const left=rest.length-state.shown;
      more.hidden=left<=0&&state.page>=state.totalPages;
      const label=sel("[data-vibe-more-label]");
      if(label)label.textContent=left>0?uiText("Показать ещё {count} {unit}", {count: left, unit: titleUnit(left,["фильм","фильма","фильмов"])}):state.page<state.totalPages?uiText(series?"Загрузить ещё сериалы":"Загрузить ещё фильмы"):uiText(series?"Больше сериалов нет":"Больше фильмов нет");
    }
    if(deps?.refreshFilm)deps.refreshFilm();
  }
  function stopSpin(root){
    const wasSpinning=state.spinning;
    state.spinToken++;cancelAnimationFrame(state.spinFrame);state.spinning=false;state.skipSpin=false;
    const button=activeElement(root,"[data-vibe-spin]"),label=activeElement(root,"[data-vibe-launch-label]"),skip=activeElement(root,"[data-vibe-skip]");
    if(button)button.disabled=false;
    if(label)label.textContent=launchTitle();
    if(skip)skip.hidden=true;
    if(wasSpinning&&typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();
  }
    async function loadMood(root,deps,targetCount=20,retryDetails=false){
    const token=++state.token,key=state.mood;
    state.loading=true;renderFilms(root,deps);
    const error=activeElement(root,"[data-vibe-error]"),retry=activeElement(root,"[data-vibe-retry]");if(error){error.hidden=true;error.textContent="";}if(retry)retry.hidden=true;
    const showLoadError=message=>{
      if(error){error.textContent=message;error.hidden=false;}
      if(retry)retry.hidden=false;
    };
    const loadFailure=series?"Не удалось загрузить сериалы. Попробуйте ещё раз.":"Не удалось загрузить фильмы. Попробуйте ещё раз.";
    if(!deps.hasKey()){state.loading=false;renderFilms(root,deps);if(error){error.textContent=uiText("Добавьте ключ TMDB на экране «Глобус», чтобы загружать подборки.");error.hidden=false;}return;}
    const mix=a=>{const r=[...a];for(let i=r.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[r[i],r[j]]=[r[j],r[i]];}return r;};
    try{
      const mood=currentMood();

      const toFilm=(f,d,origin)=>{
        const cc=deps.series?origin:(d&&d.countries||[]).find(c=>mood.countries.includes(c))||(d&&d.countries||[])[0]||origin;
        return {...f,title:d?.title||f.title,overview:d?.overview||f.overview,_cc:cc,runtime:d?.runtime||0,detail:d};
      };

      // Retry only unresolved details, preserving successful entries.
      if(retryDetails&&state.pendingDetails.size){
        const pending=[...state.pendingDetails.values()];
        const updates=[];

        await mapLimit(pending,4,async item=>{
          try{
            updates.push({item,detail:await deps.details(item.film.id)});
          }catch(error){
            if(error?.code==="CATALOG_RESTRICTED"){
              updates.push({item,restricted:true});
            }
          }
        });

        if(token!==state.token||key!==state.mood)return;

        for(const update of updates){
          const {film,cc}=update.item;
          state.pendingDetails.delete(film.id);

          state.films=state.films.filter(f=>f.id!==film.id);

          if(!update.restricted){
            const restored=toFilm(film,update.detail||null,cc);
            if(deps.series||restored.runtime>0){
              state.films.push(restored);
            }
          }
        }

        renderFilms(root,deps);
      }

      let recoveryEnd=state.page;

      // Restore only unavailable countries.
      // Keep all successful catalogue entries and queued pages.
      if(retryDetails&&state.jobs&&state.pendingDiscovery.size){
        const pending=[...state.pendingDiscovery.entries()];

        const restored=await Promise.allSettled(
          pending.map(([cc,params])=>deps.api({...params,page:1}))
        );

        if(token!==state.token||key!==state.mood)return;

        const firstJobs=[],laterJobs=[];

        restored.forEach((result,i)=>{
          if(result.status!=="fulfilled")return;

          const [cc,params]=pending[i];
          const pages=Math.min(result.value.total_pages||1,4);

          state.pendingDiscovery.delete(cc);

          firstJobs.push({
            cc,params,page:1,data:result.value
          });

          for(let p=2;p<=pages;p++){
            laterJobs.push({cc,params,page:p,data:null});
          }
        });

        state.jobs.splice(state.page,0,...firstJobs);
        state.jobs.push(...laterJobs);

        state.totalPages=state.jobs.length;
        recoveryEnd=state.page+firstJobs.length;
      }

      if(!state.jobs){
        const filters = await window.KGMoodVibeAdditions.discoverFilters(mood, deps.searchKeywords, deps.series);
        if(token!==state.token||key!==state.mood)return;
        const base=cc=>({with_origin_country:cc,...filters,"vote_count.gte":30,"vote_average.gte":5.5,sort_by:"popularity.desc",include_adult:"false"});
        const firsts=await Promise.allSettled(mood.countries.map(cc=>deps.api({...base(cc),page:1})));
        if(token!==state.token||key!==state.mood)return;
        const jobs=[];
        state.pendingDiscovery.clear();

        firsts.forEach((r,i)=>{
          if(r.status!=="fulfilled"){
            const cc=mood.countries[i];
            state.pendingDiscovery.set(cc,base(cc));
            return;
          }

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
      while(state.page<state.jobs.length
          &&(state.page<recoveryEnd||filtered().length<targetCount)){
        const job=state.jobs[state.page];
        const result=job.data||await deps.api({...job.params,page:job.page});
        if(token!==state.token||key!==state.mood)return;
        job.data=null;
        const candidates=(result.results||[]).filter(f=>f.poster_path&&(!deps.series||f.origin_country?.includes(job.cc))&&!state.films.some(item=>item.id===f.id)&&!state.pendingDetails.has(f.id));
        const details=[],retryableIds=new Set();
        await mapLimit(candidates,4,async f=>{
          try{
            details.push([f.id,await deps.details(f.id)]);
          }catch(error){
            detailFailures++;
            const restricted=error?.code==="CATALOG_RESTRICTED";
            if(!restricted)retryableIds.add(f.id);
            details.push([f.id,restricted?false:null]);
          }
        });
        if(token!==state.token||key!==state.mood)return;
        attempted+=candidates.length;
        const byId=new Map(details);

        for(const f of candidates){
          if(retryableIds.has(f.id)){
            state.pendingDetails.set(f.id,{film:f,cc:job.cc});
          }
        }

        state.films.push(...candidates
          .filter(f=>byId.get(f.id)!==false)
          .map(f=>toFilm(f,byId.get(f.id)||null,job.cc))
          .filter(f=>deps.series||f.runtime>0));
        state.page++;
        renderFilms(root,deps);
      }
      state.loadedKey=key;

      if(state.pendingDiscovery.size){
        showLoadError(uiText(loadFailure));
        return;
      }

      if(state.pendingDetails.size){
        showLoadError(uiText(series?loadFailure:"Не удалось получить хронометраж из TMDB. Проверьте API-ключ и подключение."));
        return;
      }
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
  async function launch(root,deps){
    if(state.spinning)return;
    deps.closeFilm("mood");
    const error=activeElement(root,"[data-vibe-error]"),pool=filtered("roulette");
    if(error&&!state.pendingDetails.size&&!state.pendingDiscovery.size){
      error.hidden=true;error.textContent="";
    }
    if(state.loading){state.autoSpin=state.mood;if(error){error.textContent=uiText("Подборка загружается — рулетка запустится сама.");error.hidden=false;}return;}
    if(!pool.length){if(error){error.textContent=uiText(series?"В выбранном настроении нет сериалов с такой длительностью серии.":"В выбранном настроении и хронометраже фильмов не нашлось. Выберите другой хронометраж.");error.hidden=false;}return;}
    const moodId=state.mood,film=pool[Math.floor(Math.random()*pool.length)],winnerDetailId=`mood-roulette-winner-detail-v${moodId}`;
    const token=++state.spinToken,winnerIndex=26,others=pool.filter(item=>item.id!==film.id),sequence=[];
    const showWinner = () => {
      refreshVibeCollection();
      window.playFilmFoundSound?.();
      deps.openFilm({...film,_kgRelatedPool:pool},"mood",winnerDetailId);
    };
    for(let i=0;i<winnerIndex;i++)sequence.push(others.length?others[Math.floor(Math.random()*others.length)]:film);
    sequence.push(film);
    for(let i=0;i<6;i++)sequence.push(others.length?others[Math.floor(Math.random()*others.length)]:film);
    const panel=activeElement(root,"[data-vibe-result]");
    state.spinning=true;state.skipSpin=false;
    const launchButton=activeElement(root,"[data-vibe-spin]"),launchLabel=activeElement(root,"[data-vibe-launch-label]");
    if(launchButton)launchButton.disabled=true;
    if(launchLabel)launchLabel.textContent=uiText("Плёнка крутится…");
    if(!panel){state.spinning=false;return;}
    panel.innerHTML=`<div class="relative overflow-hidden rounded-2xl bg-surface-panel p-4 shadow-xl"><div class="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-cinema-amber-glow blur-3xl pointer-events-none"></div><h2 class="relative font-headline-sm text-headline-sm text-primary mb-3">${uiText("Кинорулетка настроения")}</h2>${window.KGCinemaReel.render({content:sequence.map(item=>`<div class="kgr-cell">${item.poster_path?`<img alt="${esc(item.title||item.original_title)}" draggable="false" src="${poster(item.poster_path)}">`:`<div class="nop">${esc(item.title||item.original_title)}</div>`}<span class="yr">${(item.release_date||"").slice(0,4)}</span></div>`).join(""),frameAttr:"data-vibe-reel-frame"})}<div class="flex items-center justify-between px-1"><span data-vibe-frame-counter class="font-mono text-micro-caption text-primary-fixed font-semibold tracking-wide">${uiText("Кадр {current} / {total}", {current: "--", total: String(pool.length).padStart(2,"0")})}</span><button type="button" data-vibe-skip class="font-micro-caption text-micro-caption text-text-muted hover:text-primary underline">${uiText("Пропустить")}</button></div><div id="${winnerDetailId}"></div></div>`;
    if(window.KGCinemaReel?.isProjectionMode?.()){
      scrollToMoodResult(panel,moodId,"center");if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const landed=await window.KGCinemaReel.spinProjectionTrack(panel,sequence,film,{reducedMotion:prefersReducedMotion()||!others.length,cancelled:()=>token!==state.spinToken||!panel.isConnected,shouldSkip:()=>state.skipSpin,meta:{country:film._cc||"КИНОПОИСК"},onFrame:(_f,index,total)=>{const c=activeElement(root,"[data-vibe-frame-counter]");if(c)c.textContent=uiText("Кадр")+" "+String(index+1).padStart(2,"0")+" / "+String(total).padStart(2,"0");}});
      if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();if(!landed||token!==state.spinToken||!panel.isConnected){state.spinning=false;if(launchButton)launchButton.disabled=false;return;}
      state.spinning=false;state.skipSpin=false;const c=activeElement(root,"[data-vibe-frame-counter]");if(c)c.textContent=uiText(series?"Сериал":"Фильм")+" "+String(pool.indexOf(film)+1).padStart(2,"0")+" / "+String(pool.length).padStart(2,"0");
      if(launchButton)launchButton.disabled=false;if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз");
      const skip=activeElement(root,"[data-vibe-skip]");if(skip)skip.hidden=true;showWinner();
      return;
    }
    if(window.KGCinemaReel?.isCassetteMode?.()){
      scrollToMoodResult(panel,moodId,"center");if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const onOpen=f=>deps.openFilm({...f,_kgRelatedPool:pool},"mood",winnerDetailId);
      const landed=await window.KGCinemaReel.spinCassetteDeck(panel,pool,sequence,film,{reducedMotion:prefersReducedMotion()||!others.length,cancelled:()=>token!==state.spinToken||!panel.isConnected,shouldSkip:()=>state.skipSpin,onOpen,onFrame:(_f,index,total)=>{const c=activeElement(root,"[data-vibe-frame-counter]");if(c)c.textContent=uiText(series?"Сериал":"Фильм")+" "+String(index+1).padStart(2,"0")+" / "+String(total).padStart(2,"0");}});
      if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();if(!landed||token!==state.spinToken||!panel.isConnected){state.spinning=false;if(launchButton)launchButton.disabled=false;return;}
      state.spinning=false;state.skipSpin=false;const c=activeElement(root,"[data-vibe-frame-counter]");if(c)c.textContent=uiText(series?"Сериал":"Фильм")+" "+String(pool.indexOf(film)+1).padStart(2,"0")+" / "+String(pool.length).padStart(2,"0");
      if(launchButton)launchButton.disabled=false;if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз");
      const skip=activeElement(root,"[data-vibe-skip]");if(skip)skip.hidden=true;showWinner();
      return;
    }
    if(window.KGCinemaReel?.isTicketMode?.()){
      scrollToMoodResult(panel,moodId,"center");
      if(typeof window.startFilmReelSound==="function")window.startFilmReelSound();
      const landed=await window.KGCinemaReel.animateTicketDeck(panel,sequence,film,{duration:4600,reducedMotion:prefersReducedMotion()||!others.length,meta:{country:film._cc||"КИНОПОИСК"},cancelled:()=>token!==state.spinToken||!panel.isConnected,shouldSkip:()=>state.skipSpin,onFrame:(_candidate,index,total)=>{const c=activeElement(root,"[data-vibe-frame-counter]");if(c)c.textContent="Билет "+String(index+1).padStart(2,"0")+" / "+String(total).padStart(2,"0");}});
      if(typeof window.stopFilmReelSound==="function")window.stopFilmReelSound();
      if(!landed||token!==state.spinToken||!panel.isConnected){state.spinning=false;if(launchButton)launchButton.disabled=false;return;}
      window.KGCinemaReel.presentTicket(panel,film,{country:film._cc||"КИНОПОИСК"});state.spinning=false;state.skipSpin=false;
      const c=activeElement(root,"[data-vibe-frame-counter]");if(c)c.textContent="Билет "+String(pool.indexOf(film)+1).padStart(2,"0")+" / "+String(pool.length).padStart(2,"0");
      if(launchButton)launchButton.disabled=false;if(launchLabel)launchLabel.textContent=uiText("Крутить ещё раз");
      const skip=activeElement(root,"[data-vibe-skip]");if(skip)skip.hidden=true;
      showWinner();
      return;
    }
    const run=panel.querySelector(".kgr-run"),cells=[...run.children],viewport=panel.querySelector(".kgr-win"),frame=panel.querySelector("[data-vibe-reel-frame]"),skip=panel.querySelector("[data-vibe-skip]");
    const offsetFor=index=>reelPadding+index*reelStep+reelCellWidth/2-viewport.clientWidth/2;
    const start=offsetFor(0),finish=offsetFor(winnerIndex),total=pool.length;
    const complete=()=>{
      if(token!==state.spinToken||!panel.isConnected)return;
      window.KGCinemaReel?.presentTicket(panel,film,{country:film._cc||"КИНОПОИСК"});
      window.KGCinemaReel?.updateIMAX(panel.querySelector(".kg-imax-stage"),film,{country:film._cc||"КИНОПОИСК",state:"ФИЛЬМ В КАДРЕ"});
      state.spinning=false;state.skipSpin=false;
      cells.forEach((cell,index)=>{cell.classList.remove("spin");cell.classList.toggle("chosen",index===winnerIndex);});
      run.style.transform=`translateX(${-finish}px)`;
      panel.querySelector("[data-vibe-frame-counter]").textContent=uiText("Кадр {current} / {total}", {current: String(pool.indexOf(film)+1).padStart(2,"0"), total: String(total).padStart(2,"0")});
      if(launchButton)launchButton.disabled=false;
      if(launchLabel)launchLabel.textContent=`Крутить ещё раз`;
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
  function closeVibe(root,deps){
    stopSpin(root);state.token++;state.loading=false;state.autoSpin=null;
    state.pendingDetails.clear();
    state.pendingDiscovery.clear();
    deps.closeFilm("mood");
    if(host){host.remove();host=null;}
    vibeDependencies=null;
    renderedCollectionKey=null;
    [...root.children].forEach(el=>{if(el.dataset.vibeHidden){el.style.display=el.dataset.vibeHidden==="-"?"":el.dataset.vibeHidden;delete el.dataset.vibeHidden;}});
  }
  function openMood(id,root,deps){
    series=deps.series;
    if(!moods().some(m=>m.id===id))return;
    vibeDependencies=deps;
    renderedCollectionKey=null;
    if(!host||!host.isConnected){
      [...root.children].forEach(el=>{el.dataset.vibeHidden=el.style.display||"-";el.style.display="none";});
      host=document.createElement("div");host.id="mood-vibe-root";host.innerHTML="";
      host.addEventListener("click",e=>{handleClick(e,root,deps);});
      root.appendChild(host);
    }
    stopSpin(root);deps.closeFilm("mood");
    state.pendingDetails.clear();
    state.pendingDiscovery.clear();
    state.mood=id;state.runtime=getRuntime();state.country="all";state.films=[];state.shown=4;state.loadedKey="";state.page=0;state.totalPages=0;state.jobs=null;state.loading=false;state.autoSpin=null;
    state.sort="rating";
    host.innerHTML=`<style>#mood-vibe-root [hidden]{display:none!important}</style>`+detailHtml(currentMood(),deps);
    window.scrollTo({top:0});
    loadMood(host,deps);renderFilms(host,deps);
  }
  function handleClick(e,root,deps){
    const sort=e.target.closest("[data-kg-film-sort]");
    if(sort){
      if(state.sort===sort.dataset.kgFilmSort)return;
      if(host.querySelector("[data-vibe-films] [data-selected-film]"))deps.closeFilm("mood");
      state.sort=sort.dataset.kgFilmSort;
      deps.syncFilmSort(host,state.sort);
      renderFilms(host,deps);
      return;
    }
    const layout=e.target.closest('[data-kg-layout="vibe-films"]');
    if(layout){
      if(state.view===layout.dataset.mode)return;
      if(host.querySelector("[data-vibe-films] [data-selected-film]"))deps.closeFilm("mood");
      state.view=layout.dataset.mode;
      deps.syncLayout(host,state.view,"vibe-films");
      renderFilms(host,deps);
      return;
    }
    if(e.target.closest("[data-vibe-all]")){closeVibe(root,deps);window.scrollTo({top:0});return;}
    if(e.target.closest('[data-act="close-film"]')){
      deps.closeFilm("mood",true);
      requestAnimationFrame(refreshVibeCollection);
      return;
    }
    const goto=e.target.closest("[data-vibe-goto]");
    if(goto){openMood(goto.dataset.vibeGoto,root,deps);return;}
    const country=e.target.closest("[data-vibe-country]");
    if(country){
      stopSpin(host);deps.closeFilm("mood");
      activeElement(host,"[data-vibe-result]")?.replaceChildren();
      state.country=country.dataset.vibeCountry;state.shown=4;
      renderFilms(host,deps);
      if(!filtered().length&&!state.loading&&state.page<state.totalPages)loadMood(host,deps);
      return;
    }
    if(e.target.closest("[data-vibe-spin]")){audio();launch(host,deps);return;}
    if(e.target.closest("[data-vibe-skip]")){state.skipSpin=true;return;}
    if(e.target.closest("[data-vibe-retry]")){
      if(!state.loading&&!state.spinning)loadMood(host,deps,20,true);
      return;
    }
    if(e.target.closest("[data-vibe-more]")){
      state.shown+=4;
      if(split().rest.length<state.shown&&state.page<state.totalPages)loadMood(host,deps,state.shown+1);
      else renderFilms(host,deps);
      return;
    }
    const film=e.target.closest("[data-vibe-film]");
    if(film){
      const item=state.films.find(f=>String(f.id)===film.dataset.vibeFilm);
      if(item){
        const top=film.getBoundingClientRect().top;
        deps.openFilm({...item,_kgRelatedPool:filtered()},"mood",film.dataset.detailTarget,{opener:film});
        const fix=()=>{if(film.isConnected){const d=film.getBoundingClientRect().top-top;if(Math.abs(d)>1)window.scrollBy(0,d);}};
        fix();requestAnimationFrame(fix);
      }
    }
  }
  function stop(){if(host)stopSpin(host);}
  let bound=null;
  function init(root,deps){
    if(bound===root)return;
    bound=root;
    root.addEventListener("click",e=>{
      const pick=e.target.closest("[data-mood-select]");
      if(!pick||!pick.dataset.moodId||(host&&host.contains(pick)))return;
      e.stopImmediatePropagation();e.preventDefault();
      openMood(pick.dataset.moodId,root,deps);
    },true);
  }
  function reset(root,deps){if(host&&host.isConnected)closeVibe(root,deps);}
  function back(root,deps){
    if(!host?.isConnected)return false;
    closeVibe(root,deps);window.scrollTo({top:0});return true;
  }
  window.addEventListener("kg:viewing-preferences-changed",event=>{
    if(event.detail?.scope==="collections"){
      refreshVibeCollection();
    }
  });

  document.addEventListener("kg:watched-change",()=>{
    if(window.KGViewingPreferences?.get("collections")){
      requestAnimationFrame(refreshVibeCollection);
    }
  });

  document.addEventListener("close",event=>{
    if(event.target?.tagName==="DIALOG"){
      requestAnimationFrame(refreshVibeCollection);
    }
  },true);

  window.KGMoodVibePage={init,reset,stop,back};
})();

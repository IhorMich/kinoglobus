/* Personal calendar subscriptions shared by film, series and episode cards. */
(() => {
  const storageKey = "kg.releaseFollows.v1";
  const changeEvent = "kg:release-follows-change";
  const alerts = window.KGReleaseAlerts;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
  const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${
    {calendar:"M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z",
      bell:"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0",
      back:"m14 6-6 6 6 6",check:"m5 12 4 4L19 6"}[name]
  }"/></svg>`;
  const titleFor = {movie:"Следить за премьерой",series:"Следить за сериалом",episode:"Следить за серией"};
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : "";
  const today = () => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth()+1, now.getDate()].map(v => String(v).padStart(2,"0")).join("-");
  };
  const dateText = value => new Date(value+"T12:00:00").toLocaleDateString(interfaceLanguage,{day:"numeric",month:"long"});
  let lastRefresh = 0, toast, toastTimer;

  function subscriptions() {
    try {
      const data = JSON.parse(localStorage.getItem(storageKey) || "{}");
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch { return {}; }
  }

  function save(items, synchronize=true) {
    localStorage.setItem(storageKey, JSON.stringify(items));
    document.dispatchEvent(new Event(changeEvent));
    if (synchronize) alerts.synchronize(Object.values(items)).catch(()=>{});
  }

  function episodeEntry(episode, season) {
    if (!episode || !Number.isInteger(season) || !Number.isInteger(episode.episode_number)) return null;
    const date = day(episode.air_date);
    const metadata = episode.releaseMetadata;
    const verified = metadata &&
      metadata.date === date &&
      window.KGReminderOptions?.hasExactTime(metadata);

    return {season, number:episode.episode_number,
      title:episode.name || "", date,
      still:episode.still_path || "",
      runtime:episode.runtime || 0,
      ...(Object.prototype.hasOwnProperty.call(
          episode,"releaseMetadata"
        )
        ? {releaseMetadata:verified ? {...metadata} : null}
        : {})
    };
  }

  function validatedMetadata(date, metadata) {
    return metadata &&
      metadata.date === date &&
      window.KGReminderOptions?.hasExactTime(metadata)
        ? {...metadata}
        : null;
  }

  function mergeReleaseMetadata(previous, incoming) {
    const merged = {...previous,...incoming};

    if (
      Object.prototype.hasOwnProperty.call(
        incoming,"releaseMetadata"
      )
    ) {
      merged.releaseMetadata = validatedMetadata(
        merged.date,incoming.releaseMetadata
      );
    } else {
      const valid = validatedMetadata(
        merged.date,previous?.releaseMetadata
      );

      if (valid) {
        merged.releaseMetadata = valid;
      } else {
        delete merged.releaseMetadata;
      }
    }

    return merged;
  }

  function seriesDates(series) {
    const next = episodeEntry(series.next_episode_to_air, series.next_episode_to_air?.season_number);
    const rows = (series._seriesEpisodes || []).map(episode => episodeEntry(episode, series._seriesSeason)).filter(Boolean);
    if (next) rows.push(next);
    return [...new Map(rows.map(item => [`${item.season}:${item.number}`,item])).values()]
      .filter(item => item.date >= today());
  }

  function entryFor(film, episode, season) {
    const id = Number(film?.id);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const series = window.KGSeries?.isSeriesId(id);
    if (episode && !series) return null;
    const rawId = series ? window.KGSeries.rawId(id) : id;
    const title = film.title || film.name || "";
    const art = {genres:(film.genres || []).map(g=>typeof g === "string" ? g : g?.name).filter(Boolean).slice(0,2),
      original:film.originalTitle || film.original_title || "",poster:film.posterPath || film.poster_path || "",backdrop:film.backdrop_path || "",
      service:film.networks?.[0]?.name || ""};
    if (episode) {
      const details = episodeEntry(episode, season);
      return details && {key:`episode:${rawId}:${season}:${details.number}`,kind:"episode",id:rawId,title,...art,
        episodeTitle:details.title,season,number:details.number,date:details.date,still:details.still,runtime:details.runtime,
        ...(Object.prototype.hasOwnProperty.call(
          details,"releaseMetadata"
        )
          ? {releaseMetadata:details.releaseMetadata}
          : {})};
    }
    if (series) return {key:`series:${rawId}`,kind:"series",id:rawId,title,...art,dates:seriesDates(film),season:film.next_episode_to_air?.season_number || film._seriesSeason,episodeCount:film.number_of_episodes,ended:["Ended","Canceled"].includes(film.status)};
    const date = day(film.release || film.release_date);
    const metadata = film.releaseMetadata;

    return {
      key:`movie:${id}`,kind:"movie",id,title,...art,date,
      releaseStatus:film.status || "",
      ...(Object.prototype.hasOwnProperty.call(
          film,"releaseMetadata"
        )
        ? {releaseMetadata:validatedMetadata(date,metadata)}
        : {})
    };
  }

  function canFollow(item, now = Date.now()) {
    if (!item || !Number.isFinite(now)) return false;

    const local = new Date(now);
    const date = [
      local.getFullYear(),
      local.getMonth()+1,
      local.getDate()
    ].map((v,i)=>String(v).padStart(i?2:4,"0")).join("-");

    const future = row => {
      if (!row?.date ||
          !window.KGReminderTime?.parseDate(row.date)) {
        return false;
      }

      const meta = row.releaseMetadata;

      if (meta?.date === row.date &&
          window.KGReminderOptions?.hasExactTime(meta)) {
        return meta.at > now;
      }

      if (row.date < date) return false;

      return true;
    };

    if (item.kind === "movie") {
      if (item.date && !future(item)) return false;
      if (item.releaseStatus === "Released" &&
          (!item.date || item.date <= date)) return false;
      return true;
    }

    if (item.kind === "episode") {
      return future(item);
    }

    if (item.kind === "series") {
      if ((item.dates || []).some(future)) return true;
      return !item.ended;
    }

    return false;
  }

  function buttonContent(button, active) {
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-haspopup", "dialog");
    const text = uiText(active ? "Отслеживаю" : button.dataset.followLabel);
    const compact = button.hasAttribute("data-follow-compact");
    button.innerHTML = icon("bell") + buttonLabel(text,compact);
    if (compact) button.title = text;
  }

  function buttonLabel(text,compact) {
    return `<span${compact ? ' class="sr-only"' : ""}>${esc(text)}</span>`;
  }

  function button(film, episode, season, iconOnly=false) {
    const item = entryFor(film, episode, season);
    if (!item || !canFollow(item)) return "";
    const active = !!subscriptions()[item.key];
    const initialLabel = titleFor[item.kind];
    const text = uiText(active ? "Отслеживаю" : initialLabel);
    const compact = iconOnly || item.kind === "series";
    return `<button type="button" class="kg-release-follow" data-kg-follow="${item.key}"
      data-follow-item="${esc(JSON.stringify(item))}" data-follow-label="${esc(initialLabel)}" aria-pressed="${active}" aria-haspopup="dialog"${compact ? ` title="${esc(text)}" data-follow-compact` : ""}>${icon("bell")}${buttonLabel(text,compact)}</button>`;
  }

  function syncButtons() {
    const items = subscriptions();
    document.querySelectorAll("[data-kg-follow]").forEach(button => {
      const active = !!items[button.dataset.kgFollow];
      if (button.getAttribute("aria-pressed") !== String(active)) buttonContent(button, active);
    });
  }

  function remember(item) {
    if (!item) return;
    const items = subscriptions(), previous = items[item.key];
    if (!previous || (item.followedAt && previous.followedAt !== item.followedAt)) return;
    if (item.kind === "series") {
      const {seasonSnapshot, ...data} = item;
      const earlier = (previous.dates || []).filter(e => e.date >= today() && e.season !== seasonSnapshot);
      item = {...data, dates:[...new Map([...earlier,...data.dates].map(e => [`${e.season}:${e.number}`,e])).values()]};
      item.dates.sort((a,b) => a.date.localeCompare(b.date));
    }
    const updated = {
      ...mergeReleaseMetadata(previous,item),
      settings:previous.settings,
      trailerSince:previous.trailerSince,
      trailer:previous.trailer
    };
    if (JSON.stringify(updated) !== JSON.stringify(previous)) {
      items[item.key] = updated;
      try { save(items); } catch {}
    }
  }

  function observe(film, episode, season) {
    const item = entryFor(film,episode,season);
    if (item?.kind === "series" && film._seriesEpisodeStatus === "ready") item.seasonSnapshot = film._seriesSeason;
    remember(item);
  }

  function upcoming() {
    const dates = calendarItems().flatMap(item => item.kind === "series"
      ? (item.dates || []).map(episode => ({...episode,title:item.title,episodeTitle:episode.title}))
      : [item]);
    const next = dates.filter(item => item.date >= today()).sort((a,b) => a.date.localeCompare(b.date))[0];
    return next ? `${dateText(next.date)} · ${next.title}${next.episodeTitle ? " · "+next.episodeTitle : next.number ? " · "+uiText("Эпизод {episode}",{episode:next.number}) : ""}` : "";
  }

  async function refresh() {
    if (!apiKey || !window.KGSeries || Date.now()-lastRefresh < 3600000) return;
    const pending = Object.values(subscriptions());
    if (!pending.length) return;
    lastRefresh = Date.now();
    await Promise.all(Array.from({length:Math.min(pending.length,3)}, async () => {
      for (let item; (item = pending.shift());) {
        try {
          if (item.kind === "movie") {
            const film = await requestTmdb(`movie/${item.id}`,{language:filmLocale});
            const date = day(film.release_date);

            remember({
              ...item,date,
              releaseMetadata:validatedMetadata(
                date,film.releaseMetadata
              ),
              poster:film.poster_path || item.poster,
              backdrop:film.backdrop_path || item.backdrop
            });
          } else if (item.kind === "episode") {
            const episode = await requestTmdb(`tv/${item.id}/season/${item.season}/episode/${item.number}`,{language:filmLocale});
            const date = day(episode.air_date);

            remember({
              ...item,
              episodeTitle:episode.name || item.episodeTitle,
              date,
              releaseMetadata:validatedMetadata(
                date,episode.releaseMetadata
              ),
              still:episode.still_path || item.still,
              runtime:episode.runtime || item.runtime
            });
          } else {
            const series = await requestTmdb(`tv/${item.id}`,{language:filmLocale});
            const next = series.next_episode_to_air;
            if (next?.season_number >= 0) {
              const season = await requestTmdb(`tv/${item.id}/season/${next.season_number}`,{language:filmLocale}).catch(()=>null);
              series._seriesSeason = next.season_number;
              series._seriesEpisodes = season?.episodes;
            }
            remember({...item,dates:seriesDates(series),poster:series.poster_path || item.poster,backdrop:series.backdrop_path || item.backdrop,service:series.networks?.[0]?.name || item.service,ended:["Ended","Canceled"].includes(series.status),
              seasonSnapshot:series._seriesEpisodes?series._seriesSeason:undefined});
          }
        } catch {}
        if(item.settings?.trailers) await checkTrailer(item.key);
      }
    }));
  }

  function message(text, button, undo) {
    clearTimeout(toastTimer);
    toast?.remove();
    toast = document.createElement("div");
    toast.className = "kg-release-toast";
    const status = document.createElement("span");
    status.setAttribute("role","status");
    toast.append(status);
    const notification = toast;
    if (undo) {
      const action = document.createElement("button");
      action.type = "button";
      action.textContent = uiText("Отменить");
      action.addEventListener("click",() => { notification.remove(); undo(); });
      toast.append(action);
    }
    (button.closest("dialog[open]") || document.body).append(toast);
    status.textContent = uiText(text);
    toastTimer = setTimeout(() => notification.remove(),6000);
  }

  function remove(item) {
    const items = subscriptions();
    if (items[item.key]?.followedAt !== item.followedAt) return;
    delete items[item.key];
    save(items);
  }

  function calendarShortcut() {
    const name = esc(uiText("Открыть календарь"));
    return `<button type="button" data-release-action="calendar" class="kg-release-follow kg-release-calendar-shortcut"
      aria-label="${name}" title="${name}" aria-haspopup="dialog">${icon("calendar")}</button>`;
  }

  function openCalendar(date, opener) {
    window.KGPersonalCalendar.open(date, {opener});
  }

  function subscriptionItems() {
    return Object.values(subscriptions());
  }

  function calendarItems() {
    return subscriptionItems().filter(item=>{
      const options = alerts.settings(item);
      return options.includeCalendar && (
        options.releases ||
        (item.kind === "episode" && item.keepCalendarWithoutAlerts === true)
      );
    });
  }

  const current = key => subscriptions()[key];
  const filmFor = item => item.kind === "movie"
    ? {id:item.id,title:item.title,adult:false,poster_path:item.poster,release_date:item.date}
    : window.KGSeries.normalize({id:item.id,name:item.title,adult:false,poster_path:item.poster,backdrop_path:item.backdrop});

  async function applySettings(item, options, bookmark) {
    const items = subscriptions(), previous = items[item.key];
    const now = Date.now();
    options = {...options};

    const hasReminder = value =>
      Object.prototype.hasOwnProperty.call(
        value || {}, "reminder"
      );

    if (!hasReminder(options)) {
      if (hasReminder(previous?.settings)) {
        options.reminder = previous.settings.reminder;
      } else if (!previous) {
        options.reminder = null;
      }
    }

    if (hasReminder(options) && options.reminder !== null) {
      const reminder = options.reminder;
      const engine = window.KGReminderTime;

      if (
        reminder?.mode === "date-relative" &&
        [0,1,7].includes(reminder.daysBefore) &&
        engine?.parseTime(reminder.time)
      ) {
        options.reminder = {
          mode:"date-relative",
          daysBefore:reminder.daysBefore,
          time:reminder.time
        };
      } else if (
        reminder?.mode === "exact-relative" &&
        [0,15,60,120,1440,10080].includes(reminder.minutesBefore)
      ) {
        options.reminder = {
          mode:"exact-relative",
          minutesBefore:reminder.minutesBefore
        };
      } else {
        throw new Error("Invalid reminder preference");
      }
    }

    const effective = mergeReleaseMetadata(
      previous,item
    );

    if (
      options.releases &&
      options.reminder?.mode === "exact-relative"
    ) {
      const rows = effective.kind === "series"
        ? effective.dates || [] : [effective];

      const future = rows.filter(row => row.date >= today());

      const unchanged = JSON.stringify(options.reminder) ===
        JSON.stringify(previous?.settings?.reminder);

      if (
        !unchanged &&
        (!future.length || !future.every(row =>
          alerts.releaseMetadata(row).precision === "exact"
        ))
      ) {
        throw new Error("Exact release time unavailable");
      }
    }

    const updated = {...effective,settings:options,followedAt:previous?.followedAt || now,
      trailerSince:options.trailers ? (previous?.settings?.trailers ? previous.trailerSince || now : now) : null,
      trailer:options.trailers && previous?.settings?.trailers ? previous.trailer : null};
    items[item.key] = updated;
    save(items);
    const film = filmFor(updated);
    let bookmarkFailed = false, notificationsDisabled = false;
    if (bookmark && !window.kgIsBookmarked(film.id)) {
      try { bookmarkFailed = !await window.kgToggleBookmark(film.id,film); } catch { bookmarkFailed = true; }
    }
    if (alerts.native() && (options.trailers || alerts.events(updated).some(event=>event.at > now))) {
      try {
        const permission = await alerts.native().enable();
        notificationsDisabled = !permission?.enabled;
        await alerts.synchronize(Object.values(subscriptions()),true);
      } catch { notificationsDisabled = true; }
    }
    return {previous,updated,bookmarkFailed,notificationsDisabled};
  }

  function calendarReminderLead(show, episode) {
    const item = entryFor(show,episode,episode.season_number);
    const previous = item && current(item.key);
    return previous ? alerts.settings(previous).lead : 15;
  }

  function calendarReminderState(show, episode) {
    const item = entryFor(show,episode,episode.season_number);
    if (!item || item.kind !== "episode") return {active:false,lead:15};
    const items = subscriptions();
    const previous = items[item.key];
    const series = items[`series:${item.id}`];
    const inherited = series?.settings && alerts.settings(series).releases &&
      (series.dates || []).some(row=>row.season===item.season && row.number===item.number);
    if (previous?.settings) {
      const opts = alerts.settings(previous);
      return {
        active:!!opts.releases,
        lead:opts.lead,
        ...(Object.prototype.hasOwnProperty.call(previous.settings,"reminder")
          ? {reminder:previous.settings.reminder}
          : {})
      };
    }
    if (inherited) return {
      active:true,
      lead:alerts.settings(series).lead,
      ...(Object.prototype.hasOwnProperty.call(series.settings,"reminder")
        ? {reminder:series.settings.reminder}
        : {})
    };
    return {active:false,lead:previous ? alerts.settings(previous).lead : 15};
  }

  async function disableCalendarReminder(show, episode) {
    const item = entryFor(show,episode,episode.season_number);
    if (!item || item.kind !== "episode") throw new Error("Invalid episode");
    if (!calendarReminderState(show,episode).active) return {notificationsDisabled:false};
    const items = subscriptions();
    const previous = items[item.key];
    const series = items[`series:${item.id}`];
    const preferences = alerts.settings(previous || series || item);
    items[item.key] = {...previous,...item,keepCalendarWithoutAlerts:true,settings:{...preferences,
        ...(Object.prototype.hasOwnProperty.call(
          (previous || series)?.settings || {}, "reminder"
        ) ? {reminder:(previous || series).settings.reminder} : {}),
        releases:false},
      followedAt:previous?.followedAt || Date.now()};
    save(items,false);
    const plugin = alerts.native();
    if (!plugin) return {notificationsDisabled:window.Capacitor?.getPlatform?.()==="android"};
    try {
      const result = await alerts.synchronize(Object.values(subscriptions()),true);
      return {notificationsDisabled:!result?.enabled};
    } catch { return {notificationsDisabled:true}; }
  }

  async function applyCalendarReminders(show, episodes, lead, skipElapsed=false) {
    const modern = lead !== null &&
      typeof lead === "object" &&
      !Array.isArray(lead);

    if (!Array.isArray(episodes) || !episodes.length ||
        (!modern && !alerts.leadOptions.includes(lead))) {
      throw new Error("Invalid calendar reminder");
    }

    let reminder = null;

    if (modern) {
      const engine = window.KGReminderTime;
      if (!engine) throw new Error("Reminder time engine unavailable");

      if (lead.mode === "date-relative" &&
          [0,1].includes(lead.daysBefore) &&
          engine.parseTime(lead.time)) {
        reminder = {
          mode:"date-relative",
          daysBefore:lead.daysBefore,
          time:lead.time
        };
      } else if (
        lead.mode === "exact-relative" &&
        [0,15,60,1440].includes(lead.minutesBefore)
      ) {
        reminder = {
          mode:"exact-relative",
          minutesBefore:lead.minutesBefore
        };
      } else {
        throw new Error("Invalid calendar reminder");
      }

      if (
        reminder.mode === "exact-relative" &&
        !episodes.every(episode =>
          alerts.releaseMetadata({
            date:day(episode.air_date),
            releaseMetadata:episode.releaseMetadata
          }).precision === "exact"
        )
      ) {
        throw new Error("Exact release time unavailable");
      }
    }

    const items = subscriptions();
    const now = Date.now();
    const updates = new Map();

    for (const episode of episodes) {
      const item = entryFor(show,episode,episode.season_number);
      if (!item || item.kind !== "episode") {
        throw new Error("Invalid episode");
      }

      const previous = items[item.key];
      const updated = {
        ...previous,...item,
        settings:{
          ...alerts.settings(previous || item),
          releases:true,
          includeCalendar:true,
          lead:modern
            ? (reminder.mode === "exact-relative"
              ? reminder.minutesBefore
              : reminder.daysBefore*1440)
            : lead,
          ...(modern ? {reminder:{...reminder}} : {})
        },
        followedAt:previous?.followedAt || now
      };

      if (modern) {
        if (!item.releaseMetadata) {
          delete updated.releaseMetadata;
        }
      } else if (previous?.settings?.reminder) {
        throw new Error("Modern reminder requires explicit time");
      }

      if (!alerts.events(updated,now).some(event=>event.at > now)) {
        if (skipElapsed) continue;
        throw new Error("No future reminder time");
      }

      updates.set(item.key,updated);
    }

    if (!updates.size) throw new Error("No future reminder time");

    for (const [key,item] of updates) items[key] = item;

    if (alerts.plannedEvents(Object.values(items),now).length > 250) {
      throw new Error("Too many release reminders");
    }

    save(items,false);

    const plugin = alerts.native();
    let notificationsDisabled =
      window.Capacitor?.getPlatform?.() === "android" && !plugin;

    if (plugin) {
      try {
        const permission = await plugin.enable();
        const result = await alerts.synchronize(Object.values(subscriptions()),true);
        notificationsDisabled = !permission?.enabled || !result?.enabled;
      } catch {
        notificationsDisabled = true;
      }
    }

    return {count:updates.size,notificationsDisabled};
  }

  async function checkTrailer(key) {
    const item = current(key);
    if (!item?.settings?.trailers) return null;
    try {
      const video = await alerts.checkTrailer(item);
      const items = subscriptions(), latest = items[key];
      if (!latest?.settings?.trailers || latest.trailerSince !== item.trailerSince) return null;
      if (!video || latest.trailer?.id === video.id) return latest.trailer;
      items[key] = {...latest,trailer:video};
      save(items);
      await alerts.native()?.trailer({id:video.id,title:item.title,body:uiText("Новый трейлер")}).catch(()=>{});
      return video;
    } catch { return item.trailer; }
  }

  document.addEventListener("click",async event => {
    const opener = event.target.closest("[data-kg-follow]");
    if (!opener) return;
    try {
      const draft = JSON.parse(opener.dataset.followItem);
      const item = current(draft.key);
      if (!canFollow(draft)) return;
      window.KGReleaseSettings.open(item || draft,opener,!!item);
    } catch { message("Не удалось сохранить подписку",opener); }
  });
  let notificationSequence = 0;

  async function openReleaseNotification(id) {
    if (typeof id !== "string" || id.length > 150) return false;

    const match = /^(movie|episode):([1-9][0-9]*)(?::([0-9]+):([1-9][0-9]*))?:([0-9]{4}-[0-9]{2}-[0-9]{2}):([0-9]+)(?::v2:([1-9][0-9]{0,15}))?$/.exec(id);

    if (!match) return false;

    const [,kind,raw,seasonValue,numberValue,date,leadValue,timestampValue] = match;

    if (timestampValue !== undefined) {
      const timestamp = Number(timestampValue);

      if (
        !Number.isSafeInteger(timestamp) ||
        timestamp <= 0 ||
        !Number.isFinite(new Date(timestamp).getTime())
      ) return false;
    }
    const rawId = Number(raw);
    const season = Number(seasonValue);
    const number = Number(numberValue);

    if (!Number.isSafeInteger(rawId) ||
        !alerts.leadOptions.includes(Number(leadValue))) return false;

    if (kind === "movie" && seasonValue !== undefined) return false;

    if (kind === "episode" &&
        (!Number.isSafeInteger(season) ||
         !Number.isSafeInteger(number) || number < 1)) return false;

    const items = subscriptions();
    const key = kind === "movie"
      ? `movie:${rawId}`
      : `episode:${rawId}:${season}:${number}`;

    const item = items[key];
    const series = kind === "episode" ? items[`series:${rawId}`] : null;

    if (!item && !series) return false;

    const token = ++notificationSequence;
    const fallback = () => {
      if (token === notificationSequence) openCalendar(date);
      return false;
    };

    try {
      if (!apiKey) return fallback();

      const film = await requestTmdb(
        `${kind === "movie" ? "movie" : "tv"}/${rawId}`,
        {language:filmLocale}
      );

      if (token !== notificationSequence) return false;
      const responseId = kind === "movie"
        ? Number(film?.id)
        : window.KGSeries.rawId(film?.id);
      if (responseId !== rawId || !movieCatalog.allows(film)) return false;

      if (kind === "movie") {
        await window.KGFilmCard.openDialog(film,document.activeElement);
        return true;
      }

      const show = window.KGSeries.normalize(film);
      const row = series?.dates?.find(
        e=>e.season===season && e.number===number
      );

      const episode = {
        season_number:season,
        episode_number:number,
        name:item?.episodeTitle || row?.title || "",
        air_date:item?.date || row?.date || date,
        still_path:item?.still || row?.still || "",
        runtime:item?.runtime || row?.runtime || 0
      };

      return !!window.KGEpisodePage.open(show,episode,season);
    } catch {
      return fallback();
    }
  }

  function bindNotificationOpen() {
    const plugin = alerts.native();
    if (typeof plugin?.addListener !== "function") return;

    let pending = null;
    const root = document.documentElement;

    const pump = () => {
      if (root.classList.contains("kg-launch-pending")) return;
      observer.disconnect();
      if (!pending || document.hidden) return;
      const id = pending;
      pending = null;
      openReleaseNotification(id).catch(()=>{});
    };

    const observer = new MutationObserver(pump);
    observer.observe(root,{attributes:true,attributeFilter:["class"]});

    document.addEventListener("visibilitychange",pump);

    Promise.resolve(plugin.addListener("releaseOpen",event=>{
      pending = event?.id;
      pump();
    })).catch(()=>{});

    pump();
  }

  document.addEventListener("visibilitychange",()=>{
    if (!document.hidden) {
      alerts.synchronize(Object.values(subscriptions())).catch(()=>{});
      refresh();
    }
  });
  document.addEventListener("DOMContentLoaded",()=>{
    bindNotificationOpen();
    alerts.synchronize(Object.values(subscriptions())).catch(()=>{});
    if (!document.hidden) refresh();
  },{once:true});
  document.addEventListener(changeEvent,syncButtons);
  window.addEventListener("storage",event => {
    if (event.key === storageKey || event.key === null) document.dispatchEvent(new Event(changeEvent));
  });
  window.KGReleaseFollow = {canFollow,button,compactButton:film=>button(film,null,null,true),observe,calendarShortcut,openCalendar,upcoming,refresh,subscriptionItems,calendarItems,applySettings,filmFor,remove,message,checkTrailer,calendarReminderLead,calendarReminderState,disableCalendarReminder,applyCalendarReminders,openReleaseNotification};
})();

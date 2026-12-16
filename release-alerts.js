/* Synchronize the persisted follow preferences with Android alarms and newly published trailers. */
(() => {
  const releaseHour = 9;
  const releaseTime = "09:00";
  const leadOptions = [0, 120, 1440, 10080, 15, 60];
  const native = () => window.Capacitor?.isPluginAvailable?.("ReleaseAlerts") ? window.Capacitor.Plugins.ReleaseAlerts : null;
  let queue = Promise.resolve(), last = "";
  const defaultSettings = Object.freeze({releases:true,trailers:false,includeCalendar:true,lead:0});
  const settings = item => {
    const {releases,trailers,includeCalendar,lead} = {...defaultSettings,...item.settings};
    return {
      releases,trailers,includeCalendar,
      lead:leadOptions.includes(lead)?lead:0,
      ...(Object.prototype.hasOwnProperty.call(
        item.settings || {}, "reminder"
      ) ? {reminder:item.settings.reminder} : {})
    };
  };

  function releaseDate(date) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const [year,month,day] = date.split("-").map(Number);
    const local = new Date(0);
    local.setFullYear(year,month-1,day);
    local.setHours(releaseHour,0,0,0);
    return local.getFullYear() === year && local.getMonth() === month-1 && local.getDate() === day
      ? local : null;
  }

  function releaseMetadata(row) {
    const metadata = row.releaseMetadata;
    if (
      metadata &&
      metadata.date === row.date &&
      window.KGReminderOptions?.hasExactTime(metadata)
    ) {
      return {
        date:row.date,
        precision:"exact",
        verified:true,
        source:metadata.source,
        at:metadata.at
      };
    }

    return {
      date:row.date,
      precision:"date"
    };
  }

  function reminderFor(row, preference, now = Date.now()) {
    const engine = window.KGReminderTime;
    if (!engine || !preference) return null;

    const release = releaseMetadata(row);

    if (
      preference.mode === "exact-relative" &&
      release.precision !== "exact"
    ) return null;

    return engine.resolve(release, preference, now);
  }

  function events(item, now = Date.now()) {
    const options = settings(item);
    if (!options.releases) return [];
    const unique = new Map();
    for (const row of item.kind === "series" ? item.dates || [] : [item]) {
      const modern = Object.prototype.hasOwnProperty.call(
        item.settings || {}, "reminder"
      );

      const resolved = modern
        ? reminderFor(row,item.settings.reminder,now)
        : null;

      const release = modern ? null : releaseDate(row.date);

      if (modern && !resolved) continue;
      if (!modern && (!release || +release <= now)) continue;
      const number = item.kind === "series" ? row.number : item.number;
      const season = item.kind === "series" ? row.season : item.season;
      const id = number ? `episode:${item.id}:${season}:${number}` : item.key;
      const episode = number ? uiText("Сезон {season} · Эпизод {episode}",{season,episode:number}) : "";
      const at = modern
        ? resolved.at
        : release.setMinutes(-options.lead);

      const event = {
        id,
        date:row.date,
        title:item.title,
        body:episode || uiText("Премьера фильма"),
        at,
        lead:modern
          ? (item.settings.reminder.mode === "exact-relative"
              ? item.settings.reminder.minutesBefore
              : 0)
          : options.lead
      };

      if (modern) {
        event.timeContract = 2;
        event.reminder = {...item.settings.reminder};
        event.releasePrecision = resolved.precision;
        event.releaseMetadata = releaseMetadata(row);
      }

      unique.set(id,event);
    }
    return [...unique.values()];
  }

  function plannedEvents(items, now=Date.now()) {
    const next = new Map();
    const ordered = items.filter(item=>item.settings)
      .sort((a,b)=>Number(a.kind==="episode")-Number(b.kind==="episode"));
    for (const item of ordered) {
      for (const event of events(item,now)) {
        if (event.at <= now) continue;
        const legacyKey =
          `${event.id}:${event.date}:${event.lead}`;

        let identityTime = event.at;

        if (
          event.timeContract === 2 &&
          event.reminder.mode === "date-relative"
        ) {
          const reminderDate = window.KGReminderTime.shiftDate(
            event.date,-event.reminder.daysBefore
          );

          // Stable wall-clock identity, not a premiere timestamp.
          identityTime = Date.parse(
            `${reminderDate}T${event.reminder.time}:00Z`
          );
        }

        const key = event.timeContract === 2
          ? `${legacyKey}:v2:${identityTime}`
          : legacyKey;
        next.set(event.id,event.timeContract === 2
          ? {...event,id:key}
          : {...event,id:key,hour:releaseHour});
      }
    }
    return [...next.values()].sort((a,b)=>a.at-b.at);
  }

  function synchronize(items, force=false) {
    const muted = new Set(items.filter(item=>item.kind === "episode" &&
      item.settings?.releases === false).map(item=>item.key));
    items = items.map(item=>item.kind === "series" && muted.size
      ? {...item,dates:(item.dates || []).filter(row=>
          !muted.has(`episode:${item.id}:${row.season}:${row.number}`))}
      : item);
    const plugin = native();
    if (!plugin) return Promise.resolve(null);
    const alarms = plannedEvents(items).slice(0,250);
    const snapshot = JSON.stringify(alarms);
    const sync = queue.then(async()=>{
      if (!force && last === snapshot) return null;
      const result = await plugin.synchronize({events:alarms});
      last = result?.enabled === false ? "" : snapshot;
      return result;
    });
    queue = sync.catch(()=>null);
    return sync;
  }

  async function checkTrailer(item) {
    if (!apiKey || !item.settings?.trailers || !item.trailerSince) return null;
    const path = `${item.kind === "movie" ? "movie" : "tv"}/${item.id}/videos`;
    const response = await requestTmdb(path,{include_video_language:"ru,en,null"},{fresh:true});
    const recent = (response.results || []).filter(video =>
      video.official === true && ["Trailer","Teaser","Featurette"].includes(video.type) &&
      Date.parse(video.published_at) >= item.trailerSince && movieCatalog.allowsTrailer(video) &&
      ["YouTube","Vimeo"].includes(video.site) && /^[a-zA-Z0-9_-]+$/.test(video.key || ""));
    const video = recent.sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at))[0];
    return video ? {id:`${video.site}:${video.key}`,title:String(video.name || "").slice(0,200),
      url:(video.site === "Vimeo" ? "https://vimeo.com/" : "https://www.youtube.com/watch?v=")+video.key} : null;
  }


  async function permissionState() {
    const plugin = native();

    if (!plugin) return {mode:"web"};

    try {
      const result = await plugin.capabilities();

      if (result?.enabled === false) {
        return {mode:"disabled"};
      }

      if (result?.enabled === true &&
          result?.exactAllowed === true) {
        return {mode:"exact"};
      }

      if (result?.enabled === true &&
          result?.exactAllowed === false) {
        return {mode:"approximate"};
      }

      return {mode:"unknown"};

    } catch {
      return {mode:"unknown"};
    }
  }

  async function requestExactPermission() {
    const plugin = native();

    if (!plugin) return false;

    const state = await permissionState();

    if (state.mode !== "approximate") return false;

    try {
      const result = await plugin.requestExactAlarm();

      return result?.opened === true;

    } catch {
      return false;
    }
  }

  const permissionPanels = new WeakMap();

  function attachPermissionPanel(form, enabled = true) {
    if (!form || !native()) return;

    const existing = permissionPanels.get(form);

    if (existing) {
      existing.enabled = enabled;
      existing.panel.hidden =
        !enabled || existing.mode === "exact";

      return;
    }

    const panel = document.createElement("section");

    panel.className = "kg-reminder-permission";
    panel.setAttribute("data-reminder-permission","");
    panel.setAttribute("aria-live","polite");

    const message = document.createElement("p");

    const button = document.createElement("button");

    button.type = "button";
    button.setAttribute("data-request-exact-alarm","");
    button.textContent = uiText(
      "Разрешить точные уведомления"
    );
    button.hidden = true;

    panel.append(message,button);

    const submit = form.querySelector('[type="submit"]');

    form.insertBefore(
      panel,
      submit && submit.parentElement === form
        ? submit : null
    );

    const state = {
      enabled,
      panel,
      mode:"unknown",
      sequence:0,
      busy:false
    };

    permissionPanels.set(form,state);

    async function refreshPermission() {
      const sequence = ++state.sequence;
      const result = await permissionState();

      if (sequence !== state.sequence ||
          !form.isConnected) return;

      state.mode = result.mode;

      panel.hidden =
        !state.enabled || result.mode === "exact";

      button.hidden = result.mode !== "approximate";

      if (result.mode === "approximate") {
        message.textContent = uiText(
          "Android может доставить напоминание с задержкой."
        );
      } else if (result.mode === "disabled") {
        message.textContent = uiText(
          "Уведомления отключены. Запись сохранится в личном календаре."
        );
      } else if (result.mode === "unknown") {
        message.textContent = uiText(
          "Не удалось проверить точность уведомлений."
        );
      } else {
        message.textContent = "";
      }
    }

    button.addEventListener("click",async()=>{
      if (state.busy || !state.enabled) return;

      state.busy = true;
      button.disabled = true;

      try {
        const opened = await requestExactPermission();

        if (!opened && form.isConnected) {
          await refreshPermission();
        }

      } finally {
        state.busy = false;
        button.disabled = false;
      }
    });

    const onResume = () => {
      if (!form.isConnected) {
        cleanup();
        return;
      }

      if (document.visibilityState === "visible") {
        refreshPermission();
      }
    };

    const cleanup = () => {
      state.sequence++;
      document.removeEventListener(
        "visibilitychange",onResume
      );
      window.removeEventListener("focus",onResume);
      observer.disconnect();
    };

    const observer = new MutationObserver(()=>{
      if (!form.isConnected) cleanup();
    });

    observer.observe(document.documentElement,{
      childList:true,
      subtree:true
    });

    document.addEventListener(
      "visibilitychange",onResume
    );

    window.addEventListener("focus",onResume);

    message.textContent = uiText(
      "Проверяем разрешения уведомлений…"
    );

    panel.hidden = !enabled;

    refreshPermission();
  }

  window.KGReleaseAlerts = {native,settings,events,plannedEvents,synchronize,checkTrailer,leadOptions,releaseTime,releaseMetadata,reminderFor,
    permissionState,requestExactPermission,
    attachPermissionPanel};
})();

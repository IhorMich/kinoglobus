/* Settings for a title's release and trailer follow. */
(() => {
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
  const label = (key,params) => esc(uiText(key,params));
  const paths = {
    close:"m6 6 12 12M18 6 6 18", bell:"M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0",
    info:"M12 11v5m0-8h.01M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0Z",
    person:"M20 21H4a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4ZM16 9a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
    film:"M3 5h18v14H3zM3 9h18M7 5l3 4m4-4 3 4",
    tune:"M4 7h16M4 12h16M4 17h16M8 4v6m8-1v6m-5-1v6",
    clock:"M12 7v5l4 2m6-2a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
    sync:"M20 7v5h-5M4 17v-5h5m11 0A8 8 0 0 0 6 7m-2 5a8 8 0 0 0 14 5",
    calendar:"M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z",
    bookmark:"M6 3h12v19l-6-4-6 4V3Z", check:"m5 12 4 4L19 6",
    off:"M18 8a6 6 0 0 0-9-5M6 7c-1 6-1 8-3 10h13m-6 3a2 2 0 0 0 4 0M3 3l18 18",
    tv:"M3 5h18v13H3zm5 16h8"
  };
  const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  const image = path => /^\/[\w.-]+$/.test(path || "") ? `https://image.tmdb.org/t/p/w342${path}` : "";
  const dateLabel = date => new Date(date+"T12:00:00").toLocaleDateString(interfaceLanguage,{dateStyle:"medium"});
  let sheet;

  function switchRow(name,title,description,checked,symbol,disabled=false) {
    return `<label class="kg-rs-toggle">
      ${symbol ? icon(symbol) : ""}
      <span class="kg-rs-copy"><strong>${label(title)}</strong><small>${label(description)}</small></span>
      <input type="checkbox" name="${name}" ${checked?"checked":""} ${disabled?"disabled":""}><span class="kg-rs-switch" aria-hidden="true"></span>
    </label>`;
  }

  function open(item, opener, active) {
    if (sheet?.open) return;
    const follow = window.KGReleaseFollow, alerts = window.KGReleaseAlerts;
    const preferences = alerts.settings(item), film = follow.filmFor(item);
    const booked = !!window.kgIsBookmarked(film.id);
    const timeEngine = window.KGReminderTime;
    const optionEngine = window.KGReminderOptions;

    if (!timeEngine || !optionEngine) {
      throw new Error("Reminder engine unavailable");
    }

    const todayDate = new Date();
    const today = [
      todayDate.getFullYear(),
      todayDate.getMonth()+1,
      todayDate.getDate()
    ].map((v,i)=>String(v).padStart(i?2:4,"0")).join("-");

    const rows = (item.kind === "series"
      ? item.dates || []
      : [item]).filter(row =>
        timeEngine.parseDate(row.date) && row.date >= today
      );

    const releases = rows.map(row=>alerts.releaseMetadata(row));

    const date = rows.map(row=>row.date).sort()[0];

    const releasedMovie =
      item.kind === "movie" &&
      Boolean(timeEngine.parseDate(item.date)) &&
      item.date < today;

    const displayDate =
      date || (releasedMovie ? item.date : null);

    const waitingLabel = releasedMovie
      ? "Премьера уже состоялась"
      : item.ended
        ? "Сериал завершён"
        : "Ждём дату";

    const saved = item.settings?.reminder || null;
    const legacy = active &&
      !Object.prototype.hasOwnProperty.call(
        item.settings || {}, "reminder"
      );

    let selectedTime = saved?.mode === "date-relative"
      ? saved.time : "";

    const options = optionEngine.optionsFor(releases);

    // Keep existing card-settings capabilities.
    // Extra hour-based intervals require verified exact data.
    if (options.some(o=>o.mode==="exact-relative")) {
      options.push(
        {id:"before-120",label:"За 2 часа",
          mode:"exact-relative",minutesBefore:120},
        {id:"before-week",label:"За 1 неделю",
          mode:"exact-relative",minutesBefore:10080}
      );

      if (saved?.mode === "date-relative") {
        options.push(...optionEngine.optionsFor(
          releases.map(r=>({date:r.date,precision:"date"}))
        ));

        options.push({
          id:"previous-week",label:"За 1 неделю",
          mode:"date-relative",daysBefore:7,
          requiresTime:true
        });
      }
    } else if (options.length) {
      options.push({
        id:"previous-week",label:"За 1 неделю",
        mode:"date-relative",daysBefore:7,
        requiresTime:true
      });
    }

    function matchesSaved(option) {
      if (!saved || option.mode !== saved.mode) return false;

      return option.mode === "exact-relative"
        ? option.minutesBefore === saved.minutesBefore
        : option.daysBefore === saved.daysBefore;
    }

    let selectedOption =
      options.find(matchesSaved)?.id || "";

    let reminderChanged = false;

    function selectedPreference() {
      const option = options.find(o=>o.id===selectedOption);

      if (!option) return null;

      if (option.mode === "exact-relative") {
        return {
          mode:option.mode,
          minutesBefore:option.minutesBefore
        };
      }

      if (!timeEngine.parseTime(selectedTime)) return null;

      return {
        mode:option.mode,
        daysBefore:option.daysBefore,
        time:selectedTime
      };
    }

    function nextReminder(preference) {
      return releases.map(row=>
        timeEngine.resolve(row,preference)
      ).filter(Boolean).sort((a,b)=>a.at-b.at)[0];
    }

    function reminderLabel(at) {
      return new Intl.DateTimeFormat(interfaceLanguage,{
        day:"numeric",month:"short",
        hour:"2-digit",minute:"2-digit",
        hourCycle:"h23"
      }).format(new Date(at));
    }
    const poster = image(item.poster);
    const avatarPath = document.querySelector("#kg-account-open img")?.getAttribute("src") || "assets/interface/default-avatar.svg";
    const sub = [
      item.original && item.original!==item.title ? item.original : "",
      item.kind === "episode" ? item.episodeTitle || uiText("Эпизод {episode}",{episode:item.number})
        : item.season ? uiText("Сезон {season}",{season:item.season}) : ""
    ].filter(Boolean).join(" · ");
    const dialog = document.createElement("dialog");
    sheet = dialog;
    dialog.className = "kg-release-settings";
    dialog.setAttribute("aria-labelledby","kg-rs-title");
    dialog.innerHTML = `<div class="kg-rs-shell">
      <header class="kg-rs-header">
        <button type="button" data-rs-close aria-label="${label("Закрыть")}" autofocus>${icon("close")}</button>
        <h1 id="kg-rs-title">${label("Отслеживание релизов")}</h1>
        <button type="button" data-rs-info aria-label="${label("О напоминаниях")}">${icon("info")}</button>
        <button type="button" data-rs-profile aria-label="${label("Профиль")}" class="kg-rs-avatar"><img src="${esc(avatarPath)}" alt=""></button>
      </header>
      <form class="kg-rs-scroll">
        <p class="kg-rs-info" data-rs-help hidden>${label(alerts.native() ?
          "Напоминания приходят по известным датам выхода. Новые трейлеры проверяются при открытии приложения." :
          "Экспортируйте напоминание в календарь устройства. Новые трейлеры проверяются при открытии приложения.")}</p>
        <article class="kg-rs-project">
          <div class="kg-rs-poster">${poster ? `<img src="${esc(poster)}" alt="">` : icon("film")}</div>
          <div>
            <div class="kg-rs-meta"><span>${esc(displayDate ? dateLabel(displayDate) : uiText(waitingLabel))}</span>
              ${item.service?`<span>${icon("tv")}${esc(item.service)}</span>`:""}</div>
            <h2>${esc(item.title || uiText("Без названия"))}</h2>
            ${sub?`<p>${esc(sub)}</p>`:""}
            <div class="kg-rs-genres">${(item.genres||[]).map(g=>`<span>${label(g)}</span>`).join("")}
              ${item.episodeCount ? `<span>${label("Серий: {count}",{count:item.episodeCount})}</span>` : ""}</div>
          </div>
        </article>
        <section class="kg-rs-section" data-rs-channels>
          <header>${icon("tune")}<h2>${label("Что отслеживать")}</h2></header>
          ${switchRow("releases","Новые серии и премьеры","",preferences.releases)}
          ${switchRow("trailers","Трейлеры и промоматериалы","",preferences.trailers)}
          <div data-rs-trailer hidden></div>
        </section>
        <fieldset class="kg-rs-section" data-rs-reminders>
          <legend>${icon("clock")}${label("Когда напоминать")}</legend>
          ${releases.length &&
            !releases.every(optionEngine.hasExactTime)
            ? `<small>${label("Точное время выхода неизвестно")}</small>`
            : ""}
          ${!releases.length
            ? `<small>${label(waitingLabel)}</small>`
            : ""}
          ${legacy
            ? `<small>${label("Сохранён прежний интервал. Выберите новый только для изменения напоминания.")}</small>`
            : ""}
          <div class="kg-rs-leads">
            ${options.map(option=>`<label>
              <span>
                <strong>${label(option.label)}</strong>
                <small data-rs-preview="${option.id}"></small>
              </span>
              <input type="radio" name="reminder-option"
                value="${option.id}"
                ${selectedOption===option.id?"checked":""}>
            </label>`).join("")}
          </div>
          <label data-rs-clock hidden>
            <span>${label("Время напоминания")}</span>
            <input type="time" name="reminder-clock"
              step="60" value="${esc(selectedTime)}"
              aria-label="${label("Время напоминания")}">
          </label>
          ${!alerts.native() && releases.length
            ? `<button type="button" class="kg-rs-secondary" data-rs-export>${icon("calendar")}${label("Экспортировать напоминание")}</button>`
            : ""}
        </fieldset>
        <section class="kg-rs-section">
          <header>${icon("sync")}<h2>${label("Интеграция и списки")}</h2></header>
          <div class="kg-rs-integrations">
            ${switchRow("calendar","Добавить в «Мой календарь»","",preferences.includeCalendar,"calendar")}
            ${switchRow("bookmark","Добавить в список «Хочу посмотреть»",booked?"Уже в закладках":"Сохранить проект в закладках",booked,"bookmark",booked)}
          </div>
          ${active && preferences.includeCalendar ? `<button type="button" class="kg-rs-secondary" data-rs-calendar>${icon("calendar")}${label("Перейти в календарь")}</button>` : ""}
        </section>
        <p class="kg-rs-error" role="status"></p>
        <button type="submit" class="kg-rs-save">${icon("check")}${label("Сохранить настройки")}</button>
        ${active ? `<button type="button" class="kg-rs-remove" data-rs-remove>${icon("off")}${label("Перестать следить")}</button>` : ""}
      </form>
    </div>`;

    const form = dialog.querySelector("form");
    const release = form.elements.releases;
    const status = dialog.querySelector(".kg-rs-error");
    const submit = form.querySelector("[type=submit]");
    const read = () => {
      const reminder = selectedPreference();

      const result = {
        releases:release.checked,
        trailers:form.elements.trailers.checked,
        includeCalendar:form.elements.calendar.checked,
        lead:reminder
          ? reminder.mode==="exact-relative"
            ? reminder.minutesBefore
            : reminder.daysBefore*1440
          : preferences.lead
      };

      if (reminderChanged) {
        result.reminder = reminder;
      } else if (!legacy) {
        result.reminder = saved;
      }

      return result;
    };

    const update = () => {
      alerts.attachPermissionPanel(
        form,release.checked && releases.length > 0
      );

      form.querySelector("[data-rs-reminders]").disabled =
        !release.checked;

      form.elements.calendar.disabled = !release.checked;

      const selected = options.find(o=>o.id===selectedOption);

      form.querySelector("[data-rs-clock]").hidden =
        !selected?.requiresTime;

      for (const option of options) {
        const preference = option.mode==="exact-relative"
          ? {mode:option.mode,minutesBefore:option.minutesBefore}
          : {mode:option.mode,daysBefore:option.daysBefore,time:selectedTime};

        const next = nextReminder(preference);

        const preview = form.querySelector(
          `[data-rs-preview="${option.id}"]`
        );

        preview.textContent = next
          ? reminderLabel(next.at)
          : option.requiresTime && !selectedTime
            ? ""
            : uiText("Время прошло");

        const input = form.querySelector(
          `input[name="reminder-option"][value="${option.id}"]`
        );

        input.disabled =
          option.mode==="exact-relative" && !next;
      }

      const exportButton = form.querySelector("[data-rs-export]");

      if (exportButton) {
        exportButton.disabled =
          !release.checked || !nextReminder(selectedPreference());
      }
    };

    form.addEventListener("change",event=>{
      if (event.target.name==="reminder-option") {
        selectedOption=event.target.value;
        reminderChanged=true;
        update();
      }

      if (event.target.name==="reminder-clock") {
        selectedTime=event.target.value;
        reminderChanged=true;
        update();
      }
    });
    const presentTrailer = trailer => {
      if (!dialog.open || !trailer || !/^https:\/\/(?:www\.youtube\.com\/watch\?v=|vimeo\.com\/)[\w-]+$/.test(trailer.url || "")) return;
      const panel = dialog.querySelector("[data-rs-trailer]");
      panel.innerHTML = `<a target="_blank" rel="noopener noreferrer" href="${esc(trailer.url)}">${icon("film")}${label("Новый трейлер")}${trailer.title ? " · "+esc(trailer.title) : ""}</a>`;
      panel.hidden = false;
    };
    update();
    release.addEventListener("change",update);
    form.elements.trailers.addEventListener("change",()=>{dialog.querySelector("[data-rs-trailer]").hidden = !form.elements.trailers.checked || !item.trailer;});
    dialog.addEventListener("close",()=>{
      dialog.remove();
      if (sheet === dialog) sheet = null;
      if (opener.isConnected && !document.querySelector("#kg-personal-calendar[open]")) opener.focus({preventScroll:true});
    },{once:true});
    dialog.addEventListener("click",async event=>{
      const action = event.target.closest("button");
      if (action?.hasAttribute("data-rs-close") || event.target === dialog) dialog.close();
      if (action?.hasAttribute("data-rs-info")) {
        const help = dialog.querySelector("[data-rs-help]");
        help.hidden = !help.hidden;
        if (!help.hidden) help.scrollIntoView({block:"nearest"});
      }
      if (action?.hasAttribute("data-rs-profile")) { dialog.close(); window.KGOpenAccountPage("register"); }
      if (action?.hasAttribute("data-rs-calendar")) { dialog.close(); follow.openCalendar(date); }
      if (action?.hasAttribute("data-rs-export")) {
        const options = read();
        try {
          const reminder=selectedPreference();

          if (!reminder || !nextReminder(reminder)) {
            throw new Error("No future reminder time");
          }

          await window.KGSeriesCalendar.exportReminders(
            alerts.events({
              ...item,
              settings:{...options,reminder}
            })
          );
        } catch { status.textContent = uiText("Не удалось экспортировать напоминание."); }
      }
      if (action?.hasAttribute("data-rs-remove")) {
        try { follow.remove(item); dialog.close(); }
        catch { status.textContent = uiText("Не удалось сохранить подписку"); }
      }
    });
    function showSavedFollow(result,options) {
      if (!result?.updated ||
          !options.releases ||
          result.notificationsDisabled ||
          result.bookmarkFailed ||
          !options.reminder) return false;

      const actual = alerts.events(result.updated)
        .filter(event =>
          event.timeContract === 2 &&
          Number.isFinite(event.at) &&
          event.at > Date.now()
        )
        .sort((a,b)=>a.at-b.at);

      // Older subscriptions and undated projects must not
      // display an invented confirmation time.
      if (!actual.length) return false;

      const next = actual[0];

      const when = reminderLabel(next.at);
      const project = esc(result.updated.title || item.title || "");

      const panel = document.createElement("section");

      panel.className = "kg-rm-design kg-rs-saved-reminder";

      panel.innerHTML = `<div class="kg-rm-confirm"
        role="group"
        aria-label="${label("Напоминание установлено")}">
        <div class="kg-rm-success-icon">
          ${icon("bell")}<i>${icon("check")}</i>
        </div>
        <h2>${label("Напоминание установлено")}</h2>
        <p>${label("Время напоминания")}</p>
        <div class="kg-rm-summary">
          <div class="kg-rs-saved-poster">
            ${poster ? `<img src="${esc(poster)}" alt="">` : icon("film")}
          </div>
          <div>
            <strong>${project}</strong>
            <span>${icon("clock")}${esc(when)}</span>
          </div>
        </div>
        <button type="button" class="kg-rm-primary" data-rs-done>
          ${icon("check")}${label("Готово")}
        </button>
        <button type="button" class="kg-rm-secondary" data-rs-change-time>
          ${icon("tune")}${label("Изменить время")}
        </button>
      </div>`;

      form.hidden = true;
      form.inert = true;

      dialog.querySelector(".kg-rs-shell").append(panel);

      const done = panel.querySelector("[data-rs-done]");
      const edit = panel.querySelector("[data-rs-change-time]");

      let finished = false;

      const finish = (reopen=false) => {
        if (finished) return;
        finished = true;

        dialog.close();

        if (reopen) {
          queueMicrotask(()=>{
            open(result.updated,opener,true);
          });
        } else if (!result.previous) {
          follow.message(
            "Настройки отслеживания сохранены",
            opener,
            ()=>{try { follow.remove(result.updated); } catch {}}
          );
        }
      };

      done.addEventListener("click",()=>finish());
      edit.addEventListener("click",()=>finish(true));

      dialog.addEventListener("cancel",event=>{
        event.preventDefault();
        finish();
      },{once:true});

      done.focus({preventScroll:true});

      return true;
    }

    form.addEventListener("submit",async event=>{
      event.preventDefault();
      if (submit.disabled) return;
      const options = read();
      if (!options.releases && !options.trailers) { status.textContent=uiText("Выберите, что отслеживать."); return; }

      if (options.releases && releases.length) {
        const preference = selectedPreference();

        if (
          (reminderChanged || (!legacy && !saved)) &&
          !nextReminder(preference)
        ) {
          status.textContent = uiText(
            "Выберите время напоминания."
          );
          return;
        }
      }

      status.textContent = "";
      submit.disabled = true;
      try {
        const result = await follow.applySettings(item,options,form.elements.bookmark.checked);

        if (dialog.open && showSavedFollow(result,options)) return;

        dialog.close();
        const text = result.bookmarkFailed ? "Настройки сохранены. Не удалось добавить в закладки." :
          result.notificationsDisabled ? "Настройки сохранены. Разрешите уведомления в Android." : "Настройки отслеживания сохранены";
        follow.message(text,opener,result.previous ? undefined : ()=>{try { follow.remove(result.updated); } catch {}});
      } catch {
        status.textContent=uiText("Не удалось сохранить подписку");
        submit.disabled = false;
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    if (active && preferences.trailers) {
      presentTrailer(item.trailer);
      follow.checkTrailer(item.key).then(presentTrailer);
    }
  }
  window.KGReleaseSettings = {open};
})();

(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[char]);
  const label = (text, params) => escape(uiText(text, params));
  const icon = name => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
  const key = date => [date.getFullYear(), date.getMonth()+1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
  const dateFor = value => new Date(value+'T12:00:00');
  const dateAt = (month, offset, day) => new Date(month.getFullYear(), month.getMonth()+offset, day, 12);
  const format = (date, options) => date.toLocaleDateString(interfaceLanguage, options);
  const dateLabel = value => format(dateFor(value), {weekday:'long', day:'numeric', month:'long'});
  const image = (path, size) => /^\/[\w.-]+$/.test(path || '') ? `https://image.tmdb.org/t/p/${size}${path}` : '';
  const services = [
    ['Netflix', /netflix/i], ['Apple TV', /apple tv/i], ['HBO / Max', /hbo|^max$/i],
    ['Prime Video', /prime video|amazon/i], ['Disney+', /disney/i]
  ];
  const serviceFor = show => {
    const names = (show.networks || []).map(network => network.name);
    return services.find(([, pattern]) => names.some(name => pattern.test(name)))?.[0] || names[0] || '';
  };
  let root, month, selected, tracked = false, expanded = true, service = '', rows = [];
  const calendarFile = value => String(value).replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n').replace(/[;,]/g, char => '\\'+char);
  const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  let phase = '', more = false, generation = 0;
  const details = new Map(), seasons = new Map();

  function render() {
    const focused = root.contains(document.activeElement) ? document.activeElement.dataset.calFocus : '';
    const today = key(new Date());
    const visible = rows.filter(({show}) => !service || serviceFor(show) === service);
    const days = new Set(visible.map(({episode}) => episode.air_date));
    const filters = [...new Set(rows.map(({show}) => serviceFor(show)).filter(Boolean))].sort();
    const monthTitle = format(month, {month:'long', year:'numeric'});
    const first = dateAt(month, 0, 1);
    const offset = (first.getDay()+6)%7;
    const total = Math.ceil((offset+dateAt(month, 1, 0).getDate())/7)*7;
    const weekdays = Array.from({length:7}, (_, index) => format(new Date(2024, 0, index+1), {weekday:'short'}));
    const shownDates = [...days].filter(date => date >= selected).sort();
    const groups = [selected, ...shownDates.filter(date => date !== selected)];
    root.innerHTML = `
      <header class="kg-cal-header"><button type="button" data-cal-back aria-label="${label('Все подборки')}">${icon('arrow_back')}</button>
      <h1>${label('Календарь сериалов')}</h1></header>
      <div class="kg-cal-segment" role="group" aria-label="${label('Сериалы')}">
        ${[['tracked','Отслеживаемые'], ['all','Все сериалы']].map(([mode, name]) => `
          <button type="button" data-cal-mode="${mode}" data-cal-focus="${mode}" aria-pressed="${tracked === (mode === 'tracked')}">${label(name)}</button>`).join('')}
      </div>
      <section class="kg-cal-month" aria-label="${label('Календарь сериалов')}">
        <div class="kg-cal-month-header"><h2>${escape(monthTitle)}</h2><div>
          <button type="button" data-cal-month="-1" data-cal-focus="previous" aria-label="${label('Предыдущий месяц')}">${icon('arrow_back')}</button>
          <button type="button" data-cal-month="1" data-cal-focus="next" aria-label="${label('Следующий месяц')}">${icon('chevron_right')}</button>
        </div></div>
        <div class="kg-cal-grid" id="kg-cal-grid" ${expanded ? '' : 'hidden'}>
          ${weekdays.map(day => `<span class="kg-cal-weekday">${escape(day)}</span>`).join('')}
          ${Array.from({length:total}, (_, index) => {
            const date = dateAt(month, 0, index+1-offset);
            const value = key(date);
            return `<button type="button" data-cal-date="${value}" data-cal-focus="${value}" aria-label="${escape(dateLabel(value))}" aria-pressed="${value === selected}" ${value === today ? 'aria-current="date"' : ''} ${date.getMonth() === month.getMonth() ? '' : 'disabled'}>${date.getDate()}<i ${days.has(value) ? '' : 'hidden'}></i></button>`;
          }).join('')}
        </div>
        <button type="button" class="kg-cal-collapse" data-cal-expand data-cal-focus="expand" aria-controls="kg-cal-grid" aria-expanded="${expanded}">${label(expanded?'Свернуть календарь':'Развернуть календарь')}${icon(expanded?'expand_less':'expand_more')}</button>
      </section>
      ${filters.length ? `<div class="kg-cal-filters" role="group" aria-label="${label('Сервисы')}">${['', ...filters].map((name, index) =>
        `<button type="button" data-cal-service="${escape(name)}" data-cal-focus="service-${index}" aria-pressed="${service === name}">${name ? escape(name) : label('Все сервисы')}</button>`).join('')}</div>` : ''}
      <div class="kg-cal-agenda" aria-busy="${phase === 'loading'}">
        ${groups.map((date, index) => {
          const episodes = visible.filter(row => row.episode.air_date === date);
          const heading = date === today ? label('Сегодня, {date}', {date:dateLabel(date)}) : escape(dateLabel(date));
          return `<section class="kg-cal-day"><h2>${heading}</h2>${episodes.map((row, position) => card(row, index === 0 && position === 0)).join('')}
            ${!episodes.length && !phase ? `<p class="kg-cal-status">${label('На этот день нет серий в расписании.')}</p>` : ''}</section>`;
        }).join('')}
      </div>
      ${phase ? `<p class="kg-cal-status" role="status">${label(phase === 'loading' ? 'Загружаем расписание…' : phase === 'key' ? 'Добавьте ключ TMDB, чтобы обновлять сериалы и расписание.' : 'Не удалось загрузить расписание.')}</p>` : ''}
      ${phase === 'error' ? `<button class="kg-cal-collapse" type="button" data-cal-retry>${label('Повторить')}</button>` : ''}
      ${more && !phase ? `<button class="kg-cal-collapse" type="button" data-cal-more>${label('Показать ещё сериалы')}</button>` : ''}`;
    if (focused) root.querySelector(`[data-cal-focus="${focused}"]`)?.focus({preventScroll:true});
  }

  function card(row, featured) {
    const {show, episode} = row;
    const poster = image(show.poster_path, 'w185');
    const backdrop = image(episode.still_path || show.backdrop_path, 'w780');
    const name = serviceFor(show);
    const episodeLabel = label('Сезон {season} · Эпизод {episode}', {season:episode.season_number, episode:episode.episode_number});
    return `<article class="kg-cal-card ${featured ? 'kg-cal-featured' : ''}">
      ${featured && backdrop ? `<img class="kg-cal-backdrop" src="${backdrop}" alt="" loading="lazy">` : ''}
      <div class="kg-cal-card-body">
        ${poster ? `<img src="${poster}" alt="" loading="lazy">` : ''}
        <button type="button" class="kg-cal-episode" data-cal-episode="${row.id}">
          <strong>${escape(show.title)}</strong><span>${episodeLabel}</span>
          ${episode.name ? `<span>${escape(episode.name)}</span>` : ''}
        </button>${kgBookmarkButton(show)}
      </div>
      <footer>${name ? `<span>${escape(name)}</span>` : '<span></span>'}
        ${episode.air_date >= key(new Date()) ? `<button type="button" data-cal-reminder="${row.id}">${icon('calendar_month')}${label('Напомнить')}</button>` : ''}
        <button type="button" data-cal-episode="${row.id}">${label('Подробнее')}${icon('chevron_right')}</button></footer>
    </article>`;
  }

  function detail(id) {
    const cacheKey = `${apiKey}:${filmLocale}:${id}`;
    if (!details.has(cacheKey)) {
      const promise = requestTmdb(`tv/${window.KGSeries.rawId(id)}`, {language:filmLocale})
        .then(window.KGSeries.normalize)
        .then(show => movieCatalog.allows(show) ? localizeFilmListItem(show) : null)
        .catch(error => {
          details.delete(cacheKey);
          if (error.code === 'CATALOG_RESTRICTED') return null;
          throw error;
        });
      details.set(cacheKey, promise);
    }
    return details.get(cacheKey);
  }

  function seasonFor(show, number) {
    const cacheKey = `${apiKey}:${filmLocale}:${show.id}:${number}`;
    if (!seasons.has(cacheKey)) {
      const promise = requestTmdb(`tv/${window.KGSeries.rawId(show.id)}/season/${number}`, {language:filmLocale})
        .then(data => Array.isArray(data.episodes) ? data.episodes : [])
        .catch(error => { seasons.delete(cacheKey); throw error; });
      seasons.set(cacheKey, promise);
    }
    return seasons.get(cacheKey);
  }

  async function monthEpisodes(show, start, end) {
    const known = [show.last_episode_to_air, show.next_episode_to_air].filter(Boolean);
    const listed = (show.seasons || []).filter(season => season.season_number > 0 && season.air_date)
      .sort((a,b) => a.air_date.localeCompare(b.air_date));
    const candidates = listed.filter((season, index) => season.air_date <= end &&
      (!listed[index+1] || listed[index+1].air_date >= start));
    const last = show.last_episode_to_air?.air_date;
    if (last && last < start && !known.some(episode => episode.air_date >= start)) return {episodes:known, failed:false};
    const matches = await Promise.allSettled(candidates.map(season => seasonFor(show,season.season_number)));
    return {
      episodes:[...matches.flatMap(item => item.status === 'fulfilled' ? item.value : []), ...known],
      failed:matches.some(item => item.status === 'rejected')
    };
  }

  async function calendarEpisodes(row, fullSeason) {
    const {show,episode} = row;
    const listed = fullSeason ? await seasonFor(show,episode.season_number) : [];
    const today = key(new Date());
    const episodes = [...new Map([...listed,episode].filter(item =>
      /^\d{4}-\d{2}-\d{2}$/.test(item.air_date || '') && item.air_date >= today &&
      (!fullSeason || item.episode_number >= episode.episode_number)
    ).map(item => [item.episode_number,item])).values()];
    if (!episodes.length) throw new Error('No release dates');
    return episodes;
  }

  async function exportCalendar(row, fullSeason, preference) {
    const {show,episode} = row;
    const episodes = await calendarEpisodes(row,fullSeason);

    const alerts = window.KGReleaseAlerts;
    const now = Date.now();

    const events = episodes.map(item => {
      const release = alerts.releaseMetadata({
        date:item.air_date,
        releaseMetadata:item.releaseMetadata
      });

      const resolved = alerts.reminderFor({
        date:item.air_date,
        releaseMetadata:item.releaseMetadata
      },preference,now);

      if (!resolved) return null;

      return {
        id:`tv-${show.id}-${item.season_number}-${item.episode_number}`,
        date:item.air_date,
        title:`${show.title} · S${item.season_number}E${item.episode_number}`,
        at:resolved.at,
        timeContract:2,
        reminder:{...preference},
        releaseMetadata:release
      };
    }).filter(Boolean);

    return exportReminders(events);
  }

  function utcStamp(value) {
    if (!Number.isSafeInteger(value)) {
      throw new Error('Invalid reminder timestamp');
    }

    const date = new Date(value);

    if (!Number.isFinite(date.getTime())) {
      throw new Error('Invalid reminder timestamp');
    }

    return date.toISOString()
      .replace(/[-:]/g,'')
      .replace(/\.\d+/,'');
  }

  function foldCalendarLine(line) {
    const encoder = new TextEncoder();
    const lines = [];

    let current = '';
    let bytes = 0;

    for (const char of line) {
      const size = encoder.encode(char).length;

      if (bytes + size > 75) {
        lines.push(current);
        current = ' ';
        bytes = 1;
      }

      current += char;
      bytes += size;
    }

    lines.push(current);

    return lines.join('\r\n');
  }

  function buildReminderCalendar(entries,now=Date.now()) {
    if (!Array.isArray(entries) || !entries.length) {
      throw new Error('No future reminder time');
    }

    const unique = new Map();

    for (const item of entries) {
      if (
        item.timeContract !== 2 ||
        !Number.isSafeInteger(item.at) ||
        !Number.isFinite(new Date(item.at).getTime()) ||
        !item.id ||
        !item.title
      ) {
        throw new Error('Explicit reminder time required');
      }

      if (item.at <= now) continue;

      unique.set(item.id,item);
    }

    if (!unique.size) {
      throw new Error('No future reminder time');
    }

    const events = [...unique.values()].flatMap(item => {
      const exact =
        item.reminder?.mode === 'exact-relative' &&
        window.KGReminderOptions.hasExactTime(
          item.releaseMetadata
        ) &&
        item.releaseMetadata.date === item.date;

      const resolved = window.KGReminderTime.resolve(
        exact ? item.releaseMetadata : {
          date:item.date,precision:'date'
        },
        item.reminder,
        now
      );

      if (!resolved || resolved.at !== item.at) {
        throw new Error('Reminder timestamp mismatch');
      }

      const eventAt = exact
        ? item.releaseMetadata.at
        : item.at;

      const trigger = exact && item.reminder.minutesBefore
        ? `-PT${item.reminder.minutesBefore}M`
        : 'PT0S';

      const title = exact
        ? item.title
        : `${uiText('Напоминание о выходе')}: ${item.title}`;

      const description = exact
        ? item.title
        : `${uiText('Дата выхода')}: ${item.date}`;

      return [
        'BEGIN:VEVENT',
        `UID:${calendarFile(item.id)}@moven`,
        `DTSTAMP:${utcStamp(now)}`,
        `DTSTART:${utcStamp(eventAt)}`,
        `SUMMARY:${calendarFile(title)}`,
        `DESCRIPTION:${calendarFile(description)}`,
        'BEGIN:VALARM',
        `TRIGGER:${trigger}`,
        'ACTION:DISPLAY',
        `DESCRIPTION:${calendarFile(title)}`,
        'END:VALARM',
        'END:VEVENT'
      ];
    });

    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Moven//Series Calendar//EN',
      'CALSCALE:GREGORIAN',
      ...events,
      'END:VCALENDAR',
      ''
    ].map(foldCalendarLine).join('\r\n');
  }

  async function exportReminders(entries) {
    const content = buildReminderCalendar(entries);

    if (window.Capacitor?.getPlatform() === 'android') {
      await window.Capacitor.Plugins.CalendarExport.share({
        content
      });
      return;
    }

    const url = URL.createObjectURL(
      new Blob([content],{
        type:'text/calendar;charset=utf-8'
      })
    );

    const link = document.createElement('a');

    link.href = url;
    link.download = 'Moven.ics';
    link.click();

    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  function reminder(row, opener, initial={}) {
    const messageHost=opener?.closest('dialog[open]');
    const follow = window.KGReleaseFollow, alerts = window.KGReleaseAlerts;
    const optionEngine = window.KGReminderOptions;
    const timeEngine = window.KGReminderTime;

    if (!optionEngine || !timeEngine) {
      throw new Error('Reminder engine unavailable');
    }

    const savedState = follow.calendarReminderState(
      row.show,row.episode
    );

    const savedPreference =
      initial.reminder || savedState.reminder || null;

    let selectedOption = savedPreference?.mode === 'date-relative'
      ? (savedPreference.daysBefore === 1
        ? 'previous-day' : 'release-day')
      : savedPreference?.mode === 'exact-relative'
        ? ({
          0:'at-release',
          15:'before-15',
          60:'before-60',
          1440:'before-day'
        })[savedPreference.minutesBefore] || ''
        : '';

    let selectedTime =
      savedPreference?.mode === 'date-relative'
        ? savedPreference.time || ''
        : '';

    const releaseFor = episode =>
      alerts.releaseMetadata({
        date:episode.air_date,
        releaseMetadata:episode.releaseMetadata
      });

    const currentEpisodes = () =>
      scope === 'season'
        ? seasonEpisodes || []
        : [row.episode];

    const currentReleases = () =>
      currentEpisodes().map(releaseFor);

    const dynamicOptions = () => {
      const releases=currentReleases();
      const choices=optionEngine.optionsFor(releases);

      // Preserve an explicitly chosen calendar-clock preference
      // when exact premiere metadata becomes available later.
      if (
        choices.some(o=>o.mode==='exact-relative') &&
        ['release-day','previous-day'].includes(selectedOption)
      ) {
        return [
          ...choices,
          ...optionEngine.optionsFor(
            releases.map(r=>({date:r.date,precision:'date'}))
          )
        ];
      }

      return choices;
    };

    const preferenceForOption = id => {
      const option=dynamicOptions().find(o=>o.id===id);
      if(!option)return null;

      if(option.mode==='exact-relative') {
        return {
          mode:option.mode,
          minutesBefore:option.minutesBefore
        };
      }

      if(!timeEngine.parseTime(selectedTime))return null;

      return {
        mode:option.mode,
        daysBefore:option.daysBefore,
        time:selectedTime
      };
    };
    const elapsed = 'Время напоминания уже прошло. Выберите другое время или будущий релиз.';
    const dialog = document.createElement('dialog');
    let busy = false, scope = initial.scope || 'episode',
      seasonEpisodes = initial.seasonEpisodes || null, loadToken = 0;
    let confirmationPanel = null;
    const reminderIcons = {
      timer:"M9 2h6m-3 5v5l3 2M19 5l2 2M21 13a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
      schedule:"M12 7v5l4 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
      bolt:"M13 2 4 14h7l-1 8 10-13h-7z",
      event:"M7 3v4m10-4v4M3 9h18M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2Zm3 10 3 3 5-5",
      calendar_month:"M7 3v4m10-4v4M3 9h18M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2Zm2 9h2m4 0h2m-8 3h2m4 0h2",
      notifications_active:"M18 8a6 6 0 0 0-12 0c0 7-3 8-3 10h18c0-2-3-3-3-10Zm-8 13h4M3 4 1 8m20-4 2 4",
      notifications_off:"M3 3l18 18M6 8c0 7-3 8-3 10h14m-7 3h4M10 2a6 6 0 0 1 8 6c0 3 1 5 2 7",
      close:"m6 6 12 12M18 6 6 18",
      check:"m5 12 4 4L19 6",
      check_circle:"m7 12 3 3 7-7M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
      tune:"M3 6h7m4 0h7M3 12h13m4 0h1M3 18h3m4 0h11M10 3v6m6 0v6M6 15v6",
      movie:"M3 4h18v16H3zM3 9h18M8 4l3 5m4-5 3 5"
    };

    const symbol = name => {
      const path=reminderIcons[name];
      if(!path) throw new Error("Unknown reminder icon: "+name);
      return `<span class="kg-rm-symbol" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></span>`;
    };
    const reminderDateFor = (episode,preference) => {
      const result=timeEngine.resolve(
        releaseFor(episode),preference
      );

      return result ? new Date(result.at) : null;
    };
    const dateText = date => date ? new Intl.DateTimeFormat(interfaceLanguage,{
      day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    }).format(date) : '—';
    const meta = episode => {
      const release=releaseFor(episode);
      const schedule=release.precision==='exact'
        ? dateText(new Date(release.at))
        : dateLabel(episode.air_date);

      return `${label('Сезон {season} · Эпизод {episode}',{
        season:episode.season_number,
        episode:episode.episode_number
      })} · ${escape(schedule)}`;
    };
    const posterPath = row.show.poster_path || row.show.posterPath || '';
    const poster = /^\/[\w.-]+$/.test(posterPath)
      ? `<img class="kg-rm-poster" src="https://image.tmdb.org/t/p/w185${escape(posterPath)}" alt="">`
      : `<span class="kg-rm-poster kg-rm-placeholder">${symbol('movie')}</span>`;
    const title = escape(row.show.title || row.show.name || '');
    const status = () => dialog.querySelector('[role="status"]');
    const say = message => { if(status())status().textContent=uiText(message); };
    const setBusy = value => {
      busy=value;
      for(const b of dialog.querySelectorAll('button:not([data-cal-dismiss])')) b.disabled=value;
      if(!value) updateOptions();
    };
    const nextFor = preference => currentEpisodes()
      .map(episode=>({
        episode,
        date:reminderDateFor(episode,preference)
      }))
      .filter(x=>x.date && +x.date>Date.now())
      .sort((a,b)=>a.date-b.date)[0];

    function updateOptions() {
      const form=dialog.querySelector('form');
      if(!form || busy)return;

      alerts.attachPermissionPanel(form,true);

      const loading=scope==='season' && seasonEpisodes===null;

      const options=dynamicOptions();
      const grid=form.querySelector('.kg-rm-grid');

      if(!options.some(o=>o.id===selectedOption)) {
        selectedOption='';
      }

      grid.innerHTML=options.map(option=>{
        const preference=preferenceForOption(option.id);
        const next=nextFor(preference);

        const disabled=loading ||
          (option.mode==='exact-relative' && !next);

        const preview=next
          ? dateText(next.date)
          : option.requiresTime
            ? ''
            : uiText('Время прошло');

        return `<label class="kg-rm-option">
          <input type="radio" name="reminder-option"
            value="${option.id}"
            aria-label="${label(option.label)}"
            ${selectedOption===option.id?'checked':''}
            ${disabled?'disabled':''}>
          ${symbol(option.icon)}
          <span>
            <strong>${label(option.label)}</strong>
            ${preview?`<small>${escape(preview)}</small>`:''}
          </span>
        </label>`;
      }).join('');

      const needsClock=options.some(
        option=>option.id===selectedOption && option.requiresTime
      );

      form.querySelector('[data-rm-clock]').hidden=!needsClock;

      const preference=preferenceForOption(selectedOption);
      const next=nextFor(preference);

      form.querySelector('[type="submit"]').disabled=
        loading || !next;

      form.querySelector('[data-cal-export]').disabled=
        loading || !next;

      form.querySelector('[data-cal-disable]').disabled=
        !follow.calendarReminderState(row.show,row.episode).active;

      if(loading) {
        say('Загружаем…');
      } else if(!selectedOption || (needsClock && !selectedTime)) {
        say('');
      } else if(!next) {
        say(elapsed);
      } else {
        say('');
      }
    }

    function showSavedReminder(episodes,preference,count) {
      const actual=episodes.map(episode=>({
        episode,date:reminderDateFor(episode,preference)
      })).filter(x=>x.date && +x.date>Date.now())
        .sort((a,b)=>a.date-b.date)[0];

      if(!actual){dialog.close();return;}

      const host=messageHost?.isConnected && messageHost.open
        ? messageHost : document.body;

      const panel=document.createElement('div');
      panel.className='kg-rm-design kg-rm-confirm-overlay';
      confirmationPanel=panel;

      panel.innerHTML=`<div class="kg-rm-confirm" role="dialog" aria-modal="true" aria-label="${label('Напоминание установлено')}">
        <div class="kg-rm-success-icon">${symbol('notifications_active')}<i>${symbol('check')}</i></div>
        <h2>${label('Напоминание установлено')}</h2>
        <p>${label('Время напоминания')} · ${escape(dateText(actual.date))}</p>
        <div class="kg-rm-summary">${poster}<div><strong>${title}</strong>
          <small>${meta(actual.episode)}</small>
          <span>${symbol('schedule')}${escape(dateText(actual.date))}</span>
          ${count>1?`<small>${label('Серий: {count}',{count})}</small>`:''}</div></div>
        <button type="button" class="kg-rm-primary" data-rm-done>${symbol('check_circle')}${label('Готово')}</button>
        <button type="button" class="kg-rm-secondary" data-rm-edit>${symbol('tune')}${label('Изменить время')}</button>
      </div>`;

      const siblings=[...host.children].filter(e=>e!==dialog);
      const oldInert=siblings.map(e=>e.inert);

      host.append(panel);
      siblings.forEach(e=>{e.inert=true;});

      const done=panel.querySelector('[data-rm-done]');
      const edit=panel.querySelector('[data-rm-edit]');

      function closePanel(restoreFocus=true) {
        if(!panel.isConnected)return;

        panel.remove();
        siblings.forEach((e,i)=>{e.inert=oldInert[i];});

        host.removeEventListener('cancel',cancelPanel);
        host.removeEventListener('close',hostClosed);

        if(restoreFocus && opener?.isConnected)opener.focus();
      }

      function cancelPanel(event) {
        event.preventDefault();
        closePanel();
      }

      function hostClosed(){closePanel(false);}

      host.addEventListener('cancel',cancelPanel);
      host.addEventListener('close',hostClosed);

      done.onclick=()=>closePanel();

      edit.onclick=()=>{
        closePanel(false);
        reminder(row,opener?.isConnected?opener:host,{
          scope,seasonEpisodes,reminder:preference
        });
      };

      panel.addEventListener('keydown',event=>{
        if(event.key==='Escape'){
          event.preventDefault();
          event.stopPropagation();
          closePanel();
        }
        if(event.key==='Tab'){
          if(event.shiftKey && document.activeElement===done){
            event.preventDefault();edit.focus();
          } else if(!event.shiftKey && document.activeElement===edit){
            event.preventDefault();done.focus();
          }
        }
      });

      dialog.close();
      done.focus();
    }
    function renderSetup() {
      busy=false;
      dialog.className='kg-cal kg-cal-reminder kg-rm-design';
      dialog.setAttribute('aria-label',uiText('Напомнить о релизе'));
      dialog.innerHTML=`<form class="kg-cal-reminder-form kg-rm-form">
        <div class="kg-rm-handle" aria-hidden="true"></div>
        <header class="kg-rm-header">${poster}<div class="kg-rm-heading">
          <h2>${symbol('notifications_active')}${label('Напоминание о выходе')}</h2>
          <strong>${title}</strong><p class="kg-rm-meta">${meta(row.episode)}</p>
          ${releaseFor(row.episode).precision==='exact'?'':`<small>${label('Точное время выхода неизвестно')}</small>`}
        </div><button type="button" data-cal-dismiss aria-label="${label('Закрыть')}">${symbol('close')}</button></header>
        <div class="kg-cal-reminder-scope kg-rm-scope">
          <label><input type="radio" name="scope" value="episode" ${scope==='episode'?'checked':''}><span>${label('Только этот эпизод')}</span></label>
          <label><input type="radio" name="scope" value="season" ${scope==='season'?'checked':''}><span>${label('Оставшиеся серии сезона')}</span></label>
        </div>
        <fieldset class="kg-rm-times">
          <legend>${label('Когда прислать уведомление')}</legend>
          <div class="kg-rm-grid"></div>
        </fieldset>
        <label data-rm-clock hidden>
          <span>${label('Время напоминания')}</span>
          <input type="time" name="reminder-clock"
            step="60" value="${escape(selectedTime)}"
            aria-label="${label('Время напоминания')}">
        </label>
        <p class="kg-cal-status" role="status" aria-live="polite"></p>
        <button class="kg-rm-primary" type="submit">${symbol('notifications_active')}${label('Сохранить напоминание')}</button>
        <button class="kg-rm-secondary" type="button" data-cal-disable>${symbol('notifications_off')}${label('Отключить напоминание')}</button>
        <button class="kg-rm-secondary" type="button" data-cal-export>${symbol('calendar_month')}${label('Экспортировать напоминание')}</button>
      </form>`;
      const form=dialog.querySelector('form');
      dialog.querySelector('[data-cal-dismiss]').onclick=()=>dialog.close();
      form.addEventListener('change',async event=>{
        say('');

        if(event.target.name==='reminder-option') {
          selectedOption=event.target.value;
        }

        if(event.target.name==='reminder-clock') {
          selectedTime=event.target.value;
        }

        if(event.target.name==='scope') {
          scope=event.target.value;
          const token=++loadToken;
          if(scope==='season' && !seasonEpisodes) {
            updateOptions();
            try {
              const episodes=await calendarEpisodes(row,true);
              if(token!==loadToken || !dialog.open)return;
              seasonEpisodes=episodes;
            } catch {
              if(token!==loadToken || !dialog.open)return;
              scope='episode';form.elements.scope.value=scope;
              say('Не удалось сохранить подписку');
            }
          }
          // Rebuild options for the newly selected episode scope.
        }
        updateOptions();
      });
      async function complete(exportOnly) {
        if(busy)return;
        const preference=preferenceForOption(selectedOption);
        if(!preference || !nextFor(preference)){
          updateOptions();return;
        }

        const fullSeason=scope==='season';
        say('');setBusy(true);
        try {
          if(exportOnly) {
            await exportCalendar(row,fullSeason,preference);
            if(dialog.open)dialog.close();
            return;
          }

          const episodes=await calendarEpisodes(row,fullSeason);
          const result=await follow.applyCalendarReminders(
            row.show,episodes,preference,fullSeason
          );
          if(!dialog.open)return;
          if(result.notificationsDisabled) {
            dialog.close();follow.message('Настройки сохранены. Разрешите уведомления в Android.',opener);
          } else if(!alerts.native()) {
            dialog.close();follow.message('Настройки отслеживания сохранены',opener);
          } else showSavedReminder(
            episodes,preference,result.count
          );
        } catch(error) {
          if(!dialog.open)return;
          say(exportOnly?'Не удалось экспортировать напоминание.':error?.message==='No future reminder time'?elapsed:'Не удалось сохранить подписку');
          setBusy(false);
        }
      }
      form.addEventListener('submit',event=>{event.preventDefault();complete(false);});
      form.querySelector('[data-cal-export]').onclick=()=>complete(true);
      form.querySelector('[data-cal-disable]').onclick=async()=>{
        if(busy)return;
        say('');setBusy(true);
        try {
          const result=await follow.disableCalendarReminder(row.show,row.episode);
          if(!dialog.open)return;
          dialog.close();follow.message(result.notificationsDisabled
            ? 'Напоминание отключено в MOVEN. Отмена уведомления Android не подтверждена.' : 'Напоминание отключено',opener);
        } catch {if(dialog.open){say('Не удалось сохранить подписку');setBusy(false);}}
      };
      updateOptions();
    }
    dialog.addEventListener('close',()=>{++loadToken;dialog.remove();if(!confirmationPanel?.isConnected && opener?.isConnected)opener.focus();},{once:true});
    document.body.append(dialog);
    renderSetup();
    dialog.showModal();
  }

  let page = 0;
  async function load(append = false) {
    const token = ++generation;
    if (!append) { rows = []; page = 0; more = false; }
    phase = apiKey ? 'loading' : 'key';
    render();
    if (!apiKey) return;
    const start = key(dateAt(month, 0, 1));
    const end = key(dateAt(month, 1, 0));
    try {
      const next = page+1;
      const result = tracked ? null : await window.KGSeries.discover({
        'air_date.gte':start, 'air_date.lte':end, sort_by:'popularity.desc', page:next
      });
      if (token !== generation) return;
      const ids = tracked ? window.KGSeries.bookmarkIds() : result.results.filter(movieCatalog.allows).map(show => show.id);
      const incoming = new Map(rows.map(row => [row.id,row]));
      let failed = false;
      for (let index=0; index<ids.length && token === generation; index+=5) {
        const batch = await Promise.allSettled(ids.slice(index,index+5).map(async id => {
          const show = await detail(id);
          if (!show || token !== generation) return null;
          return {show, ...await monthEpisodes(show,start,end)};
        }));
        for (const item of batch) {
          if (item.status === 'rejected') { failed = true; continue; }
          if (!item.value) continue;
          const {show,episodes,failed:seasonFailed} = item.value;
          failed ||= seasonFailed;
          for (const episode of episodes) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(episode?.air_date || '') || episode.air_date < start || episode.air_date > end) continue;
            const id = `${show.id}:${episode.season_number}:${episode.episode_number}`;
            incoming.set(id, {id, show, episode});
          }
        }
      }
      if (token !== generation) return;
      rows = [...incoming.values()].sort((a,b) => a.episode.air_date.localeCompare(b.episode.air_date) || a.show.title.localeCompare(b.show.title));
      if (!failed) page = next;
      more = !!result && next < Math.min(result.total_pages, 500);
      phase = failed ? 'error' : '';
    } catch {
      if (token !== generation) return;
      phase = 'error';
    }
    render();
  }

  function mount(panel, back) {
    root = panel;
    root.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const {calMode,calMonth,calDate,calService,calEpisode,calReminder} = button.dataset;
      if (button.hasAttribute('data-cal-back')) return back();
      if (calMode && tracked !== (calMode === 'tracked')) {
        tracked = calMode === 'tracked'; service = ''; load(); return;
      }
      if (calMonth) {
        month = dateAt(month, Number(calMonth), 1);
        selected = key(month); service = ''; load(); return;
      }
      if (calDate) { selected = calDate; render(); return; }
      if (calService !== undefined) { service = calService; render(); return; }
      if (button.hasAttribute('data-cal-expand')) { expanded = !expanded; render(); return; }
      if (button.hasAttribute('data-cal-more') || button.hasAttribute('data-cal-retry')) { load(true); return; }
      if (calReminder) reminder(rows.find(row => row.id === calReminder),button);
      if (calEpisode) {
        const {show,episode} = rows.find(row => row.id === calEpisode);
        window.KGEpisodePage.open(show, episode, episode.season_number, {opener:button});
      }
    });
    document.addEventListener('kg-bookmark-change', event => {
      if (!root.hidden && tracked && window.KGSeries.isSeriesId(event.detail?.id)) load();
    });
  }

  async function releases(start, end, page) {
    const result = await window.KGSeries.discover({
      'air_date.gte':start, 'air_date.lte':end, sort_by:'popularity.desc', page
    });
    const items = [];
    const shows = result.results.filter(movieCatalog.allows);
    for (let i=0; i<shows.length; i+=5) {
      const batch = await Promise.allSettled(shows.slice(i,i+5).map(async source => {
        const show = await detail(source.id);
        if (!show) return [];
        const {episodes} = await monthEpisodes(show,start,end);
        return episodes.filter(episode => episode.air_date >= start && episode.air_date <= end)
          .map(episode => ({show,episode,service:serviceFor(show)}));
      }));
      for (const item of batch) if (item.status === 'fulfilled') items.push(...item.value);
    }
    return {items,more:page < Math.min(500,result.total_pages || 0)};
  }

  function show() {
    if (!month) { month = new Date(); selected = key(month); }
    details.clear(); seasons.clear();
    load();
  }
  window.KGSeriesCalendar = {mount, show, releases, reminder, exportReminders, buildReminderCalendar, hide:() => { generation++; }};
})();

(() => {
  "use strict";

  const engine =
    typeof module !== "undefined" && module.exports
      ? require("./reminder-time.js")
      : window.KGReminderTime;

  function hasExactTime(release) {
    return !!release &&
      !!engine.parseDate(release.date) &&
      release.precision === "exact" &&
      release.verified === true &&
      typeof release.source === "string" &&
      !!release.source.trim() &&
      Number.isSafeInteger(release.at) &&
      Number.isFinite(new Date(release.at).getTime());
  }

  function optionsFor(releases) {
    const rows = Array.isArray(releases)
      ? releases
      : [releases];

    if (
      !rows.length ||
      rows.some(row=>!row || !engine.parseDate(row.date))
    ) {
      return [];
    }

    if (rows.every(hasExactTime)) {
      return [
        {
          id:"before-15",
          label:"За 15 минут",
          icon:"timer",
          mode:"exact-relative",
          minutesBefore:15
        },
        {
          id:"before-60",
          label:"За 1 час",
          icon:"schedule",
          mode:"exact-relative",
          minutesBefore:60
        },
        {
          id:"at-release",
          label:"В момент выхода",
          icon:"bolt",
          mode:"exact-relative",
          minutesBefore:0
        },
        {
          id:"before-day",
          label:"За 1 день",
          icon:"event",
          mode:"exact-relative",
          minutesBefore:1440
        }
      ];
    }

    return [
      {
        id:"release-day",
        label:"В день выхода",
        icon:"calendar_month",
        mode:"date-relative",
        daysBefore:0,
        requiresTime:true
      },
      {
        id:"previous-day",
        label:"За 1 день",
        icon:"event",
        mode:"date-relative",
        daysBefore:1,
        requiresTime:true
      }
    ];
  }

  function preferenceFor(releases, id, time) {
    const option = optionsFor(releases)
      .find(row=>row.id === id);

    if (!option) return null;

    if (option.mode === "exact-relative") {
      return {
        mode:option.mode,
        minutesBefore:option.minutesBefore
      };
    }

    if (!engine.parseTime(time)) return null;

    return {
      mode:option.mode,
      daysBefore:option.daysBefore,
      time
    };
  }

  function availableFor(
    releases,
    id,
    time,
    now = Date.now()
  ) {
    const rows = Array.isArray(releases)
      ? releases
      : [releases];

    const preference = preferenceFor(rows,id,time);

    if (!preference) return [];

    return rows.map(release=>
      engine.resolve(release,preference,now)
    ).filter(Boolean);
  }

  const api = Object.freeze({
    hasExactTime,
    optionsFor,
    preferenceFor,
    availableFor
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    window.KGReminderOptions = api;
  }
})();

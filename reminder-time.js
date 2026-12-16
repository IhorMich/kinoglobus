(() => {
  "use strict";

  function parseDate(value) {
    if (
      typeof value !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) return null;

    const [year, month, day] = value.split("-").map(Number);

    if (year < 1000 || year > 9999) return null;

    const date = new Date(Date.UTC(year, month - 1, day));

    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) return null;

    return date;
  }

  function parseTime(value) {
    if (
      typeof value !== "string" ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ) return null;

    return value.split(":").map(Number);
  }

  function shiftDate(value, days) {
    const date = parseDate(value);

    if (!date || !Number.isInteger(days)) return null;

    date.setUTCDate(date.getUTCDate() + days);

    const year = date.getUTCFullYear();

    if (year < 1000 || year > 9999) return null;

    return [
      year,
      date.getUTCMonth() + 1,
      date.getUTCDate()
    ].map((v, i) => String(v).padStart(i ? 2 : 4, "0"))
      .join("-");
  }

  function localTimestamp(date, time) {
    const day = parseDate(date);
    const clock = parseTime(time);

    if (!day || !clock) return null;

    const [hour, minute] = clock;

    const local = new Date(
      day.getUTCFullYear(),
      day.getUTCMonth(),
      day.getUTCDate(),
      hour,
      minute,
      0,
      0
    );

    if (
      local.getFullYear() !== day.getUTCFullYear() ||
      local.getMonth() !== day.getUTCMonth() ||
      local.getDate() !== day.getUTCDate() ||
      local.getHours() !== hour ||
      local.getMinutes() !== minute
    ) return null;

    return local.getTime();
  }

  function resolve(release, preference, now = Date.now()) {
    if (!release || !preference) return null;
    if (!Number.isFinite(now)) return null;

    if (!parseDate(release.date)) return null;

    let at;
    let reminderDate = null;

    if (preference.mode === "date-relative") {
      const days = preference.daysBefore;

      if (![0, 1, 7].includes(days)) return null;

      reminderDate = shiftDate(release.date, -days);
      at = localTimestamp(reminderDate, preference.time);

    } else if (preference.mode === "custom") {
      reminderDate = preference.date;
      at = localTimestamp(reminderDate, preference.time);

    } else if (preference.mode === "exact-relative") {
      const minutes = preference.minutesBefore;

      if (![0, 15, 30, 60, 120, 1440, 10080].includes(minutes)) {
        return null;
      }

      if (
        release.precision !== "exact" ||
        typeof release.source !== "string" ||
        !release.source.trim() ||
        !Number.isSafeInteger(release.at) ||
        !Number.isFinite(new Date(release.at).getTime())
      ) return null;

      at = release.at - minutes * 60000;

    } else {
      return null;
    }

    if (!Number.isFinite(at) || at <= now) return null;

    return {
      at,
      mode: preference.mode,
      releaseDate: release.date,
      reminderDate,
      time: preference.mode === "exact-relative"
        ? null
        : preference.time,
      precision: preference.mode === "exact-relative"
        ? "exact"
        : "date"
    };
  }

  const api = Object.freeze({
    parseDate,
    parseTime,
    shiftDate,
    localTimestamp,
    resolve
  });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    window.KGReminderTime = api;
  }
})();

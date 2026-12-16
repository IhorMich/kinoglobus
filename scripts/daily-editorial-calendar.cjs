"use strict";

const {createHash} = require("node:crypto");
const publishedCalendar = require("../daily-editorial.js");

const POLICY = Object.freeze({
  movie: Object.freeze({
    minRating: 7,
    minVotes: 300
  }),
  tv: Object.freeze({
    minRating: 7,
    minVotes: 100
  })
});

const DAY = 86400000;
const REPEAT_INTERVAL = 365 * DAY;

function dateStamp(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error("Invalid UTC date: " + value);
  }

  const time = Date.parse(value + "T00:00:00Z");

  if (
    !Number.isFinite(time) ||
    new Date(time).toISOString().slice(0,10) !== value
  ) {
    throw new Error("Invalid UTC date: " + value);
  }

  return time;
}

function addDays(date, amount) {
  return new Date(
    dateStamp(date) + amount * DAY
  ).toISOString().slice(0,10);
}

function normalizeCandidate(row, type, asOf) {
  const policy = POLICY[type];

  if (!policy) {
    throw new Error("Unknown media type");
  }

  const cutoff = dateStamp(asOf);

  if (!row || typeof row !== "object") {
    return null;
  }

  if (row.media_type && row.media_type !== type) {
    return null;
  }

  // Strict editorial policy: adult exclusion.
  if (row.adult !== false) {
    return null;
  }

  if (
    !Number.isSafeInteger(row.id) ||
    row.id <= 0 ||
    row.id >= 1000000000000
  ) {
    return null;
  }

  if (
    !Number.isFinite(row.vote_average) ||
    row.vote_average < policy.minRating ||
    row.vote_average > 10
  ) {
    return null;
  }

  if (
    !Number.isSafeInteger(row.vote_count) ||
    row.vote_count < policy.minVotes
  ) {
    return null;
  }

  const release = type === "movie"
    ? row.release_date
    : row.first_air_date;

  let releasedAt;

  try {
    releasedAt = dateStamp(release);
  } catch {
    return null;
  }

  if (releasedAt > cutoff) {
    return null;
  }

  // Path eligibility only.
  // Actual resolution and availability are checked
  // by the later TMDB collection pipeline.

  if (
    typeof row.backdrop_path !== "string" ||
    !/^\/[\w.-]+\.(jpg|jpeg|png|webp)$/i.test(
      row.backdrop_path
    )
  ) {
    return null;
  }

  const genres = [
    ...(Array.isArray(row.genre_ids)
      ? row.genre_ids : []),
    ...(Array.isArray(row.genres)
      ? row.genres.map(genre => genre?.id) : [])
  ];

  const countries = [
    ...(Array.isArray(row.origin_country)
      ? row.origin_country : []),
    ...(Array.isArray(row.production_countries)
      ? row.production_countries.map(
          country => country?.iso_3166_1
        ) : [])
  ];

  return {
    id: row.id,
    type,
    release,
    rating: row.vote_average,
    votes: row.vote_count,
    backdrop: row.backdrop_path,

    genres: [...new Set(
      genres.filter(id =>
        Number.isSafeInteger(id) && id > 0
      )
    )].sort((a,b)=>a-b),

    countries: [...new Set(
      countries.filter(code =>
        typeof code === "string" &&
        /^[A-Z]{2}$/.test(code)
      )
    )].sort(),

    decade:
      Math.floor(Number(release.slice(0,4))/10)*10
  };
}

function buildPool(rows, type, asOf) {
  if (!Array.isArray(rows)) {
    throw new Error("Candidate pool must be an array");
  }

  if (!POLICY[type]) {
    throw new Error("Unknown media type");
  }

  dateStamp(asOf);

  const unique = new Map();

  for (const row of rows) {
    const candidate = normalizeCandidate(
      row,type,asOf
    );

    if (!candidate) continue;

    const previous = unique.get(candidate.id);

    if (
      previous &&
      JSON.stringify(previous) !==
        JSON.stringify(candidate)
    ) {
      throw new Error(
        "Conflicting candidate: " +
        type + ":" + candidate.id
      );
    }

    unique.set(candidate.id,candidate);
  }

  return [...unique.values()]
    .sort((a,b)=>a.id-b.id);
}

function overlap(left,right) {
  return left.some(value => right.includes(value));
}

function diversityPenalty(candidate, recent) {
  let penalty = 0;

  // Prefer diversity over the preceding seven days.
  // Recent overlaps carry more weight.

  for (let i=0;i<recent.length;i++) {
    const previous = recent[i];
    const weight = i+1;

    if (overlap(candidate.genres,previous.genres)) {
      penalty += 3*weight;
    }

    if (
      overlap(
        candidate.countries,
        previous.countries
      )
    ) {
      penalty += 3*weight;
    }

    if (candidate.decade === previous.decade) {
      penalty += weight;
    }
  }

  return penalty;
}

function deterministicRank(date,type,id) {
  return createHash("sha256")
    .update(`MOVEN-EDITORIAL-V1:${date}:${type}:${id}`)
    .digest("hex");
}

function lastShowings(previousEntries,start) {
  const movies = new Map();
  const series = new Map();

  function record(date,movieId,tvId) {
    const time = dateStamp(date);
    if (
      time >= start ||
      !Number.isSafeInteger(movieId) || movieId < 1 ||
      !Number.isSafeInteger(tvId) || tvId < 1
    ) {
      throw new Error("Invalid previous calendar entry: " + date);
    }

    movies.set(movieId,Math.max(time,movies.get(movieId) ?? -Infinity));
    series.set(tvId,Math.max(time,series.get(tvId) ?? -Infinity));
  }

  // Regenerating the published period must preserve its original inputs.
  const publishedEnd = dateStamp(publishedCalendar.info.endDate);
  if (start > publishedEnd && start - publishedEnd < REPEAT_INTERVAL) {
    const first = Math.max(
      dateStamp(publishedCalendar.info.startDate),
      start - REPEAT_INTERVAL + DAY
    );
    for (let time=first;time<=publishedEnd;time+=DAY) {
      const {date,movie,tv} = publishedCalendar.getDay(new Date(time));
      record(date,movie.id,tv.id);
    }
  }

  for (const {date,movieId,tvId} of previousEntries) {
    record(date,movieId,tvId);
  }

  return {movies,series};
}

function schedulePool(pool,type,startDate,days,lastShown) {
  if (pool.length < days) {
    throw new Error(
      `Insufficient ${type} candidates: ` +
      `${pool.length}/${days}`
    );
  }

  const used = new Set();
  const selected = [];

  for (let day=0;day<days;day++) {
    const date = addDays(startDate,day);
    const latestAllowed = dateStamp(date) - REPEAT_INTERVAL;
    const recent = selected.slice(-7);

    let best = null;

    for (const candidate of pool) {
      if (
        used.has(candidate.id) ||
        (lastShown.get(candidate.id) ?? -Infinity) > latestAllowed
      ) continue;

      const penalty = diversityPenalty(
        candidate,recent
      );

      const rank = deterministicRank(
        date,type,candidate.id
      );

      if (
        !best ||
        penalty < best.penalty ||
        (
          penalty === best.penalty &&
          rank < best.rank
        )
      ) {
        best = {candidate,penalty,rank};
      }
    }

    if (!best) {
      throw new Error(
        "Calendar exhausted: " + type
      );
    }

    used.add(best.candidate.id);
    selected.push(best.candidate);
  }

  return selected;
}

function buildCalendar({
  asOf,
  startDate,
  days=365,
  movies,
  series,
  // Rows from any prior unpublished schedules, in the same format as entries.
  previousEntries=[]
}) {
  const cutoff = dateStamp(asOf);
  const start = dateStamp(startDate);

  if (start < cutoff) {
    throw new Error(
      "Calendar starts before candidate snapshot"
    );
  }

  if (
    !Number.isSafeInteger(days) ||
    days < 1 ||
    days > 365
  ) {
    throw new Error("Invalid calendar length");
  }

  const moviePool = buildPool(
    movies,"movie",asOf
  );

  const tvPool = buildPool(
    series,"tv",asOf
  );

  const history = lastShowings(previousEntries,start);
  const movieSchedule = schedulePool(
    moviePool,"movie",startDate,days,history.movies
  );

  const tvSchedule = schedulePool(
    tvPool,"tv",startDate,days,history.series
  );

  return {
    schemaVersion: 1,
    policyVersion: "MOVEN-EDITORIAL-V1",
    timezone: "UTC",
    asOf,
    startDate,
    days,

    entries: movieSchedule.map((movie,index)=>({
      date: addDays(startDate,index),
      movieId: movie.id,
      tvId: tvSchedule[index].id
    }))
  };
}

module.exports = {
  POLICY,
  dateStamp,
  addDays,
  normalizeCandidate,
  buildPool,
  diversityPenalty,
  buildCalendar
};

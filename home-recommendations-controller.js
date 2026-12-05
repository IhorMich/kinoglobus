(() => {
"use strict";
const recommendationCacheV2 = (() => {
"use strict";

const VERSION = 2;
const TTL = 24 * 60 * 60 * 1000;

function cacheKey(type) {
  if (type === "movie") {
    return "kgHomePersonalMovieCache";
  }

  if (type === "tv") {
    return "kgHomePersonalTvCache";
  }

  throw new Error("Invalid media type");
}

function identity(item) {
  const value = item?.id;

  if (typeof value !== "number" &&
      typeof value !== "string") {
    return null;
  }

  if (typeof value === "string" &&
      !/^[0-9]+$/.test(value)) {
    return null;
  }

  const id = Number(value);

  return Number.isSafeInteger(id) && id > 0
    ? String(id)
    : null;
}

function validItems(items, seen) {
  if (!Array.isArray(items)) return false;

  for (const item of items) {
    const id = identity(item);

    if (id === null || seen.has(id)) {
      return false;
    }

    seen.add(id);
  }

  return true;
}

function validPagination(value) {
  if (value === null) return true;

  if (!value ||
      !Array.isArray(value.state) ||
      typeof value.hasMore !== "boolean" ||
      typeof value.exhausted !== "boolean" ||
      !Number.isSafeInteger(value.failed)) {
    return false;
  }

  const seen = new Set();

  for (const row of value.state) {
    if (!row ||
        typeof row.key !== "string" ||
        !row.key ||
        seen.has(row.key) ||
        typeof row.endpoint !== "string" ||
        !row.params ||
        typeof row.params !== "object" ||
        Array.isArray(row.params) ||
        row.params.page !== 1 ||
        !Number.isSafeInteger(row.nextPage) ||
        row.nextPage < 1 ||
        row.nextPage > 500 ||
        typeof row.exhausted !== "boolean" ||
        !(row.error === null ||
          typeof row.error === "string") ||
        !(row.totalPages === null ||
          (Number.isSafeInteger(row.totalPages) &&
           row.totalPages >= 0 &&
           row.totalPages <= 500))) {
      return false;
    }

    const expectedKey = JSON.stringify([
      row.endpoint,
      Object.entries(row.params)
        .filter(([key]) => key !== "page")
        .sort(([a], [b]) => a.localeCompare(b))
    ]);

    if (row.key !== expectedKey) return false;

    if (row.totalPages === null &&
        (row.nextPage !== 1 || row.exhausted)) {
      return false;
    }

    if (row.totalPages !== null &&
        ((!row.exhausted &&
          row.nextPage > row.totalPages) ||
         (row.exhausted &&
          row.nextPage < row.totalPages))) {
      return false;
    }

    if (row.exhausted && row.error !== null) {
      return false;
    }

    seen.add(row.key);
  }

  return (
    value.hasMore ===
      value.state.some(row => !row.exhausted) &&
    value.exhausted ===
      value.state.every(row => row.exhausted) &&
    value.failed ===
      value.state.filter(row => row.error !== null).length
  );
}

function validate(value, type, key, now = Date.now()) {
  cacheKey(type);

  if (!value ||
      value.version !== VERSION ||
      value.type !== type ||
      typeof key !== "string" ||
      !key ||
      value.key !== key ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(value.savedAt) ||
      value.savedAt < 0 ||
      value.savedAt > now ||
      now - value.savedAt >= TTL) {
    return false;
  }

  const seen = new Set();

  if (!validItems(value.items, seen) ||
      !validItems(value.partialItems, seen) ||
      !validItems(value.exactPendingItems, seen) ||
      !validItems(value.partialPendingItems, seen) ||
      !validPagination(value.exactPagination) ||
      !validPagination(value.partialPagination)) {
    return false;
  }

  if (type !== "movie" &&
      (value.exactPendingItems.length ||
       value.partialPendingItems.length)) {
    return false;
  }

  if ((value.items.length ||
       value.exactPendingItems.length) &&
      value.exactPagination === null) {
    return false;
  }

  if ((value.partialItems.length ||
       value.partialPendingItems.length) &&
      value.partialPagination === null) {
    return false;
  }

  if (value.partialPagination !== null &&
      (value.exactPagination?.exhausted !== true ||
       value.exactPagination.failed !== 0 ||
       value.exactPendingItems.length !== 0)) {
    return false;
  }

  for (const pagination of [
    value.exactPagination,
    value.partialPagination
  ]) {
    if (pagination === null) continue;

    if (pagination.state.some(
      row => row.endpoint !== `discover/${type}`
    )) {
      return false;
    }
  }

  return true;
}

function read(storage, type, key, now = Date.now()) {
  try {
    const raw = storage.getItem(cacheKey(type));

    if (raw === null) return null;

    const value = JSON.parse(raw);

    return validate(value, type, key, now)
      ? value
      : null;
  } catch {
    return null;
  }
}

function write(storage, type, key, value, now = Date.now()) {
  try {
    if (!validate(value, type, key, now)) {
      return false;
    }

    storage.setItem(
      cacheKey(type),
      JSON.stringify(value)
    );

    return true;
  } catch {
    return false;
  }
}


return Object.freeze({
  VERSION,
  TTL,
  cacheKey,
  validate,
  validPagination,
  read,
  write
});
})();
const recommendationAccumulation = (() => {
"use strict";

function itemIdentity(item) {
  const value = item?.id;

  if (typeof value !== "number" &&
      typeof value !== "string") {
    return null;
  }

  if (typeof value === "string" &&
      !/^[0-9]+$/.test(value)) {
    return null;
  }

  const id = Number(value);

  return Number.isSafeInteger(id) && id > 0
    ? String(id)
    : null;
}

function appendUnique(existing, incoming, excluded = []) {
  if (!Array.isArray(existing) ||
      !Array.isArray(incoming) ||
      !Array.isArray(excluded)) {
    throw new Error("Invalid accumulation input");
  }

  const blocked = new Set(
    excluded.map(itemIdentity).filter(Boolean)
  );

  const seen = new Set();
  const items = [];

  let added = 0;
  let duplicates = 0;
  let rejected = 0;
  let excludedCount = 0;

  function append(item, isIncoming) {
    const key = itemIdentity(item);

    if (key === null) {
      rejected++;
      return;
    }

    if (blocked.has(key)) {
      excludedCount++;
      return;
    }

    if (seen.has(key)) {
      duplicates++;
      return;
    }

    seen.add(key);
    items.push(item);

    if (isIncoming) added++;
  }

  for (const item of existing) {
    append(item, false);
  }

  for (const item of incoming) {
    append(item, true);
  }

  return {
    items,
    added,
    duplicates,
    rejected,
    excluded: excludedCount
  };
}


return Object.freeze({
  itemIdentity,
  appendUnique
});
})();

/* Automatic personal recommendations loading. */

(() => {
  "use strict";

  if (window.KGHomeRecommendationsController) return;

  function createController(mediaType) {
    const isTV = mediaType === "tv";

    const CACHE_KEY = isTV
      ? "kgHomePersonalTvCache"
      : "kgHomePersonalMovieCache";

    function canLoad() {
      if (!isTV) return true;

      const page = document.getElementById("view-series");

      return Boolean(
        page &&
        !page.hidden &&
        window.KGSeries?.active
      );
    }

    function canSearchPartial(preferences) {
      const engine = window.KGPersonalRecommendations;

      const profile = engine.buildPreferenceProfile(
        preferences, mediaType, engine.DEFAULT_MODEL
      );

      return profile.active &&
        ["genres", "countries", "decades"]
          .filter(key => profile.effective[key].length > 0)
          .length >= 2;
    }

    function buildUIState(entry, allowed, preferences) {
      if (!entry) return null;

      const exactComplete =
        entry.exactPagination?.exhausted === true &&
        entry.exactPagination.failed === 0 &&
        entry.exactPendingItems.length === 0;

      const partialStarted =
        entry.partialPagination !== null;

      const partialComplete =
        partialStarted &&
        entry.partialPagination.exhausted === true &&
        entry.partialPagination.failed === 0 &&
        entry.partialPendingItems.length === 0;

      const exactIds = new Set(
        entry.items.map(item => String(item.id))
      );

      const partialIds = new Set(
        entry.partialItems.map(item => String(item.id))
      );

      const exactVisibleIds = allowed
        .filter(item => exactIds.has(String(item.id)))
        .map(item => String(item.id));

      const partialVisibleIds = allowed
        .filter(item => partialIds.has(String(item.id)))
        .map(item => String(item.id));

      const nextAction = !exactComplete
        ? "exact"
        : !canSearchPartial(preferences)
          ? null
          : !partialStarted
            ? "start-partial"
            : !partialComplete
              ? "partial"
              : null;

      return {
        key: entry.key,
        exactIds: exactVisibleIds,
        partialIds: partialVisibleIds,
        exactComplete,
        partialStarted,
        partialComplete,
        nextAction
      };
    }

    function showItems(items, uiState) {
      if (isTV) {
        KGHomeRecommendations.showSeries(items, uiState);
      } else {
        KGHomeRecommendations.showMovie(items, uiState);
      }
    }

    function hideItems() {
      if (isTV) {
        KGHomeRecommendations.hideSeries();
      } else {
        KGHomeRecommendations.hideMovie();
      }
    }
    const CACHE_VERSION = recommendationCacheV2.VERSION;
    const CACHE_TTL = recommendationCacheV2.TTL;

    let generation = 0;
    let pending = null;
    let displayedKey = null;
    let displayedItems = null;
    let displayedUIState = null;
    let displayedSource = null;
    let memoryCache = null;
    let memoryOnly = false;

    const PREFERENCE_DEBOUNCE = 500;
    let preferenceTimer = null;
    let scheduledContext = null;

    function cancelScheduledRefresh() {
      if (preferenceTimer !== null) {
        clearTimeout(preferenceTimer);
      }

      preferenceTimer = null;
      scheduledContext = null;
    }

    function getContext() {
      const preferences = KGPersonalPreferences.get();

      const profile = KGPersonalRecommendations
        .buildPreferenceProfile(preferences, mediaType);

      const hideWatched =
        KGViewingPreferences.get("recommendations");

      const today = new Date().toISOString().slice(0, 10);

      const key = JSON.stringify({
        today,
        genres: [...profile.effective.genres].sort(),
        countries: [...profile.effective.countries].sort(),
        decades: [...profile.effective.decades].sort(),
        language: filmLocale
      });

      return {
        preferences,
        active: profile.active && Boolean(apiKey),
        apiKey,
        hideWatched,
        today,
        key
      };
    }

    function sameDataContext(a, b) {
      return a.key === b.key &&
        a.apiKey === b.apiKey &&
        a.active === b.active;
    }

    function sameDisplayContext(a, b) {
      return sameDataContext(a, b) &&
        a.hideWatched === b.hideWatched;
    }

    function validCache(entry, context) {
      return recommendationCacheV2.validate(
        entry, mediaType, context.key, Date.now()
      ) &&
        ["ready", "partial", "empty"].includes(entry.status) &&
        [...entry.items, ...entry.partialItems].every(item =>
          Number.isSafeInteger(item.id) &&
          item.id > 0 &&
          (!isTV || (
            KGSeries.isSeriesId(item.id) &&
            item.media_type === "tv"
          ))
        );
    }

    function readCache(context) {
      let raw;

      try {
        raw = localStorage.getItem(CACHE_KEY);
      } catch {
        return validCache(memoryCache, context)
          ? memoryCache
          : null;
      }

      if (raw === null) {
        return validCache(memoryCache, context)
          ? memoryCache
          : null;
      }

      try {
        const entry = JSON.parse(raw);

        if (memoryOnly &&
            validCache(memoryCache, context) &&
            (!validCache(entry, context) ||
              memoryCache.savedAt >= entry.savedAt)) {
          return memoryCache;
        }

        if (!validCache(entry, context)) return null;

        memoryCache = entry;
        memoryOnly = false;
        return entry;
      } catch {
        return null;
      }
    }

    function exactComplete(entry) {
      return Boolean(
        entry &&
        entry.exactPagination?.exhausted === true &&
        entry.exactPagination.failed === 0 &&
        entry.exactPendingItems.length === 0
      );
    }

    function mergeSearchState(
      context, result, previous = null, mode = "exact"
    ) {
      if (!result.pagination ||
          !Array.isArray(result.pendingItems) ||
          result.status === "unavailable") {
        return null;
      }

      if (mode !== "exact" && mode !== "partial") {
        throw new Error("Invalid search mode");
      }

      if (previous && !validCache(previous, context)) {
        throw new Error("Invalid previous search state");
      }

      if (mode === "partial" && !exactComplete(previous)) {
        throw new Error("Exact search incomplete");
      }

      if (mode === "exact" && previous?.partialPagination) {
        throw new Error("Exact search already completed");
      }

      const entry = previous
        ? {...previous}
        : {
            version: CACHE_VERSION,
            type: mediaType,
            key: context.key,
            items: [],
            partialItems: [],
            exactPendingItems: [],
            partialPendingItems: [],
            exactPagination: null,
            partialPagination: null
          };

      const partial = mode === "partial";

      const itemKey = partial ? "partialItems" : "items";

      const queueKey = partial
        ? "partialPendingItems"
        : "exactPendingItems";

      const cursorKey = partial
        ? "partialPagination"
        : "exactPagination";

      const excluded = partial ? entry.items : [];

      entry[itemKey] =
        recommendationAccumulation.appendUnique(
          entry[itemKey],
          result.items,
          excluded
        ).items;

      entry[queueKey] =
        recommendationAccumulation.appendUnique(
          [],
          result.pendingItems,
          [...excluded, ...entry[itemKey]]
        ).items;

      entry[cursorKey] = result.pagination;
      entry.savedAt = Date.now();

      entry.status =
        result.status === "partial"
          ? "partial"
          : entry.items.length || entry.partialItems.length
            ? "ready"
            : "empty";

      if (!validCache(entry, context)) {
        throw new Error("Invalid merged search state");
      }

      return entry;
    }

    function writeCache(
      context, result, previous = null, mode = "exact"
    ) {
      const entry = mergeSearchState(
        context, result, previous, mode
      );

      if (!entry) return null;

      memoryCache = entry;

      memoryOnly = !recommendationCacheV2.write(
        localStorage,
        mediaType,
        context.key,
        entry,
        Date.now()
      );

      return entry;
    }

    function display(
      context, items, savedAt,
      status = "ready", cacheable = true
    ) {
      const watchedChecker =
        isTV && context.hideWatched
          ? window.KGSeries?.createWatchedChecker?.()
          : null;

      const allowed =
        window.KGPersonalRecommendations.filterCandidates(
          items,
          isTV ? "tv" : "movie",
          {
            allows: film => movieCatalog.allows(film),

            hideWatched: Boolean(context.hideWatched),

            isWatched: id =>
              watchedChecker &&
              window.KGSeries.isSeriesId(id)
                ? watchedChecker(id)
                : KGIsFilmWatched(id)
          }
        ).items;

      const uiState = buildUIState(
        readCache(context), allowed, context.preferences
      );

      const unchanged =
        JSON.stringify(displayedUIState) ===
          JSON.stringify(uiState) &&
        displayedItems !== null &&
        displayedItems.length === allowed.length &&
        displayedItems.every(
          (film, index) =>
            film === allowed[index] ||
            JSON.stringify(film) ===
              JSON.stringify(allowed[index])
        );

      if (!unchanged) {
        if (allowed.length || uiState?.nextAction ||
            (context.hideWatched && items.length &&
             uiState?.key)) {
          showItems(allowed, uiState);
        } else {
          hideItems();
        }
      }

      displayedItems = allowed;
      displayedUIState = uiState;

      displayedSource = {
        context,
        items,
        savedAt,
        status,
        cacheable
      };

      displayedKey = cacheable
        ? {...context, savedAt}
        : null;

      return allowed;
    }

    function clearDisplay() {
      displayedKey = null;
      displayedItems = null;
      displayedUIState = null;
      displayedSource = null;
      hideItems();
    }

    function invalidatePending() {
      const previous = pending;

      generation++;
      pending = null;

      previous?.controller?.abort();

      return generation;
    }

    function hide() {
      cancelScheduledRefresh();
      invalidatePending();
      clearDisplay();
    }

    function restoreDisplayed(context) {
      const source = displayedSource;

      if (!source ||
          !sameDataContext(source.context, context)) {
        return null;
      }

      const items = display(
        context,
        source.items,
        source.savedAt,
        source.status,
        source.cacheable
      );

      return {
        active: true,
        status: source.status,
        source: "displayed",
        items
      };
    }

    function continuationPlan(entry, mode, preferences) {
      if (!entry ||
          (mode !== "exact" && mode !== "partial")) {
        return null;
      }

      if (mode === "partial" &&
          (!exactComplete(entry) ||
           !canSearchPartial(preferences))) {
        return null;
      }

      if (mode === "exact" && entry.partialPagination) {
        return null;
      }

      const partial = mode === "partial";

      const pagination = partial
        ? entry.partialPagination
        : entry.exactPagination;

      const pendingItems = partial
        ? entry.partialPendingItems
        : entry.exactPendingItems;

      if (pagination?.exhausted === true &&
          pagination.failed === 0 &&
          pendingItems.length === 0) {
        return null;
      }

      return {
        mode,
        pageState: pagination?.state,
        pendingItems
      };
    }

    async function refresh(force = false, mode = null) {
      const context = getContext();

      if (!context.active) {
        hide();
        return;
      }

      if (!canLoad()) {
        cancelScheduledRefresh();

        if (pending &&
            !sameDataContext(pending.context, context)) {
          invalidatePending();
        }

        if (displayedSource &&
            !sameDataContext(displayedSource.context, context)) {
          clearDisplay();
        }

        return;
      }

      if (!force && scheduledContext &&
          sameDataContext(scheduledContext, context)) {
        return;
      }

      cancelScheduledRefresh();

      if (!force && pending &&
          sameDataContext(pending.context, context)) {
        return pending.promise;
      }

      if (!force && displayedKey &&
          sameDisplayContext(displayedKey, context) &&
          Date.now() - displayedKey.savedAt < CACHE_TTL) {
        return;
      }

      const previous = mode ? readCache(context) : null;

      const plan = mode
        ? continuationPlan(previous, mode, context.preferences)
        : null;

      if (mode && !plan) return;

      if (mode && pending &&
          sameDataContext(pending.context, context)) {
        return pending.promise;
      }

      const token = invalidatePending();

      const preserveDisplay =
        displayedSource &&
        sameDataContext(
          displayedSource.context, context
        );

      if (!preserveDisplay) {
        clearDisplay();
      } else {
        restoreDisplayed(context);
      }

      if (!force) {
        const cached = readCache(context);

        if (cached) {
          const items = display(
            context,
            [...cached.items, ...cached.partialItems],
            cached.savedAt,
            cached.status
          );

          return {
            active: true,
            status: cached.status,
            source: "cache",
            items
          };
        }
      }

      const controller = new AbortController();

      function ensureCurrentRequest() {
        if (controller.signal.aborted) {
          throw new DOMException(
            "Request aborted", "AbortError"
          );
        }

        if (token !== generation ||
            !sameDataContext(context, getContext())) {
          throw new Error(
            "Obsolete recommendation request"
          );
        }
      }

      const task = (async () => {
        try {
          const result = await KGPersonalRecommendations
            .getRecommendations(
              context.preferences, mediaType,
              {
                language: filmLocale,
                today: context.today,
                matchMode: plan?.mode || "exact",
                pagination: true,
                trackPending: true,
                pageState: plan?.pageState,
                pendingItems: plan?.pendingItems || [],
                signal: controller.signal,

                request: async (endpoint, params) => {
                  ensureCurrentRequest();
                  return requestTmdb(endpoint, params, {
                    signal: controller.signal
                  });
                },

                normalize: isTV
                  ? item => localizeFilmListItem(
                      KGSeries.normalize(item)
                    )
                  : localizeFilmListItem,

                allows: film =>
                  movieCatalog.allows(film),

                loadCountries: async id => {
                  ensureCurrentRequest();
                  return isTV
                    ? []
                    : KGHomeMetadata.loadCountries(id);
                },

                getFranchise: id =>
                  isTV
                  ? null
                  : KGHomeMetadata.getFranchise(id),

                hideWatched: false,

                isWatched: id =>
                  KGIsFilmWatched(id)
              }
            );

          const currentContext = getContext();

          if (controller.signal.aborted ||
              token !== generation ||
              !sameDataContext(context, currentContext)) {
            return;
          }

          const cached = writeCache(
            context,
            result,
            previous,
            plan?.mode || "exact"
          );

          if (!cached) {
            const fallback = readCache(context);

            if (fallback) {
              const items = display(
                currentContext,
                [...fallback.items, ...fallback.partialItems],
                fallback.savedAt,
                fallback.status
              );

              return {
                active: true,
                status: fallback.status,
                source: "cache",
                fallback: true,
                items
              };
            }
          }

          if (cached || result.items.length) {
            const items = display(
              currentContext,
              cached
                ? [...cached.items, ...cached.partialItems]
                : result.items,
              cached?.savedAt || Date.now(),
              cached?.status || result.status,
              Boolean(cached)
            );

            return {
              ...result,
              source: "network",
              items
            };
          }

          if (result.status === "unavailable") {
            const restored =
              restoreDisplayed(currentContext);

            if (restored) {
              return {
                ...restored,
                fallback: true
              };
            }
          }

          clearDisplay();

          return {
            ...result,
            source: "network"
          };

        } catch (error) {
          if (controller.signal.aborted) return;

          const currentContext = getContext();

          if (token === generation &&
              sameDataContext(context, currentContext)) {
            const fallback = readCache(context);

            if (fallback) {
              const items = display(
                currentContext,
                [...fallback.items, ...fallback.partialItems],
                fallback.savedAt,
                fallback.status
              );

              return {
                active: true,
                status: fallback.status,
                source: "cache",
                fallback: true,
                items
              };
            }

            const restored =
              restoreDisplayed(currentContext);

            if (restored) {
              return {
                ...restored,
                fallback: true
              };
            }

            clearDisplay();

            console.warn(
              "[Moven] Recommendations unavailable",
              error
            );
          }
        } finally {
          if (token === generation) {
            pending = null;
          }
        }
      })();

      pending = {
        context,
        promise: task,
        controller
      };

      return task;
    }

    async function redisplay() {
      const context = getContext();

      if (!context.active) {
        hide();
        return;
      }

      const restored = restoreDisplayed(context);

      if (restored) return restored;

      if (pending &&
          sameDataContext(pending.context, context)) {
        return pending.promise;
      }

      if (displayedSource &&
          !sameDataContext(
            displayedSource.context, context
          )) {
        clearDisplay();
      }

      const cached = readCache(context);

      if (!cached) return;

      const items = display(
        context,
        [...cached.items, ...cached.partialItems],
        cached.savedAt,
        cached.status
      );

      return {
        active: true,
        status: cached.status,
        source: "cache",
        items
      };
    }

    function continueSearch(mode = "exact") {
      return refresh(true, mode);
    }

    /* Controller API is exposed below. */


    function refreshAutomatically() {
      refresh().catch(error => {
        console.warn(
          "[Moven] Automatic recommendations refresh failed",
          error
        );
      });
    }

    function redisplayAutomatically() {
      redisplay().catch(error => {
        console.warn(
          "[Moven] Automatic recommendations redisplay failed",
          error
        );
      });
    }

    function preferencesChanged() {
      const context = getContext();

      if (!context.active) {
        hide();
        return;
      }

      if (scheduledContext &&
          sameDataContext(scheduledContext, context)) {
        return;
      }

      cancelScheduledRefresh();

      if (pending &&
          !sameDataContext(pending.context, context)) {
        invalidatePending();
      }

      if (displayedSource &&
          !sameDataContext(
            displayedSource.context, context
          )) {
        clearDisplay();
      }

      if (!canLoad()) return;

      if (
        (pending &&
          sameDataContext(pending.context, context)) ||
        (displayedKey &&
          sameDisplayContext(displayedKey, context) &&
          Date.now() - displayedKey.savedAt < CACHE_TTL) ||
        readCache(context)
      ) {
        refreshAutomatically();
        return;
      }

      scheduledContext = context;

      preferenceTimer = setTimeout(() => {
        preferenceTimer = null;
        scheduledContext = null;

        refreshAutomatically();
      }, PREFERENCE_DEBOUNCE);
    }

    window.addEventListener(
      "kg:personal-preferences-changed",
      preferencesChanged
    );

    window.addEventListener(
      "kg:viewing-preferences-changed",
      event => {
        if (event.detail?.scope === "recommendations") {
          redisplayAutomatically();
        }
      }
    );

    document.addEventListener(
      "kg:watched-change",
      event => {
        if ((event.detail?.mediaType === "tv") !== isTV) {
          return;
        }

        if (KGViewingPreferences.get("recommendations")) {
          redisplayAutomatically();
        }
      }
    );



    document.getElementById("settings")
      ?.addEventListener("close", refreshAutomatically);

    document.addEventListener(
      "visibilitychange",
      () => {
        if (!document.hidden) {
          refreshAutomatically();
        }
      }
    );

    return Object.freeze({
      refresh,
      redisplay,
      hide,
      continueSearch
    });
  }

  const movie = createController("movie");
  const tv = createController("tv");

  window.KGHomeRecommendationsController =
    Object.freeze({
      refresh: movie.refresh,
      redisplay: movie.redisplay,
      hide: movie.hide,
      continueSearch: movie.continueSearch,
      series: tv
    });

  movie.refresh().catch(error => {
    console.warn(
      "[Moven] Movie recommendations startup failed",
      error
    );
  });

  tv.refresh().catch(error => {
    console.warn(
      "[Moven] TV recommendations startup failed",
      error
    );
  });

  console.info(
    "[Moven] Recommendations controller v4 ready"
  );

})();

})();

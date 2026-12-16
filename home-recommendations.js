/* Personal recommendations on the home screens. */
(() => {
  "use strict";

  if (window.KGHomeRecommendations) return;

  const PAGE_SIZE = 12;

  const escape = value => String(value ?? "")
    .replace(/[&<>"']/g, char =>
      ({"&":"&amp;", "<":"&lt;", ">":"&gt;",
        '"':"&quot;", "'":"&#39;"})[char]
    );

  const copy = source => escape(uiText(source));

  const railClass =
    "flex gap-3.5 overflow-x-auto " +
    "-mx-margin-mobile px-margin-mobile py-1";

  const states = new Map();

  function attachRailControls(element) {
    const heading=element.querySelector('.kg-personal-heading');
    const arrows=document.createElement('div');
    arrows.className='kg-personal-arrows';
    for (const [direction, name, path] of [[-1,'Назад','M15 5l-7 7 7 7'],[1,'Далее','M9 5l7 7-7 7']]) {
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('aria-label',uiText(name));
      button.innerHTML=`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
      button.addEventListener('click',()=>{
        const rail=element.querySelector('[data-recommendation-feed]')?.firstElementChild;
        if(rail)rail.scrollBy({left:direction*rail.clientWidth,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      });
      arrows.append(button);
    }
    heading.append(arrows);
  }


  function posterCard(film) {
    const title = film.title ||
      film.original_title || film.name ||
      uiText("Фильм");

    const year = (
      film.release_date ||
      film.first_air_date || ""
    ).slice(0,4);

    const rating = Number(film.vote_average);

    const poster = filmPosterMarkup({
      ...film,
      localizedPoster: {
        path: film.localizedPoster?.path ||
          film.poster_path,
        showTitle: false
      }
    }, "w342");

    return `<div class="kg-bookmark-card kg-home-release-card w-40 shrink-0">
      <button type="button"
        data-recommendation-action="film"
        data-id="${escape(film.id)}"
        class="group w-full flex flex-col gap-1.5 text-left">

        <span class="relative block w-full aspect-[2/3] overflow-hidden rounded-xl bg-surface-container-high shadow-md">
          ${poster}
          ${rating > 0 ? `
            <span class="absolute top-1.5 left-1.5 px-2 py-1 rounded-full bg-surface-container-lowest/90 text-primary font-label-sm text-label-sm whitespace-nowrap">
              ★ ${interfaceRatingFormat.format(rating)}
            </span>` : ""}
        </span>

        <span class="font-label-md text-label-md text-on-surface group-hover:text-primary leading-snug line-clamp-2">
          ${escape(title)}
        </span>

        <span class="font-micro-caption text-micro-caption text-text-muted">
          ${escape(year)}
        </span>
      </button>
    </div>`;
  }

  function resolveButtonAction(
    visible, total, uiState = null, busy = false
  ) {
    if (!Number.isSafeInteger(visible) ||
        !Number.isSafeInteger(total) ||
        visible < 0 ||
        total < 0 ||
        visible > total) {
      throw new Error("Invalid recommendation counts");
    }

    if (visible < total) {
      return {
        action: "local",
        label: "Ещё",
        mode: null,
        disabled: Boolean(busy)
      };
    }

    const next = uiState?.nextAction;

    if (next === "exact" || next === "partial") {
      return {
        action: "network",
        label: "Ещё",
        mode: next,
        disabled: Boolean(busy)
      };
    }

    if (next === "start-partial") {
      if (uiState.exactComplete !== true ||
          uiState.partialStarted !== false) {
        return null;
      }

      return {
        action: "network",
        label: "Также может понравиться",
        mode: "partial",
        disabled: Boolean(busy)
      };
    }

    return null;
  }

  function moreCard(state) {
    const action = resolveButtonAction(
      state.visible, state.items.length,
      state.uiState, Boolean(state.busy)
    );
    if (!action) return "";

    return `<button type="button"
      data-recommendation-action="more"
      ${action.disabled ? "disabled" : ""}
      class="grid w-40 shrink-0 self-start aspect-[2/3] place-items-center rounded-xl bg-surface-container-lowest border border-surface-border-subtle text-primary font-label-md text-label-md hover:bg-surface-container-high focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      ${copy(action.label)}
    </button>`;
  }

  function closeDetails(state, restoreFocus = false) {
    window.KGCloseFilmFromRelated?.(
      state.detailId, restoreFocus
    );
  }

  function closeAllDetails(state) {
    if (!window.KGCloseRecommendationDetail?.(
      state.detailId
    )) {
      closeDetails(state);
    }
  }

  function partialBoundaryIndex(state) {
    const ids = state.uiState?.partialIds;

    if (!Array.isArray(ids) || !ids.length) {
      return -1;
    }

    const partial = new Set(ids.map(String));

    return state.items.findIndex(
      item => partial.has(String(item.id))
    );
  }

  function partialBoundary() {
    return `<div
      data-recommendation-boundary="partial"
      class="w-24 shrink-0 self-start aspect-[2/3] flex items-center justify-center px-2 border-l border-surface-border-subtle text-center">
      <span class="font-label-sm text-label-sm text-on-surface-variant">
        ${copy("Также может понравиться")}
      </span>
    </div>`;
  }

  function recommendationCards(state, start, end) {
    const boundary = partialBoundaryIndex(state);

    return state.items.slice(start,end)
      .map((item,index) =>
        (start + index === boundary
          ? partialBoundary()
          : "") + posterCard(item)
      ).join("");
  }

  function render(state) {
    state.feed.innerHTML =
      `<div class="${state.type === "tv" ? railClass.replace("-mx-margin-mobile ", "") : railClass}">
        ${recommendationCards(state,0,state.visible)}
        ${moreCard(state)}
      </div>`;
  }

  function expand(
    state, button,
    targetLimit = state.visible + PAGE_SIZE
  ) {
    const start = state.visible;
    const rail = button.parentElement;
    const scrollLeft = rail.scrollLeft;

    state.visibleLimit = Math.max(
      state.visibleLimit,
      targetLimit
    );

    state.visible = Math.min(
      state.visibleLimit,
      state.items.length
    );

    button.insertAdjacentHTML(
      "beforebegin",
      recommendationCards(state,start,state.visible)
    );

    const firstAddedId = state.items[start]?.id;

    const firstAdded = [...rail.querySelectorAll(
      '[data-recommendation-action="film"]'
    )].find(
      item => String(item.dataset.id) === String(firstAddedId)
    );

    button.insertAdjacentHTML(
      "afterend", moreCard(state)
    );

    button.remove();

    firstAdded?.focus({preventScroll:true});

    rail.scrollLeft = scrollLeft;

  }

  async function handleMore(state, button) {
    if (state.busy) return;

    const action = resolveButtonAction(
      state.visible,
      state.items.length,
      state.uiState
    );

    if (!action) return;

    if (action.action === "local") {
      expand(state, button);
      return;
    }

    const controller =
      window.KGHomeRecommendationsController;

    const api = state.type === "tv"
      ? controller?.series
      : controller;

    if (typeof api?.continueSearch !== "function") {
      return;
    }

    const operation = {};
    const contextKey = state.uiState?.key;
    const previousVisible = state.visible;

    state.busy = operation;
    button.disabled = true;

    try {
      await api.continueSearch(action.mode);
    } catch (error) {
      console.warn(
        "[Moven] Recommendation continuation failed",
        error
      );
    } finally {
      if (state.busy === operation) {
        state.busy = null;

        if (!state.element.hidden &&
            state.uiState?.key === contextKey) {
          const rail = state.feed.firstElementChild;
          const currentButton = rail?.querySelector(
            '[data-recommendation-action="more"]'
          );

          const scrollLeft = rail?.scrollLeft || 0;

          if (currentButton) {
            currentButton.disabled = false;

            const target = Math.min(
              Math.max(
                state.visibleLimit,
                previousVisible + PAGE_SIZE
              ),
              state.items.length
            );

            if (state.visible < target) {
              expand(state, currentButton, target);
            }
          }

          if (state.visible > previousVisible) {
            const firstAddedId =
              state.items[previousVisible]?.id;

            const firstAdded = [...(
              rail?.querySelectorAll(
                '[data-recommendation-action="film"]'
              ) || []
            )].find(
              item => String(item.dataset.id) ===
                String(firstAddedId)
            );

            firstAdded?.focus({preventScroll:true});

            if (rail) rail.scrollLeft = scrollLeft;
          }
        }
      }
    }
  }

  function mountMovie() {
    if (states.has("movie")) {
      return states.get("movie");
    }

    const anchor = document.getElementById("kg-home-trends-movie");

    if (!anchor) {
      throw new Error("Movie trends anchor missing");
    }

    const element = document.createElement("section");

    element.id = "kg-home-personal-movie";
    element.className = "kg-home-personal flex flex-col gap-3.5";
    element.hidden = true;
    element.style.display = "none";

    element.setAttribute(
      "aria-labelledby",
      "kg-home-personal-movie-title"
    );

    element.innerHTML = `
      <div class="kg-personal-heading"><div class="min-w-0">
        <div class="flex items-center gap-1.5 text-primary-container">
          <span class="material-symbols-outlined text-[18px]"
            aria-hidden="true">auto_awesome</span>

          <h2 id="kg-home-personal-movie-title"
            class="font-headline-sm text-headline-sm text-on-surface font-semibold tracking-tight">
            ${copy("Рекомендации для вас")}
          </h2>
        </div>

        <p class="font-body-sm text-body-sm text-on-surface-variant">
          ${copy("На основе ваших предпочтений")}
        </p>
      </div></div>

      <div>
        <div data-recommendation-feed></div>

        <div id="kg-home-personal-movie-detail"
          class="w-full mt-2"
          data-home-inline-film hidden></div>
      </div>`;

    attachRailControls(element);
    anchor.after(element);

    const state = {
      type: "movie",
      element,
      feed: element.querySelector(
        "[data-recommendation-feed]"
      ),
      detailId: "kg-home-personal-movie-detail",
      items: [],
      uiState: null,
      busy: null,
      visible: PAGE_SIZE,
      visibleLimit: PAGE_SIZE
    };

    states.set("movie",state);

    element.addEventListener("click",event => {
      const button = event.target.closest(
        "[data-recommendation-action], " +
        "[data-act=close-film]"
      );

      if (!button) return;

      if (button.dataset.act === "close-film") {
        closeDetails(state,true);
        return;
      }

      const action =
        button.dataset.recommendationAction;

      if (action === "more") {
        void handleMore(state,button);
        return;
      }

      if (action === "film") {
        const film = state.items.find(item =>
          String(item.id) === button.dataset.id
        );

        if (!film) return;

        window.KGOpenFilmFromRelated(
          {...film, _kgGlobalRelated:true},
          "related",
          state.detailId,
          {opener:button}
        );
      }
    });

    return state;
  }

  function showMovie(items, uiState = null) {
    const state = mountMovie();

    const sameContext =
      state.uiState?.key === uiState?.key;
    if (!sameContext) state.busy = null;
    state.uiState = uiState;

    const preserveState = sameContext &&
      !state.element.hidden;

    if (!sameContext) {
      state.visibleLimit = PAGE_SIZE;
    }

    const scrollLeft =
      state.feed.firstElementChild?.scrollLeft || 0;

    const focused = document.activeElement;

    const focusedId =
      state.feed.contains(focused)
        ? focused.dataset.id || null
        : null;

    const focusedMore =
      state.feed.contains(focused) &&
      focused.dataset.recommendationAction === "more";

    const detail =
      window.KGGetRecommendationDetail?.(
        state.detailId
      );

    const unique = new Map();

    for (const film of items || []) {
      if (!film?.id) continue;
      const key = String(film.id);

      if (!unique.has(key)) {
        unique.set(key,film);
      }
    }

    state.items = [...unique.values()];

    const rootIndex = detail
      ? state.items.findIndex(
          film => String(film.id) === detail.rootId
        )
      : -1;

    if (rootIndex < 0) {
      closeAllDetails(state);
    }

    const requiredVisible = rootIndex >= 0
      ? Math.ceil((rootIndex + 1) / PAGE_SIZE) * PAGE_SIZE
      : 0;

    state.visibleLimit = Math.max(
      state.visibleLimit,
      requiredVisible
    );

    state.visible = Math.min(
      state.visibleLimit,
      state.items.length
    );

    if (!state.items.length && !state.uiState?.nextAction) {
      state.element.hidden = true;
      state.element.style.display = "none";
      state.feed.replaceChildren();
      state.visible = 0;
      return;
    }

    render(state);
    state.element.hidden = false;
    state.element.style.display = "";

    if (detail && rootIndex >= 0) {
      const opener = [...state.feed.querySelectorAll(
        '[data-recommendation-action="film"]'
      )].find(
        button => button.dataset.id === detail.rootId
      );

      const updated =
        window.KGUpdateRecommendationOpener?.(
          state.detailId, opener
        );

      if (!updated) {
        closeAllDetails(state);
      }
    }

    if (preserveState) {
      const rail = state.feed.firstElementChild;

      if (focusedId) {
        const button = [...state.feed.querySelectorAll(
          '[data-recommendation-action="film"]'
        )].find(
          item => item.dataset.id === focusedId
        );

        button?.focus({preventScroll:true});
      } else if (focusedMore) {
        state.feed.querySelector(
          '[data-recommendation-action="more"]'
        )?.focus({preventScroll:true});
      }

      if (rail) {
        rail.scrollLeft = scrollLeft;
      }
    }
  }

  function hideMovie() {
    const state = states.get("movie");
    if (!state) return;
    closeAllDetails(state);

    state.element.hidden = true;
    state.element.style.display = "none";
    state.feed.replaceChildren();
    state.items = [];
    state.uiState = null;
    state.busy = null;
    state.visible = PAGE_SIZE;
    state.visibleLimit = PAGE_SIZE;
  }


  function mountSeries() {
    if (states.has("tv")) {
      return states.get("tv");
    }

    const root = document.getElementById("kg-series-hub");
    const anchor = root?.querySelector('#kg-home-trends-tv');

    if (!anchor) {
      throw new Error("Series trends anchor missing");
    }

    const element = document.createElement("section");

    element.id = "kg-home-personal-tv";
    element.className = "kg-home-personal flex flex-col gap-3.5";
    element.hidden = true;
    element.style.display = "none";

    element.setAttribute(
      "aria-labelledby",
      "kg-home-personal-tv-title"
    );

    element.innerHTML = `
      <div class="kg-personal-heading"><div class="min-w-0">
        <div class="flex items-center gap-1.5 text-primary-container">
          <span class="material-symbols-outlined text-[18px]"
            aria-hidden="true">auto_awesome</span>
          <h2 id="kg-home-personal-tv-title"
            class="font-headline-sm text-headline-sm text-on-surface font-semibold tracking-tight">
            ${copy("Сериалы для вас")}
          </h2>
        </div>
        <p class="font-body-sm text-body-sm text-on-surface-variant">
          ${copy("На основе ваших предпочтений")}
        </p>
      </div></div>
      <div data-recommendation-feed></div>`;

    attachRailControls(element);
    anchor.after(element);

    const state = {
      type: "tv",
      element,
      feed: element.querySelector(
        "[data-recommendation-feed]"
      ),
      items: [],
      uiState: null,
      busy: null,
      visible: PAGE_SIZE,
      visibleLimit: PAGE_SIZE
    };

    states.set("tv", state);

    element.addEventListener("click", event => {
      const button = event.target.closest(
        "[data-recommendation-action]"
      );

      if (!button) return;

      const action = button.dataset.recommendationAction;

      if (action === "more") {
        void handleMore(state, button);
        return;
      }

      if (action === "film") {
        const series = state.items.find(item =>
          String(item.id) === button.dataset.id
        );

        if (!series) return;

        window.KGSeriesHub.openSeries(series, button);
      }
    });

    return state;
  }

  function showSeries(items, uiState = null) {
    const state = mountSeries();

    const sameContext =
      state.uiState?.key === uiState?.key;
    if (!sameContext) state.busy = null;
    state.uiState = uiState;

    const preserveState = sameContext &&
      !state.element.hidden;

    if (!sameContext) {
      state.visibleLimit = PAGE_SIZE;
    }
    const scrollLeft =
      state.feed.firstElementChild?.scrollLeft || 0;

    const focused = document.activeElement;
    const focusedId = state.feed.contains(focused)
      ? focused.dataset.id || null
      : null;

    const focusedMore =
      state.feed.contains(focused) &&
      focused.dataset.recommendationAction === "more";

    const unique = new Map();

    for (const item of items || []) {
      if (!item?.id) continue;

      const series = window.KGSeries.normalize(item);

      if (!window.KGSeries.isSeriesId(series?.id)) {
        continue;
      }

      const key = String(series.id);

      if (!unique.has(key)) {
        unique.set(key, series);
      }
    }

    state.items = [...unique.values()];

    if (!state.items.length && !state.uiState?.nextAction) {
      state.element.hidden = true;
      state.element.style.display = "none";
      state.feed.replaceChildren();
      state.visible = 0;
      return;
    }

    state.visible = Math.min(
      state.visibleLimit,
      state.items.length
    );

    render(state);
    state.element.hidden = false;
    state.element.style.display = "";

    if (preserveState) {
      if (focusedId) {
        [...state.feed.querySelectorAll(
          '[data-recommendation-action="film"]'
        )].find(button =>
          button.dataset.id === focusedId
        )?.focus({preventScroll:true});
      } else if (focusedMore) {
        state.feed.querySelector(
          '[data-recommendation-action="more"]'
        )?.focus({preventScroll:true});
      }

      const rail = state.feed.firstElementChild;

      if (rail) rail.scrollLeft = scrollLeft;
    }
  }

  function hideSeries() {
    const state = states.get("tv");
    if (!state) return;

    state.element.hidden = true;
    state.element.style.display = "none";
    state.feed.replaceChildren();
    state.items = [];
    state.uiState = null;
    state.busy = null;
    state.visible = PAGE_SIZE;
    state.visibleLimit = PAGE_SIZE;
  }

  window.KGHomeRecommendations = Object.freeze({
    mountMovie,
    showMovie,
    hideMovie,
    mountSeries,
    showSeries,
    hideSeries
  });

  mountMovie();
  mountSeries();

  console.info("[Moven] Personal recommendations UI ready");
})();

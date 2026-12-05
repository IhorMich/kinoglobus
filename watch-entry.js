/* Confirm a viewing log before creating the first watched mark. */
(() => {
  const toggle=window.KGToggleWatched,pending=new Map();
  function metadata(log,now=new Date().toISOString()){
    if(!log)return {watchedAt:now,addedAt:now};
    return {watchedAt:log.dateUnknown?null:log.completedAt||log.date||null,addedAt:now,watchDateUnknown:!!log.dateUnknown,watchDate:log.dateUnknown?'':log.date||'',watchTime:log.timeKnown?log.time||'':'',watchTimeKnown:!!log.timeKnown&&!log.dateUnknown};
  }
  window.KGToggleWatched=film=>{
    if(!film?.id||!movieCatalog.allows(film))return Promise.resolve(false);
    if(window.KGIsFilmWatched(film.id))return toggle(film);
    if(pending.has(film.id))return pending.get(film.id);
    let settle;const result=new Promise(resolve=>settle=resolve);pending.set(film.id,result);
    const complete=value=>{if(pending.get(film.id)===result){pending.delete(film.id);settle(value);}};
    try{
      const dialog=window.KGOpenCinemaDiaryNote(film,{watchAction:true,
        commit:async value=>{
          if(window.KGIsFilmWatched(film.id))return true;
          return toggle({...film,_watchLog:{date:value.date,dateUnknown:value.dateUnknown,time:value.time,timeKnown:value.timeKnown,completedAt:value.completedAt}});
        },
        onSaved:()=>complete(true),onClose:()=>complete(!!window.KGIsFilmWatched(film.id))
      });
      if(!dialog)complete(false);
    }catch{complete(false);}
    return result;
  };
  window.KGWatchEntry={metadata};
})();

/* Explicit repeat viewing, independent of watched toggling. */
(() => {
  "use strict";

  let active = false;

  window.KGConfirmFilmRewatch = function(film) {
    const id = Number(film?.id);

    if (!Number.isSafeInteger(id) || id <= 0) return false;
    if (window.KGSeries?.isSeriesId(id)) return false;
    if (!window.KGIsFilmWatched?.(id)) return false;
    if (active) return false;

    if (
      !window.KGRewatchStorage ||
      !window.KGViewingNote?.open
    ) return false;

    if (document.querySelector("#kg-viewing-note[open]")) {
      return false;
    }

    const sessionId = crypto.randomUUID();

    const now = new Date();
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0")
    ].join("-");

    let committed = false;

    active = true;

    try {
      window.KGViewingNote.open({
        kind: "film",
        watchAction: true,
        title: film.title || film.original_title || "",
        subtitle: [film.original, film.year]
          .filter(Boolean).join(" · "),
        poster: film.poster || film.poster_path,
        runtime: film.runtime,
        release: film.release_date || film.release || "",
        legacy: true,

        initial: {
          date,
          diary: true,
          ...(window.KGRewatchStorage.getDraft?.(id) || {}),
          rewatch: true
        },

        onDraft: async value => {
          if (committed) {
            throw new Error("Repeat viewing already saved");
          }

          if (!window.KGRewatchStorage.saveDraft(
            id, {...value, rewatch: true}
          )) {
            throw new Error("Repeat draft was not saved");
          }
        },

        onSave: async value => {
          if (committed) {
            window.KGRewatchStorage.removeDraft?.(id);
            return;
          }

          if (!window.KGIsFilmWatched(id)) {
            throw new Error("Film is no longer marked watched");
          }

          const note = {
            ...value,
            rewatch: true,
            film: {
              id,
              adult: film.adult,
              title: film.title,
              original: film.original || film.original_title,
              year: film.year,
              poster: film.poster || film.poster_path,
              cc: film.countries?.[0] || film.cc
            }
          };

          if (!window.KGRewatchStorage.append(
            id, sessionId, note
          )) {
            throw new Error("Repeat viewing was not saved");
          }

          committed = true;

          kgRemoveCompletedBookmark(id);

          document.dispatchEvent(
            new CustomEvent("kg:rewatch-change", {
              detail: {id, sessionId}
            })
          );

          window.KGRewatchStorage.removeDraft?.(id);
        },

        onClose: () => {
          active = false;
        }
      });

      return true;

    } catch (error) {
      active = false;
      throw error;
    }
  };
})();

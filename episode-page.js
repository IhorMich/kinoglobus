/* Individual episode details using the existing series viewing logs. */
(() => {
  let dialog,state,sequence=0;const cache=new Map();
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon=n=>{const paths={bookmark:'M6 3h12v19l-6-4-6 4V3Z',arrow_back:'M20 12H4m7-7-7 7 7 7',arrow_forward:'M4 12h16m-7-7 7 7-7 7',movie:'M3 5h18v15H3zM3 9h18M7 5l3 4m4-4 3 4',tv:'M3 6h18v14H3zM8 2l4 4 4-4',check_circle:'M21 12a9 9 0 1 1-9-9m-5 9 4 4L21 5',radio_button_unchecked:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',star:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',schedule:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',calendar_month:'M4 5h16v16H4zM8 2v6m8-6v6M4 10h16',edit_note:'M4 5h12M4 9h9M4 13h6m3 7 1-5 6-6 3 3-6 6Z',verified:'m12 2 3 3 4 1 1 4 2 2-2 3-1 4-4 1-3 2-3-2-4-1-1-4-2-3 2-2 1-4 4-1Zm-5 10 3 3 7-7',expand_less:'m6 15 6-6 6 6',expand_more:'m6 9 6 6 6-6',videocam:'M3 6h12v12H3zm12 4 6-3v10l-6-3',warning:'M12 3 2 21h20L12 3Zm0 6v5m0 3v1',person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2'};return `<svg class="kg-ep-icon" viewBox="0 0 24 24" fill="${n==='star'?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]||paths.tv}"/></svg>`;};
  const image=(p,size='w780')=>/^\/[\w.-]+$/.test(p||'')?`https://image.tmdb.org/t/p/${size}${p}`:'';
  const log=s=>window.KGSeriesDetail.readEpisodeNotes(s.series.id)[`${s.season}:${s.episode.episode_number}`];
  const watched=s=>window.KGSeriesDetail.readMarks(s.series.id).has(`${s.season}:${s.episode.episode_number}`);
  const nextInSeason=(list,n)=>list.filter(e=>Number.isInteger(e?.episode_number)&&e.episode_number>n).sort((a,b)=>a.episode_number-b.episode_number)[0]||null;
  const nextSeason=(f,n)=>(f.seasons||[]).filter(s=>s.season_number>n&&s.episode_count>0).sort((a,b)=>a.season_number-b.season_number)[0]||null;
  const matchesNumber=(value,expected)=>value===expected||(typeof value==='string'&&/^\d+$/.test(value)&&Number(value)===expected);
  const matchesEpisode=(data,season,number)=>matchesNumber(data?.season_number,season)&&matchesNumber(data?.episode_number,number);
  async function details(f,season,number){
    const key=`${filmLocale}:${f.id}:${season}:${number}`,old=cache.get(key);if(old&&Date.now()-old.time<3600000)return old.promise;
    const endpoint=`tv/${window.KGSeries.rawId(f.id)}/season/${season}/episode/${number}`;
    const promise=(async()=>{const results=await Promise.allSettled([requestTmdb(endpoint,{language:filmLocale,append_to_response:'credits'}),filmLocale==='en-US'?Promise.resolve(null):requestTmdb(endpoint,{language:'en-US'})]);
      if(results[0].status!=='fulfilled')throw results[0].reason;const d=results[0].value;
      if(!matchesEpisode(d,season,number))throw new Error('EPISODE_MISMATCH');
      const alternate=results[1].status==='fulfilled'?results[1].value:null;
      return {...d,_original_name:matchesEpisode(alternate,season,number)?alternate.name:''};
    })().catch(error=>{cache.delete(key);throw error;});cache.set(key,{time:Date.now(),promise});if(cache.size>120)cache.delete(cache.keys().next().value);return promise;
  }
  function person(p,role){const photo=p.profile_path||p.photo;return `<button type="button" class="kg-ep-person" data-kg-person-id="${Number(p.id)}" data-kg-person-name="${esc(p.name)}" data-kg-person-role="${esc(role)}" data-kg-person-profile="${esc(photo||'')}">${photo?`<img src="${esc(image(photo,'w185'))}" alt="" loading="lazy">`:`<i>${icon('person')}</i>`}<b>${esc(p.name)}</b><small>${esc(p.character||p.role||uiText(role))}</small></button>`;}
  function render(){
    const s=state;if(!dialog?.open||!s)return;const f=s.series,e=s.episode,note=log(s),seen=watched(s),rating=Number(e.vote_average),votes=Number(e.vote_count)||0;
    const hideSpoilers=window.KGCinemaDiarySpoilers?.get();
    const hideSynopsis=hideSpoilers&&!seen&&!s.revealSynopsis&&!!e.overview;
    const hideNote=hideSpoilers&&note?.spoiler&&!s.revealNote;

    const cast=[...(e.credits?.cast||f.castFull||[]),...(e.credits?.guest_stars||e.guest_stars||[])].filter((p,i,a)=>p?.id&&p.adult!==true&&a.findIndex(x=>x.id===p.id)===i).slice(0,12);
    const crew=e.credits?.crew||e.crew||[],directors=crew.filter(p=>p.job==='Director'),writers=crew.filter(p=>['Writer','Screenplay','Story','Teleplay'].includes(p.job)),producers=crew.filter(p=>/\bproducer\b/i.test(p.job||''));
    const next=nextInSeason(s.episodes,e.episode_number),later=nextSeason(f,s.season),art=image(e.still_path||f.backdrop_path||f.poster_path),personal=Number(note?.rating)*2;
    const airDate=window.KGSeriesDetail.formatEpisodeDate(e.air_date);
    const releaseStatus=airDate ? uiText(
      e.air_date>window.KGViewingNote.dayKey(new Date()) ? 'Выйдет {date}' : 'Вышел {date}',
      {date:airDate}
    ) : '';
    const watchedDate=note?.dateUnknown?uiText('Дата неизвестна'):note?.date?(window.KGSeriesDetail.formatEpisodeDate(note.date)||uiText('Дата пока неизвестна')):'',top=dialog.scrollTop,expanded=dialog.querySelector('[data-ep-synopsis]')?.classList.contains('is-expanded');
    const focused=dialog.contains(document.activeElement)?['data-ep-back','data-ep-watched','data-ep-note','data-review-action','data-ep-expand','data-ep-reveal-synopsis','data-kg-bookmark','data-kg-favorite','data-kg-follow'].find(a=>document.activeElement.hasAttribute(a)):null;
    const bookmark=kgBookmarkButton(f).replace('<span class="material-symbols-outlined" aria-hidden="true">bookmark</span>',icon('bookmark'));
    const actors=cast.map(p=>person(p,'Актёр')).join('');
    const creators=[...directors.map(p=>[p,'Режиссёр']),...writers.map(p=>[p,'Сценарист']),...producers.map(p=>[p,p.job==='Executive Producer'?'Исполнительный продюсер':'Продюсер'])].filter((x,i,a)=>a.findIndex(y=>y[0].id===x[0].id&&y[1]===x[1])===i).map(([p,r])=>`<button type="button" data-kg-person-id="${Number(p.id)}" data-kg-person-name="${esc(p.name)}" data-kg-person-role="${uiText(r)}">${icon(r==='Режиссёр'?'videocam':'edit_note')}<span>${uiText(r)}: <b>${esc(p.name)}</b></span></button>`).join('');
    dialog.innerHTML=`<header class="kg-ep-header"><button type="button" data-ep-back aria-label="${uiText('Назад')}">${icon('arrow_back')}</button><h1>${uiText('Серия')}</h1></header>
    <main class="kg-ep-main"><div class="kg-ep-context"><b>${icon('movie')}${esc(f.title)} <span>· ${esc(uiText('Сезон {season}',{season:s.season}))}</span></b><small>${esc(uiText('Эпизод {episode}',{episode:e.episode_number}))}</small></div>
    <div class="kg-ep-frame"><span class="kg-ep-brand">Moven</span><div class="kg-ep-still">${art?`<img src="${esc(art)}" alt="">`:icon('tv')}</div><div class="kg-ep-frame-foot"><span>${icon(seen?'check_circle':'radio_button_unchecked')}${uiText(seen?(note&&note.diary!==false?'Просмотрен в дневнике':'Просмотрено'):'Ещё не просмотрено')}</span>${e.runtime?`<b>${esc(uiText('{minutes} мин',{minutes:e.runtime}))}</b>`:''}</div></div>
    <div class="kg-film-detail-actions kg-ep-actions" role="group" aria-label="${uiText('Действия')}">${window.KGWatchedButtonHtml(seen,'data-ep-watched',true)}${bookmark}${window.KGFavorites?.button(f)||''}${window.KGReleaseFollow?.button(f,e,s.season,true)||''}</div>
    ${window.KGReviews?.button(f,{season:s.season,episode:e},seen)||""}

    <section class="kg-ep-title"><div><h2>${e.episode_number}. ${esc(e.name||uiText('Эпизод {episode}',{episode:e.episode_number}))}</h2>${f.cert?`<b>${esc(f.cert)}</b>`:''}</div><p>${esc([e._original_name&&e._original_name!==e.name?e._original_name:'',releaseStatus].filter(Boolean).join(' · '))}</p><div class="kg-ep-badges">${rating>0&&votes>0?`<span>${icon('star')}${interfaceRatingFormat.format(rating)} TMDB (${votes.toLocaleString(interfaceLanguage)})</span>`:''}${e.runtime?`<span>${icon('schedule')}${esc(uiText('{minutes} мин',{minutes:e.runtime}))}</span>`:''}${airDate?`<span>${icon('calendar_month')}${esc(airDate)}</span>`:''}</div></section>
    <section class="kg-ep-providers" aria-label="${uiText('Где смотреть')}">${window.KGLegalWatch?.markup(f.id)||''}</section>
    <section class="kg-ep-note"><div class="kg-ep-note-heading">${icon(seen?'verified':'edit_note')}<div><h3>${uiText('Запись о просмотре')}</h3><small>${esc(seen?(watchedDate?uiText('Просмотрено {date}',{date:watchedDate}):uiText('Просмотрено')):uiText('Серия ещё не отмечена просмотренной'))}</small></div>${personal>0?`<b>${icon('star')}${personal} / 10</b>`:''}</div>${note?.text?`<div class="kg-ep-note-text"><label>${uiText('Моя заметка к серии')}${note.author?' · '+esc(note.author):''}</label><p>${note.spoiler?`${icon('warning')}${uiText('Спойлер')} · `:''}${hideNote?uiText('Заметка содержит спойлеры'):esc(note.text)}</p>${hideNote?`<button type="button" class="kg-ep-edit" data-ep-reveal-note>${uiText('Показать спойлер')}</button>`:''}</div>`:''}<button type="button" class="kg-ep-edit" data-ep-note>${icon('edit_note')}${uiText(note||seen?'Редактировать запись':'Добавить запись')}</button></section>
    <section class="kg-ep-synopsis">
      <h3>${uiText('Синопсис серии')}</h3>

      ${hideSynopsis?`
        <button type="button"
          class="kg-ep-spoiler-blur"
          data-ep-reveal-synopsis
          aria-expanded="false">

          <span class="kg-ep-spoiler-lines" aria-hidden="true">
            <i></i><i></i><i></i><i></i>
          </span>

          <span class="kg-ep-spoiler-overlay">
            <span class="material-symbols-outlined" aria-hidden="true">visibility_off</span>
            <strong>${uiText('Возможны спойлеры')}</strong>
            <small>${uiText('Нажмите, чтобы раскрыть')}</small>
          </span>
        </button>
      `:`
        <p data-ep-synopsis class="${expanded||s.revealSynopsis?'is-expanded':''} ${s.revealSynopsis?'kg-ep-spoiler-revealed':''}">
          ${esc(e.overview||uiText('Описание серии пока недоступно.'))}
        </p>

        ${hideSpoilers&&!seen&&s.revealSynopsis?`
          <button type="button" data-ep-reveal-synopsis aria-expanded="true">
            <span class="material-symbols-outlined" aria-hidden="true">visibility_off</span>
            ${uiText('Скрыть описание')}
          </button>
        `:e.overview?`
          <button type="button" data-ep-expand aria-expanded="${!!expanded}">
            ${uiText(expanded?'Свернуть':'Читать полностью')}
            ${icon(expanded?'expand_less':'expand_more')}
          </button>
        `:''}
      `}
    </section>
    ${actors||creators?`<section class="kg-ep-credits"><h3>${uiText('Создатели и состав')}</h3><div class="kg-ep-crew">${creators}</div><div class="kg-ep-cast">${actors}</div></section>`:''}
    ${next||later?`<section class="kg-ep-next"><h3>${uiText('Следующий эпизод')}</h3><button type="button" data-ep-next ${s.nextPending?'disabled':''}>${next?.still_path?`<img src="${esc(image(next.still_path,'w300'))}" alt="">`:icon('tv')}<span><small>${esc(next?uiText('Эпизод {episode}',{episode:next.episode_number}):uiText('Сезон {season}',{season:later.season_number}))}${next?.runtime?' · '+esc(uiText('{minutes} мин',{minutes:next.runtime})):''}</small><b>${esc(next?.name||uiText('Следующий сезон'))}</b><p>${esc(next?.overview&&hideSpoilers&&!window.KGSeriesDetail.readMarks(f.id).has(`${s.season}:${next.episode_number}`)?uiText('Описание скрыто — возможны спойлеры'):next?.overview||'')}</p></span>${icon('arrow_forward')}</button></section>`:''}<p class="kg-ep-status" role="status">${esc(s.error||'')}</p></main>`;
    dialog.scrollTop=top;if(focused)dialog.querySelector(`[${focused}]`)?.focus({preventScroll:true});
  }
  async function load(){const s=state,token=++sequence;try{const d=await details(s.series,s.season,s.episode.episode_number);if(state!==s||sequence!==token||!dialog.open)return;s.episode={...s.episode,...d};window.KGReleaseFollow?.observe(s.series,s.episode,s.season);s.error='';render();}catch{if(state===s&&dialog.open){s.error=uiText('Не удалось обновить сведения о серии.');render();}}}
  function open(series,episode,season,{episodes=[],opener=document.activeElement}={}){
    if(!window.KGSeries?.isSeriesId(series?.id)||!movieCatalog.allows(series)||!Number.isInteger(season)||season<0||!Number.isInteger(episode?.episode_number)||episode.episode_number<1)return;
    window.KGFilmCard?.stopTrailers?.();
    if(dialog?.open)dialog.close();dialog=document.createElement('dialog');dialog.className='kg-film-dialog kg-episode-page';dialog.setAttribute('aria-label',uiText('Серия'));document.body.append(dialog);
    state={series,episode:{...episode},season,episodes,error:''};const own=dialog;
    own.addEventListener('close',()=>{own.remove();if(dialog===own){state=null;sequence++;}if(opener?.isConnected)opener.focus({preventScroll:true});},{once:true});
    own.addEventListener('click',async event=>{
      const button=event.target.closest('[data-ep-back],[data-ep-watched],[data-ep-note],[data-review-action],[data-ep-expand],[data-ep-next],[data-ep-reveal-synopsis],[data-ep-reveal-note]');if(!button)return;event.preventDefault();const s=state;
      if(button.hasAttribute('data-ep-reveal-synopsis')){
        s.revealSynopsis=!s.revealSynopsis;
        render();
        return;
      }

      if(button.hasAttribute('data-ep-reveal-note')){
        s.revealNote=true;
        render();
        return;
      }

      if(button.hasAttribute('data-ep-back')){own.close();return;}
      if(button.hasAttribute('data-review-action')){window.KGReviews?.open(s.series,{log:{season:s.season,episode:s.episode},opener:button});return;}
      if(button.hasAttribute('data-ep-note')){window.KGSeriesDetail.openEpisodeNote(s.series,s.episode,s.season);return;}
      if(button.hasAttribute('data-ep-watched')){if(watched(s)){if(await window.KGConfirmRemoval({kind:'watched',title:`${s.series.title} · S${s.season}E${s.episode.episode_number}`}))window.KGSeriesDetail.unmarkEpisode(s.series,s.season,s.episode.episode_number);}else window.KGSeriesDetail.openEpisodeNote(s.series,s.episode,s.season,{watchAction:true});return;}
      if(button.hasAttribute('data-ep-expand')){const p=own.querySelector('[data-ep-synopsis]'),expanded=p.classList.toggle('is-expanded');button.setAttribute('aria-expanded',String(expanded));button.innerHTML=uiText(expanded?'Свернуть':'Читать полностью')+icon(expanded?'expand_less':'expand_more');return;}
      if(button.hasAttribute('data-ep-next')){
        if(s.nextPending)return;
        const hadFocus=document.activeElement===button;
        s.nextPending=true;
        button.disabled=true;
        try{
          let season=s.season,list=s.episodes,next=nextInSeason(list,s.episode.episode_number);
          if(!next){
            const later=nextSeason(s.series,season);
            if(!later)return;
            season=Number(later.season_number);
            const data=await requestTmdb(`tv/${window.KGSeries.rawId(s.series.id)}/season/${season}`,{language:filmLocale});
            if(state!==s||!own.open)return;
            if(!matchesNumber(data?.season_number,season))throw new Error('NEXT_SEASON_MISMATCH');
            list=Array.isArray(data.episodes)?data.episodes.filter(episode=>matchesNumber(episode?.season_number,season)):[];
            next=nextInSeason(list,0);
          }
          if(!next)throw new Error('NEXT_EPISODE_MISSING');
          state={...s,episode:next,season,episodes:list,error:'',revealSynopsis:false,revealNote:false,nextPending:false};
          render();
          own.scrollTop=0;
          own.querySelector('[data-ep-back]').focus({preventScroll:true});
          load();
        }catch{
          if(state===s&&own.open){
            const restoreFocus=hadFocus&&(document.activeElement===button||!own.contains(document.activeElement));
            s.nextPending=false;
            s.error=uiText('Не удалось загрузить следующий эпизод.');
            render();
            if(restoreFocus)own.querySelector('[data-ep-next]')?.focus({preventScroll:true});
          }
        }finally{
          s.nextPending=false;
          button.disabled=false;
        }
      }
    });
    own.showModal();render();own.scrollTop=0;own.querySelector('[data-ep-back]').focus({preventScroll:true});load();return own;
  }
  document.addEventListener('kg:episode-note-change',event=>{if(dialog?.open&&state?.series.id===event.detail.id)render();});
  document.addEventListener('kg:review-change',()=>{
    const button=dialog?.open&&dialog.querySelector('[data-review-action]');
    if(button&&state)window.KGReviews?.paintAction(button,state.series,{season:state.season,episode:state.episode},watched(state));
  });
  window.KGEpisodePage={open,nextInSeason,nextSeason,details};
})();

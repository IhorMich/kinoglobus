'use strict';
window.MovenHistory=(()=>{
 let active=null;
 const names={'automation.settings':'Настройки автоматизации','automation.run':'Ручной запуск','calendar.pin':'Закрепление','calendar.unpin':'Открепление','calendar.replace':'Замена','calendar.classic':'Мировая классика','calendar.editorial':'Редакторское назначение','policy.activate':'Активация правил','policy.save_draft':'Черновик правил'};
 const media={movie:'Фильм',tv:'Сериал'};
 const on=v=>v===true?'вкл.':v===false?'выкл.':'—';
 function clear(){if(active)active.root.replaceChildren();active=null}
 function open(root,request,denied){
  clear();
  const state=active={root,seq:0};
  root.innerHTML=`<section class="mh"><div class="mh-head"><h2>История</h2><button data-h="refresh">Обновить</button></div>
  <div class="mh-tools"><div class="mh-switch" role="group" aria-label="Журнал"><button data-h="changes">Замены</button><button data-h="actions">Действия</button></div>
  <select data-h="media" aria-label="Тип контента"><option value="">Все типы</option><option value="movie">Фильмы</option><option value="tv">Сериалы</option></select>
  <select data-h="kind" aria-label="Действие"></select></div>
  <div class="mh-status" role="status" data-h="status"></div>
  <div data-h="rows"></div><button hidden data-h="more">Показать ещё</button></section>`;
  const el=k=>root.querySelector('[data-h="'+k+'"]');
  let feed='changes',cursor=null;
  function make(tag,s,cls){
   const n=document.createElement(tag);n.className=cls||'';n.textContent=s;return n;
  }
  function row(item){
   const d=item.details||{},a=make('article',''),left=make('div','','mh-left');
   const title=feed==='changes'?'Замена в календаре':names[item.kind]||item.kind;
   const stamp=new Date(item.at);
   if(!Number.isFinite(+stamp))throw Error();
   const time=make('time',stamp.toLocaleString('ru-RU',{timeZone:'UTC',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})+' UTC');
   time.dateTime=stamp.toISOString();
   let info=[],badge=media[item.media]||'';
   if(item.kind==='automation.settings'){
    for(const [k,t] of [['daily','Ежедневный'],['weekly','Еженедельный']]){
     if(d[k+'Before']!==d[k+'After'])info.push(t+' цикл · '+on(d[k+'Before'])+' → '+on(d[k+'After']));
    }
    if(!info.length)info.push('Без изменений');
   }else if(item.kind==='automation.run'){
    info.push(({daily:'Ежедневный',weekly:'Еженедельный'}[d.kind]||'Неизвестный')+' цикл');
    badge=d.queued===true?'В очереди при запуске':d.queued===false?'Не поставлено в очередь':'Статус неизвестен';
   }else{
    if(d.date)info.push(d.date);
    if(d.previousId||d.replacementId)info.push((d.previousTitle||('#'+d.previousId))+' → '+(d.replacementTitle||('#'+d.replacementId)));
    else if(d.id)info.push('TMDB #'+d.id);
    for(const prefix of ['previous','replacement']){
     if(d[prefix+'OriginalTitle']&&
        d[prefix+'OriginalTitle']!==d[prefix+'Title']){
      info.push(d[prefix+'OriginalTitle']);
     }
    }

    if(d.reason)info.push('Причина: '+d.reason);
    if(d.previousReason)info.push('Прежняя причина: '+d.previousReason);
    if(d.exception===true)info.push('Рейтинговое исключение');
    if(d.category)info.push('Категория '+d.category);
    if(feed==='changes')info.push(item.kind);
    if(item.kind==='policy.activate')info.push('Заменено '+(d.replaced??'—')+' · Добавлено '+(d.added??'—'));
    if(item.kind==='policy.save_draft')info.push('Версия '+(d.after?.version??d.after?.id??'—'));
   }
   left.append(make('strong',title),make('div',info.join(' · '),'mh-info'));
   a.dataset.eventId=item.id;a.append(left);
   if(badge)a.append(make('span',badge,'mh-badge'));
   a.append(time);return a;
  }
  async function load(append=false){
   const seq=++state.seq,prior=append?cursor:null;
   if(!append){cursor=null;el('rows').replaceChildren()}
   el('more').hidden=true;el('status').textContent='Загрузка…';
   try{
    const res=await request('history',{p_feed:feed,p_media:el('media').value||null,p_kind:el('kind').value||null,p_limit:20,p_before:prior});
    if(active!==state)return;
    if([401,403].includes(res.status)){clear();denied(res.status);return}
    if(!res.ok)throw Error();
    const data=await res.json();
    if(active!==state||seq!==state.seq)return;
    if(data.feed!==feed||!Array.isArray(data.items)||data.items.length>20)throw Error();
    const valid=id=>typeof id==='string'&&/^[1-9][0-9]{0,18}$/.test(id);
    let last=prior;
    const batch=document.createDocumentFragment();
    for(const item of data.items){
     if(!valid(item.id)||(last&&BigInt(item.id)>=BigInt(last)))throw Error();
     last=item.id;batch.append(row(item));
    }
    if(data.nextBefore!==null&&(!data.items.length||data.nextBefore!==last))throw Error();
    cursor=data.nextBefore;el('rows').append(batch);
    const count=el('rows').childElementCount;
    el('status').textContent=count?'Показано записей — '+count:'По этим условиям записей нет.';
    el('more').hidden=!cursor;
   }catch{
    if(active!==state||seq!==state.seq)return;
    el('status').textContent='Не удалось загрузить историю. Повторите попытку.';
    el('more').hidden=!cursor;
   }
  }
  function choose(next){
   feed=next;
   for(const k of ['changes','actions'])el(k).setAttribute('aria-pressed',String(feed===k));
   el('kind').replaceChildren(new Option('Все действия',''));
   if(feed==='actions')for(const [v,t] of Object.entries(names))el('kind').add(new Option(t,v));
   el('kind').hidden=feed!=='actions';el('media').value='';
   return load();
  }
  for(const k of ['changes','actions'])el(k).onclick=()=>choose(k);
  el('kind').onchange=el('media').onchange=el('refresh').onclick=()=>load();
  el('more').onclick=()=>load(true);
  return choose('changes');
 }
 return {open,clear};
})();

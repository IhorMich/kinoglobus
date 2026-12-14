'use strict';
window.MovenAutomation=(()=>{
  let current,blocking=()=>false;
  function clear(){
    if(current)current.replaceChildren();
    current=null;blocking=()=>false;
  }
  function open(root,request,denied){
    clear();
    const box=document.createElement('section');
    current=box;
    root.replaceChildren(box);
    box.className='ma-auto';
    const panel=(name,title,copy)=>`
      <article><header><h3>${title}</h3>
      <label><input data-ma="${name}" type="checkbox" disabled aria-label="${title}"><span data-ma="${name}Label">—</span></label></header>
      <p>${copy}</p><dl data-ma="${name}Details"></dl>
      <button type="button" disabled data-ma="${name}Run">Запустить вручную</button></article>`;
    box.innerHTML=`
      <header><h2>Автоматизация</h2><button type="button" data-ma="refresh">Обновить</button></header>
      <div class="ma-grid">
      ${panel('daily','Ежедневный цикл','Обновление календаря фильмов и сериалов.')}
      ${panel('weekly','Еженедельный цикл','Проверка каталога и обновление резерва.')}
      </div>
      <p role="status" aria-live="polite" data-ma="message"></p>
      <footer><button type="button" data-ma="reset" disabled>Отменить изменения</button>
      <button type="button" data-ma="save" disabled>Сохранить настройки</button></footer>`;
    const el=k=>box.querySelector('[data-ma="'+k+'"]');
    const kinds=['daily','weekly'];
    let state=null,working=false;
    const message=text=>{el('message').textContent=text};
    const fmt=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString('ru-RU',{timeZone:'UTC',dateStyle:'short',timeStyle:'short'})+' UTC':'—';
    const labels={idle:'Ожидание',pending:'Отправлено',acknowledged:'Запрос принят',failed:'Ошибка',expired:'Время истекло'};
    const different=(a,b)=>kinds.some(k=>a[k].enabled!==b[k].enabled);
    const dirty=()=>!!state&&kinds.some(k=>el(k).checked!==state[k].enabled);
    blocking=()=>working||(dirty()&&!window.confirm('Отбросить несохранённые изменения автоматизации?'));
    function sync(){
      for(const k of kinds){
        el(k).disabled=working||!state;
        el(k+'Label').textContent=state?(el(k).checked?'Вкл.':'Выкл.'):'—';
        el(k+'Run').disabled=working||!state||dirty()||!state[k].enabled||(k==='weekly'&&state.weeklyDispatch.status==='pending');
      }
      el('refresh').disabled=working;
      el('reset').disabled=el('save').disabled=working||!dirty();
    }
    function details(key,entries){
      const dl=el(key+'Details');dl.replaceChildren();
      for(const [name,value] of entries){
        const dt=document.createElement('dt'),dd=document.createElement('dd');
        dt.textContent=name;dd.textContent=value??'—';dl.append(dt,dd);
      }
    }
    function show(s){
      state=s;
      for(const k of kinds)el(k).checked=s[k].enabled;
      const {daily:d,weekly:w,weeklyDispatch:r}=s;
      details('daily',[['Старт по UTC',d.start_utc],['Лимит попыток',d.max_attempts],['Расписание',d.enabled?'Включено':'Выключено']]);
      details('weekly',[['Следующий запуск',fmt(w.nextRunAt)],['Последний успех',fmt(w.lastSuccessAt)],['Повтор',fmt(w.retryAt)],['Проверено по',w.coveredThrough],['Отправка',Object.hasOwn(labels,r.status)?labels[r.status]:'—'],['Код ошибки',r.errorCode]]);
    }
    async function api(name,body){
      if(current!==box)throw Error();
      const res=await request(name,body);
      if(current!==box)throw Error();
      if([401,403].includes(res.status)){clear();denied(res.status);throw Error()}
      if(!res.ok)throw Error();
      const s=await res.json();
      if(current!==box)throw Error();
      if(name!=='automation-run'&&(!s?.weeklyDispatch||kinds.some(k=>typeof s[k]?.enabled!=='boolean')))throw Error();
      return s;
    }
    async function action(kind){
      if(working||current!==box)return;
      if(kind==='refresh'&&dirty()&&!window.confirm('Отбросить несохранённые изменения?'))return;
      if(kind==='save'&&(!dirty()||!window.confirm('Сохранить оба переключателя автоматизации?')))return;
      if(kinds.includes(kind)&&(el(kind+'Run').disabled||!window.confirm('Запустить '+(kind==='daily'?'ежедневный':'еженедельный')+' цикл сейчас?')))return;
      working=true;sync();message('Проверяем состояние…');
      try{
        const latest=await api('automation');
        if(kind==='refresh'){show(latest);message('Время указано по UTC. Ручной запуск доступен для включённых циклов.');return}
        if(different(latest,state)){show(latest);message('Настройки изменились в другой сессии. Проверьте их ещё раз.');return}
        if(kind==='save'){
          const body={p_daily:el('daily').checked,p_weekly:el('weekly').checked};
          const next=await api('set-automation',body);
          if(next.daily.enabled!==body.p_daily||next.weekly.enabled!==body.p_weekly)throw Error();
          show(next);message('Настройки сохранены.');return;
        }
        show(latest);
        if(kind==='weekly'&&latest.weeklyDispatch.status==='pending'){message('Задача уже отправлена.');return}
        const result=await api('automation-run',{p_kind:kind});
        if(result.kind!==kind||typeof result.queued!=='boolean'||result.status!==(result.queued?'queued':'not_due_or_busy'))throw Error();
        message(result.queued?'Задача поставлена в очередь. Результат выполнения пока неизвестен.':'Задача не поставлена в очередь. Цикл занят или запуск пока недоступен.');
      }catch{
        if(current!==box)return;
        state=null;
        for(const k of kinds){details(k,[]);el(k).checked=false}
        message('Состояние не подтверждено. Нажмите «Обновить» перед повторной попыткой.');
      }finally{working=false;if(current===box)sync()}
    }
    for(const k of kinds){
      el(k).onchange=()=>{sync();message(dirty()?'Сохраните изменения перед ручным запуском.':'Изменений нет.')};
      el(k+'Run').onclick=()=>action(k);
    }
    el('refresh').onclick=()=>action('refresh');
    el('save').onclick=()=>action('save');
    el('reset').onclick=()=>{if(state){show(state);sync();message('Изменения отменены.')}};
    return action('refresh');
  }
  return Object.freeze({open,clear,blockNavigation:()=>blocking()});
})();

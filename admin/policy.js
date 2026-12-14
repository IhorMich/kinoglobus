(()=>{
  'use strict';

  const id=name=>document.getElementById('policy-'+name);
  const mediaTypes=['movie','tv'];
  const levels=['E','D'];

  let request=null;
  let denied=null;
  let state=null;
  let plan=null;
  let generation=0;
  let working=false;

  const fields=Array.from(
    id('form').querySelectorAll('input')
  );

  const format=value=>new Intl.NumberFormat('ru-RU')
    .format(value);

  function node(tag,text,cls){
    const element=document.createElement(tag);

    if(text!==undefined)element.textContent=text;
    if(cls)element.className=cls;

    return element;
  }

  function feedback(message,error=false){
    id('feedback').textContent=message;
    id('feedback').classList.toggle(
      'policy-error',error
    );
  }

  function outcome(message,error=false){
    id('outcome').textContent=message;

    id('outcome').classList.toggle(
      'policy-error',error
    );

    id('outcome').classList.toggle(
      'policy-success',!error
    );
  }

  function validDocument(doc){
    if(
      !doc||
      !Number.isSafeInteger(doc.version)||
      doc.version<=0
    )return false;

    return mediaTypes.every(media=>{
      const e=doc[media]?.E;
      const d=doc[media]?.D;

      if(!e||!d)return false;

      const valid=[e,d].every(x=>
        Number.isFinite(x.rating)&&
        x.rating>=0&&x.rating<=10&&
        Number.isSafeInteger(x.votes)&&
        x.votes>=0&&
        Number.isInteger(x.percent)&&
        x.percent>=1&&x.percent<=99&&
        Number.isInteger(x.slots)&&
        x.slots>=0
      );

      return valid&&
        e.percent+d.percent===100&&
        e.slots+d.slots===365&&
        e.rating>=d.rating&&
        e.votes>=d.votes&&
        (e.rating>d.rating||e.votes>d.votes);
    });
  }

  function validState(value){
    return value&&validDocument(value.active)&&(
      value.draft===null||
      (
        validDocument(value.draft)&&
        value.draft.version!==value.active.version
      )
    );
  }

  function selected(){
    return state?.draft||state?.active||null;
  }

  function bodyFromDocument(doc){
    const body={};

    for(const media of mediaTypes){
      for(const level of levels){
        const p='p_'+media+'_'+level.toLowerCase();

        body[p+'_rating']=doc[media][level].rating;
        body[p+'_votes']=doc[media][level].votes;
      }

      body['p_'+media+'_e_percent']=doc[media].E.percent;
    }

    return body;
  }

  function readForm(){
    const body={};

    for(const media of mediaTypes){
      for(const level of levels){
        const name=media+'-'+level.toLowerCase();
        const key='p_'+media+'_'+level.toLowerCase();

        body[key+'_rating']=id(name+'-rating').valueAsNumber;
        body[key+'_votes']=id(name+'-votes').valueAsNumber;
      }

      body['p_'+media+'_e_percent']=
        id(media+'-e-percent').valueAsNumber;
    }

    return body;
  }

  function validBody(body){
    if(!body)return false;

    for(const media of mediaTypes){
      for(const level of ['e','d']){
        const p='p_'+media+'_'+level;
        const rating=body[p+'_rating'];
        const votes=body[p+'_votes'];

        if(
          !Number.isFinite(rating)||
          rating<0||rating>10||
          Math.abs(
            rating*100-Math.round(rating*100)
          )>0.000001||
          !Number.isSafeInteger(votes)||
          votes<0
        )return false;
      }

      const e='p_'+media+'_e';
      const d='p_'+media+'_d';

      if(
        body[e+'_rating']<body[d+'_rating']||
        body[e+'_votes']<body[d+'_votes']||
        (
          body[e+'_rating']===body[d+'_rating']&&
          body[e+'_votes']===body[d+'_votes']
        )
      )return false;

      const percent=body[e+'_percent'];

      if(
        !Number.isInteger(percent)||
        percent<1||percent>99
      )return false;
    }

    return true;
  }

  function dirty(){
    if(!selected())return false;

    const a=readForm();
    const b=bodyFromDocument(selected());

    return Object.keys(b).some(k=>a[k]!==b[k]);
  }

  function sync(){
    const invalid=!validBody(readForm());
    const changed=dirty();

    for(const field of fields){
      field.disabled=working||!state;
    }

    id('save').disabled=
      working||!state||invalid||!changed;

    id('restore').disabled=
      working||!state||!changed;

    id('preview').disabled=
      working||!state?.draft||changed||invalid;

    id('activate').disabled=
      working||!state?.draft||changed||invalid||
      plan?.ready!==true||
      plan.draftVersion!==state.draft.version||
      plan.activeVersion!==state.active.version;

    id('refresh').disabled=working;
  }

  function clearPlan(){
    plan=null;

    id('preview-result').hidden=true;
    id('preview-status').textContent='';
    id('stats').replaceChildren();
    id('conflict').textContent='';
    id('plan-note').textContent='';
    id('change-rows').replaceChildren();

    id('changes').hidden=true;
    id('changes').open=false;

    sync();
  }

  function distribution(){
    for(const media of mediaTypes){
      const percent=id(media+'-e-percent').valueAsNumber;

      if(
        !Number.isInteger(percent)||
        percent<1||percent>99
      ){
        id(media+'-distribution').textContent=
          'Введите значение от 1 до 99.';

        id(media+'-progress').value=0;
        continue;
      }

      const e=Math.round(365*percent/100);

      id(media+'-progress').value=percent;

      id(media+'-distribution').textContent=
        'E: '+percent+'% · '+e+
        ' / D: '+(100-percent)+'% · '+(365-e);
    }
  }

  function render(){
    const doc=selected();

    id('active-version').textContent=
      'Версия '+state.active.version;

    id('draft-version').textContent=state.draft
      ?'Версия '+state.draft.version
      :'Не создан';

    for(const media of mediaTypes){
      for(const level of levels){
        const p=media+'-'+level.toLowerCase();
        const active=state.active[media][level];

        id(p+'-rating').value=doc[media][level].rating;
        id(p+'-votes').value=doc[media][level].votes;

        id(p+'-active').textContent=
          'Действует: '+active.rating.toFixed(2)+
          ' · '+format(active.votes)+' голосов';
      }

      id(media+'-e-percent').value=doc[media].E.percent;

      const e=state.active[media].E;
      const d=state.active[media].D;

      id(media+'-active-distribution').textContent=
        'Действует: E '+e.percent+'% / D '+d.percent+'%';
    }

    distribution();

    id('data').hidden=false;

    sync();
  }

  function begin(){
    working=true;
    sync();
  }

  function end(epoch){
    if(epoch!==generation)return;
    working=false;
    sync();
  }

  function accessDenied(code){
    const callback=denied;
    clear();

    if(callback)callback(code);
  }

  const reasons={
    EDITORIAL_DRAFT_REQUIRED:
      'Сначала сохраните черновик.',

    EDITORIAL_PIN_CONFLICT:
      'Новые правила конфликтуют с закреплённым произведением.',

    PROTECTED_CALENDAR_GAP:
      'В защищённой части календаря отсутствует позиция.',

    PROTECTED_QUOTA_CONFLICT:
      'Защищённые назначения конфликтуют с новыми пропорциями.',

    REBALANCE_QUOTA_MISMATCH:
      'Невозможно обеспечить заданные пропорции категорий.',

    EDITORIAL_STALE_INPUT:
      'Данные изменились. Выполните новый расчёт.',

    EDITORIAL_STALE_POLICY:
      'Версия правил изменилась. Обновите раздел.',

    EDITORIAL_STALE_DATE:
      'Дата расчёта устарела. Выполните новый расчёт.',

    EDITORIAL_AUTOMATION_BUSY:
      'Автоматизация выполняет задачу. Повторите позднее.',

    EDITORIAL_EXTENSION_BUSY:
      'Календарь сейчас обновляется.',

    INVALID_POLICY:
      'Некорректные параметры правил.'
  };

  function explain(reason){
    if(typeof reason!=='string')return 'Не удалось выполнить операцию.';

    if(reason.startsWith('REBALANCE_PLAN_UNAVAILABLE:')){
      return 'Недостаточно подходящих произведений для даты '+
        reason.split(':')[1]+'.';
    }

    return reasons[reason]||
      'Операция недоступна: '+reason;
  }

  async function load(keepOutcome=false){
    if(!request||working)return;

    const epoch=++generation;
    const call=request;

    clearPlan();

    if(!keepOutcome)outcome('');

    id('data').hidden=true;
    state=null;

    feedback('Загрузка правил…');

    begin();

    try{
      const response=await call('policy');

      if(epoch!==generation)return;

      if([401,403].includes(response.status)){
        accessDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const value=await response.json();

      if(epoch!==generation)return;
      if(!validState(value))throw Error();

      state=value;
      render();
      feedback('');

    }catch{
      if(epoch===generation){
        feedback('Не удалось загрузить правила.',true);
      }

    }finally{
      end(epoch);
    }
  }

  async function save(){
    if(working||!state||!dirty())return;

    const body=readForm();

    if(!validBody(body)){
      feedback(
        'Категория E должна иметь более строгие требования, чем D.',
        true
      );
      return;
    }

    const epoch=generation;
    const call=request;
    const previousVersion=state.active.version;

    clearPlan();
    outcome('');

    begin();

    try{
      const response=await call('save-policy',body);

      if(epoch!==generation)return;

      if([401,403].includes(response.status)){
        accessDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const value=await response.json();

      if(epoch!==generation)return;

      if(
        !validState(value)||
        !value.draft||
        value.active.version!==previousVersion
      )throw Error();

      const saved=bodyFromDocument(value.draft);

      if(
        Object.keys(body).some(k=>body[k]!==saved[k])
      )throw Error();

      state=value;

      render();

      feedback(
        'Черновик сохранён. Действующие правила не изменены.'
      );

    }catch{
      if(epoch===generation){
        state=null;
        id('data').hidden=true;

        feedback(
          'Результат сохранения не подтверждён. Обновите раздел.',
          true
        );
      }

    }finally{
      end(epoch);
    }
  }

  function stat(label,value){
    const item=node('div',undefined,'policy-stat');

    item.append(
      node('span',label),
      node('strong',format(value))
    );

    id('stats').append(item);
  }

  function validPreview(value){
    if(
      !value||
      typeof value.ready!=='boolean'||
      value.activeVersion!==state?.active.version||
      value.draftVersion!==state?.draft?.version||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.today)||
      !/^[a-f0-9]{32}$/.test(value.revision)||
      !['movie','tv'].every(
        m=>Number.isSafeInteger(value.candidateCounts?.[m])&&
          value.candidateCounts[m]>=0
      )
    )return false;

    if(!value.ready)return typeof value.reason==='string';

    const s=value.summary;

    return (
      /^[a-f0-9]{64}$/.test(value.planDigest)&&
      s?.positions===716&&
      s.protectedPositions===16&&
      [
        s.replaced,s.added,s.categoryChanged,s.unchanged
      ].every(x=>Number.isInteger(x)&&x>=0&&x<=716)&&
      Array.isArray(value.changes)&&
      value.changes.length+s.unchanged===716&&
      mediaTypes.every(m=>
        levels.every(c=>
          s[m]?.[c]===state.draft[m][c].slots
        )
      )
    );
  }

  function renderPreview(value){
    id('preview-result').hidden=false;
    id('stats').replaceChildren();

    stat('Подтверждённые кандидаты · фильмы',
      value.candidateCounts.movie);

    stat('Подтверждённые кандидаты · сериалы',
      value.candidateCounts.tv);

    if(!value.ready){
      id('preview-status').textContent=
        'Активация недоступна';

      id('preview-status').className='policy-error';

      id('conflict').textContent=
        explain(value.reason)+
        (value.conflictDate
          ?' Дата: '+value.conflictDate
          :'')+
        (value.conflictMedia
          ?' · '+(value.conflictMedia==='movie'
            ?'Фильм':'Сериал')
          :'');

      return;
    }

    const s=value.summary;

    id('preview-status').textContent=
      'Полный план сформирован';

    id('preview-status').className='policy-success';

    stat('Позиции плана',s.positions);
    stat('Замены произведений',s.replaced);
    stat('Новые позиции',s.added);
    stat('Изменения категории',s.categoryChanged);
    stat('Без замены или смены категории',s.unchanged);
    stat('Защищённые позиции',s.protectedPositions);

    id('conflict').textContent=
      'Фильмы E/D: '+s.movie.E+'/'+s.movie.D+
      ' · Сериалы E/D: '+s.tv.E+'/'+s.tv.D;

    for(const change of value.changes){
      const row=node('tr');

      row.append(
        node('td',change.date),
        node('td',change.media==='movie'
          ?'Фильм':'Сериал'),
        node('td',change.previousId??'—'),
        node('td',change.replacementId),
        node('td',(change.previousCategory??'—')+
          ' → '+change.category)
      );

      id('change-rows').append(row);
    }

    id('changes').hidden=value.changes.length===0;

    id('plan-note').textContent=
      'Расчёт показывает изменения назначений и категорий. '+
      'Сервер при активации также может обновить метаданные карточек.';

    sync();
  }

  async function preview(){
    if(
      working||!state?.draft||dirty()||
      !validBody(readForm())
    )return;

    const epoch=generation;
    const call=request;

    clearPlan();
    outcome('');

    begin();

    feedback('Выполняется предварительный пересчёт…');

    try{
      const response=await call('policy-preview',{});

      if(epoch!==generation)return;

      if([401,403].includes(response.status)){
        accessDenied(response.status);
        return;
      }

      const value=await response.json();

      if(epoch!==generation)return;

      if(response.status!==200){
        feedback(explain(value.error),true);
        return;
      }

      if(!validPreview(value))throw Error();

      plan=value;

      renderPreview(plan);
      feedback('');

    }catch{
      if(epoch===generation){
        clearPlan();

        feedback(
          'Не удалось выполнить предварительный расчёт.',
          true
        );
      }

    }finally{
      end(epoch);
    }
  }

  async function activate(){
    if(
      working||!state?.draft||dirty()||
      plan?.ready!==true||
      plan.activeVersion!==state.active.version||
      plan.draftVersion!==state.draft.version
    )return;

    const approved=plan;

    if(!window.confirm(
      'Активировать версию '+approved.draftVersion+'?\n\n'+
      'План: 716 позиций.\n'+
      'Замены: '+approved.summary.replaced+'.\n'+
      'Новые позиции: '+approved.summary.added+'.\n'+
      'Сегодня и ближайшие 7 дней защищены.\n\n'+
      'Операция изменит действующий календарь.'
    )){
      feedback('Активация отменена.');
      return;
    }

    const epoch=generation;
    const call=request;

    const payload={};

    for(const key of [
      'today','activeVersion','draftVersion',
      'revision','planDigest'
    ]){
      payload[key]=approved[key];
    }

    clearPlan();

    begin();

    feedback('Активация правил…');

    let reload=false;

    try{
      const response=await call('activate-policy',payload);

      if(epoch!==generation)return;

      if([401,403].includes(response.status)){
        accessDenied(response.status);
        return;
      }

      const result=await response.json();

      if(epoch!==generation)return;

      if(response.status!==200){
        feedback(explain(result.error),true);
        return;
      }

      if(
        result.activeVersion!==approved.draftVersion||
        !Number.isInteger(result.changed)
      )throw Error();

      outcome(
        'Версия '+result.activeVersion+' активирована. '+
        'Заменено: '+result.replaced+'. '+
        'Обновлено карточек: '+result.metadataUpdated+'. '+
        'Добавлено: '+result.added+'.'
      );

      reload=true;

    }catch{
      if(epoch===generation){
        state=null;
        id('data').hidden=true;

        feedback(
          'Результат активации не подтверждён. '+
          'Обновите раздел перед повторным действием.',
          true
        );
      }

    }finally{
      end(epoch);
    }

    if(reload&&epoch===generation)await load(true);
  }

  function clear(){
    generation++;
    request=null;
    denied=null;
    state=null;
    plan=null;
    working=false;

    for(const field of fields)field.value='';

    for(const media of mediaTypes){
      id(media+'-distribution').textContent='';
      id(media+'-active-distribution').textContent='';
      id(media+'-progress').value=0;

      for(const level of ['e','d']){
        id(media+'-'+level+'-active').textContent='';
      }
    }

    id('active-version').textContent='';
    id('draft-version').textContent='';
    id('data').hidden=true;

    clearPlan();
    feedback('');
    outcome('');
  }

  function open(call,onDenied){
    request=call;
    denied=onDenied;
    load();
  }

  id('form').onsubmit=event=>{
    event.preventDefault();
    save();
  };

  id('form').oninput=()=>{
    clearPlan();
    distribution();
    outcome('');

    feedback(
      validBody(readForm())
        ?'Есть несохранённые изменения.'
        :'Проверьте значения рейтингов, голосов и долей.',
      !validBody(readForm())
    );

    sync();
  };

  id('restore').onclick=()=>{
    if(!state||working)return;

    clearPlan();
    render();

    feedback('Сохранённые значения восстановлены.');
  };

  id('preview').onclick=preview;
  id('activate').onclick=activate;

  id('refresh').onclick=()=>{
    if(
      dirty()&&
      !window.confirm('Отбросить несохранённые изменения?')
    )return;

    load();
  };

  window.MovenPolicy=Object.freeze({
    open,
    clear,
    reset:clear,
    busy:()=>working
  });
})();

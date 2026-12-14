'use strict';

(()=>{
  const id=name=>document.getElementById('classics-'+name);
  const limit=30;
  const number=n=>Number.isFinite(n)
    ?new Intl.NumberFormat('ru-RU').format(n):'—';

  let request=null, denied=null, data=null;
  let offset=0, generation=0, working=false;

  const reasons={
    EDITORIAL_DATE_PROTECTED:'Дата защищена',
    EDITORIAL_POSITION_MISSING:'Позиция календаря отсутствует',
    EDITORIAL_POSITION_PINNED:'Позиция закреплена',
    EDITORIAL_SAME_WORK:'Уже назначено на эту дату',
    EDITORIAL_CANDIDATE_UNAVAILABLE:'Нет подтверждённых данных',
    EDITORIAL_CLASSIC_NOT_ELIGIBLE:'Не соответствует требованиям',
    EDITORIAL_EARLY_REPEAT:'Повтор в пределах 365 дней',
    EDITORIAL_STALE_INPUT:'Данные изменились',
    EDITORIAL_STALE_POSITION:'Позиция изменилась',
    EDITORIAL_AUTOMATION_BUSY:'Выполняется автоматизация',
    EDITORIAL_EXTENSION_BUSY:'Сервер занят',
    EDITORIAL_UNRELEASED_WORK:'Произведение ещё не вышло'
  };

  function el(tag,cls,text){
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text!==undefined)node.textContent=text;
    return node;
  }

  function dayAfter(date,days){
    const value=new Date(date+'T00:00:00Z');
    value.setUTCDate(value.getUTCDate()+days);
    return value.toISOString().slice(0,10);
  }

  function defaultDate(){
    return new Date().toISOString().slice(0,10);
  }

  function feedback(message,error=false){
    id('feedback').textContent=message;
    id('feedback').classList.toggle('error',error);
  }

  function outcome(message,error=false){
    id('outcome').textContent=message;
    id('outcome').classList.toggle('error',error);
  }

  function setBusy(value){
    working=value;

    for(const node of id('filters').elements){
      node.disabled=value;
    }

    id('refresh').disabled=value;

    id('prev').disabled=value||offset===0;
    id('next').disabled=value||!data||
      offset+limit>=data.filtered;

    for(const button of id('rows').querySelectorAll('button')){
      button.disabled=value||
        button.dataset.eligible!=='true';
    }
  }

  function invalidate(){
    generation++;
    data=null;
    id('data').hidden=true;
    id('rows').replaceChildren();
    id('current-image').replaceChildren();
  }

  function clear(){
    invalidate();
    request=null;
    denied=null;
    setBusy(false);
    feedback('');
    outcome('');
  }

  function reset(){
    offset=0;
    id('filters').reset();
    id('date').value=defaultDate();
  }

  function image(parent,...paths){
    const path=paths.find(value=>
      typeof value==='string'&&
      /^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(value)
    );

    if(!path)return;

    const img=el('img');
    img.src='https://image.tmdb.org/t/p/w300'+path;
    img.alt='';
    img.loading='lazy';
    img.referrerPolicy='no-referrer';
    img.onerror=()=>img.remove();

    parent.append(img);
  }

  function valid(result,date,media){
    return result&&
      result.date===date&&result.media===media&&
      /^\d{4}-\d{2}-\d{2}$/.test(result.today)&&
      /^[a-f0-9]{32}$/.test(result.revision)&&
      result.limit===limit&&result.offset===offset&&
      Number.isSafeInteger(result.filtered)&&
      result.filtered>=0&&
      result.summary&&
      ['total','confirmed','eligible','voteExceptions']
        .every(k=>Number.isSafeInteger(result.summary[k])
          &&result.summary[k]>=0)&&
      Array.isArray(result.items)&&
      result.items.length<=limit&&
      result.items.every(item=>
        item.mediaType===media&&
        Number.isSafeInteger(item.tmdbId)&&item.tmdbId>0&&
        typeof item.title==='string'&&
        typeof item.eligible==='boolean'&&
        typeof item.voteException==='boolean'
      );
  }

  function makeRow(item){
    const tr=el('tr');
    tr.dataset.id=String(item.tmdbId);

    const work=el('td');
    const wrap=el('div','reserve-work');
    const thumb=el('div','reserve-thumb');

    image(thumb,item.backdropPath,item.posterPath);

    const copy=el('div');
    copy.append(
      el('div','reserve-work-title',item.title),
      el('div','reserve-secondary',[
        item.originalTitle!==item.title
          ?item.originalTitle:'',
        item.releaseDate?.slice(0,4)
      ].filter(Boolean).join(' · '))
    );

    wrap.append(thumb,copy);
    work.append(wrap);

    const score=el('td');
    const rating=item.confirmedRating??item.storedRating;
    const verified=Number.isFinite(item.confirmedRating);

    score.append(
      el('div','reserve-score',
        Number.isFinite(rating)
          ?'★ '+rating.toFixed(2):'—'),
      el('div','reserve-secondary',
        verified?'Подтверждён':'Сохранённый')
    );

    const votes=el('td','',
      number(item.confirmedVotes??item.storedVotes));

    const state=el('td');

    state.append(el(
      'div',
      item.eligible?'reserve-green':'reserve-secondary',
      item.eligible?'Подходит':
        reasons[item.reason]||'Недоступно'
    ));

    if(item.voteException){
      state.append(el('div','reserve-gold',
        'Исключение по голосам'));
    }

    const action=el('td');
    const button=el('button','classics-assign','Назначить');

    button.type='button';
    button.dataset.eligible=String(item.eligible);
    button.disabled=!item.eligible||Boolean(data.blocked);

    button.onclick=()=>assign(item);
    action.append(button);

    tr.append(work,score,votes,state,action);

    return tr;
  }

  function render(result){
    data=result;

    id('date').min=result.today;
    id('date').max=dayAfter(result.today,365);

    id('current-title').textContent=
      result.currentTitle||
      (result.expectedId?'TMDB #'+result.expectedId:
        'Нет назначения');

    id('current-category').textContent=
      result.category?'Категория '+result.category:'';

    id('position-status').textContent=
      result.blocked
        ?reasons[result.blocked]||'Недоступно'
        :'Доступно для назначения';

    image(id('current-image'),
      result.currentBackdrop,result.currentPoster);

    for(const [key,value] of Object.entries({
      total:result.summary.total,
      confirmed:result.summary.confirmed,
      ready:result.summary.eligible,
      exceptions:result.summary.voteExceptions
    })){
      id(key).textContent=number(value);
    }

    id('rows').replaceChildren(
      ...result.items.map(makeRow)
    );

    id('count').textContent='Найдено: '+number(result.filtered);

    id('page').textContent=
      'Страница '+(Math.floor(offset/limit)+1)+
      ' из '+Math.max(1,Math.ceil(result.filtered/limit));

    id('prev').disabled=offset===0;
    id('next').disabled=offset+limit>=result.filtered;

    id('data').hidden=false;

    feedback(result.items.length?'':'Подходящих записей не найдено.');
  }

  async function load(){
    if(!request||working)return;

    invalidate();

    const epoch=generation;
    const call=request;
    const onDenied=denied;
    const date=id('date').value;
    const media=id('media').value;

    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){
      feedback('Выберите дату публикации.',true);
      return;
    }

    feedback('Загрузка каталога…');

    try{
      const response=await call('classic-catalog',{
        p_date:date,
        p_media:media,
        p_search:id('search').value.trim()||null,
        p_eligible_only:id('eligible').checked,
        p_limit:limit,
        p_offset:offset
      });

      if(epoch!==generation)return;

      if([401,403].includes(response.status)){
        clear();
        onDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const result=await response.json();

      if(epoch!==generation)return;
      if(!valid(result,date,media))throw Error();

      render(result);

    }catch{
      if(epoch!==generation)return;
      feedback('Не удалось загрузить каталог. Обновите данные.',true);
    }
  }

  async function assign(item){
    if(working||!request||!data||data.blocked||
       !item.eligible||!data.items.includes(item))return;

    const selected=data;
    const epoch=generation;
    const call=request;
    const onDenied=denied;

    let writeAttempted=false;
    let refresh=false;

    setBusy(true);
    outcome('');
    feedback('Проверяем актуальность назначения…');

    try{
      const common={
        p_date:selected.date,
        p_media:selected.media,
        p_new_id:item.tmdbId
      };

      const response=await call('classic-preview',common);

      if(epoch!==generation)return;

      if([401,403].includes(response.status)){
        clear();
        onDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const preview=await response.json();

      if(epoch!==generation)return;

      if(!preview.eligible||
         preview.date!==selected.date||
         preview.media!==selected.media||
         preview.id!==item.tmdbId||
         preview.expectedId!==selected.expectedId||
         preview.category!==selected.category||
         preview.revision!==selected.revision||
         preview.rating!==item.confirmedRating||
         preview.votes!==item.confirmedVotes){

        outcome(reasons[preview.reason]||
          'Данные изменились. Проверьте обновлённый список.',true);

        refresh=true;
        return;
      }

      const confirmed=window.confirm(
        'Назначить «'+item.title+'» на '+selected.date+'?\n\n'+
        'Категория '+preview.category+
        '. Рейтинг: '+number(preview.rating)+
        '. Голоса: '+number(preview.votes)+
        (item.voteException?'\nИсключение по голосам.':'')+
        '\nПроизведение будет автоматически закреплено.'+
        (selected.date===data?.today
          ?'\n\nВнимание: произведение сегодняшнего дня уже могло быть показано пользователям.'
          :'')
      );

      if(!confirmed){
        feedback('Назначение отменено.');
        return;
      }

      writeAttempted=true;

      const placed=await call('place-classic',{
        ...common,
        p_expected_id:preview.expectedId,
        p_revision:preview.revision
      });

      if(epoch!==generation)return;

      if([401,403].includes(placed.status)){
        clear();
        onDenied(placed.status);
        return;
      }

      const result=await placed.json();

      if(epoch!==generation)return;

      if(placed.status===409){
        outcome(reasons[result.error]||
          'Назначение отклонено сервером.',true);
        refresh=true;
        return;
      }

      if(placed.status!==200||
         result.classic!==true||
         result.pinned!==true||
         result.date!==selected.date||
         result.media!==selected.media||
         result.category!==selected.category||
         result.previousId!==preview.expectedId||
         result.replacementId!==item.tmdbId){
        throw Error();
      }

      outcome('Произведение назначено и закреплено.');
      refresh=true;

    }catch{
      if(epoch!==generation)return;

      outcome(writeAttempted
        ?'Результат операции не подтверждён. Проверьте календарь перед повтором.'
        :'Не удалось выполнить предварительную проверку.',
        true);

      refresh=true;

    }finally{
      if(epoch===generation){
        setBusy(false);
        if(refresh)load();
      }
    }
  }

  function open(call,onDenied){
    request=call;
    denied=onDenied;
    if(!id('date').value)reset();
    load();
  }

  id('filters').onsubmit=event=>{
    event.preventDefault();
    offset=0;
    outcome('');
    load();
  };

  for(const key of ['date','media','eligible']){
    id(key).onchange=()=>{
      offset=0;
      outcome('');
      load();
    };
  }

  id('search').oninput=()=>{
    if(working)return;
    invalidate();
    offset=0;
    feedback('Нажмите «Найти».');
  };

  id('refresh').onclick=()=>load();

  id('prev').onclick=()=>{
    offset=Math.max(0,offset-limit);
    load();
  };

  id('next').onclick=()=>{
    if(data&&offset+limit<data.filtered){
      offset+=limit;
      load();
    }
  };

  window.MovenClassics=Object.freeze({
    open,clear,reset,busy:()=>working
  });
})();

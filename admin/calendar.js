
'use strict';

(()=>{
  const id=name=>document.getElementById(name);

  const buttons=Array.from(
    document.querySelectorAll('.admin-nav button')
  );

  const overviewButton=buttons[0];
  const calendarButton=buttons[1];
  const reserveButton=buttons[2];
  const classicsButton=buttons[3];

  let view='overview';
  let request=null;
  let info=null;
  let denied=null;
  let month=null;
  let data=null;
  let generation=0;
  let mutationBusy=false;
  let replacementEpoch=0;
  let replacementDialog=null;

  const dayPattern=/^\d{4}-\d{2}-\d{2}$/;

  function el(tag,cls,text){
    const node=document.createElement(tag);

    if(cls)node.className=cls;
    if(text!==undefined)node.textContent=text;

    return node;
  }

  function utcDate(value){
    return new Date(value+'T00:00:00Z');
  }

  function today(){
    return new Date().toISOString().slice(0,10);
  }

  function dateLabel(value,options){
    return new Intl.DateTimeFormat(
      'ru-RU',{...options,timeZone:'UTC'}
    ).format(utcDate(value));
  }

  function monthLabel(value){
    const text=dateLabel(
      value+'-01',
      {month:'long',year:'numeric'}
    );

    return text[0].toUpperCase()+text.slice(1);
  }

  function moveMonth(value,delta){
    const d=utcDate(value+'-01');
    d.setUTCMonth(d.getUTCMonth()+delta);
    return d.toISOString().slice(0,7);
  }

  function status(text,error=false){
    id('calendar-status').textContent=text;
    id('calendar-status').classList.toggle('error',error);
  }

  function clear(){
    window.MovenHistory.clear();id('history-panel').hidden=true;
    window.MovenAutomation.clear();
    id('automation-panel').hidden=true;
    window.MovenPolicy.clear();
    window.MovenReserve.clear();
    window.MovenClassics.clear();
    closeReplacement();
    generation++;
    request=null;
    info=null;
    denied=null;
    data=null;
    id('calendar-date').value='';
    id('calendar-date').min='';
    id('calendar-date').max='';
    id('calendar-date').disabled=true;

    id('calendar-data').hidden=true;
    id('calendar-rows').replaceChildren();
    id('calendar-range').textContent='';
    status('');
  }

  function reset(){
    window.MovenHistory.clear();id('history-panel').hidden=true;
    window.MovenAutomation.clear();
    id('automation-panel').hidden=true;
    window.MovenPolicy.reset();
    window.MovenReserve.reset();
    window.MovenClassics.reset();
    view='overview';
    month=null;
    id('calendar-media').value='all';
    id('calendar-category').value='all';
  }

  function selectView(next){
    id('policy-panel').hidden=next!=='policy';
    view=next;

    id('overview-panel').hidden=next!=='overview';
    id('calendar-panel').hidden=next!=='calendar';
    id('reserve-panel').hidden=next!=='reserve';
    id('classics-panel').hidden=next!=='classics';

    buttons.forEach((button,index)=>{
      const active=(
        next==='overview'&&index===0
      )||(
        next==='calendar'&&index===1
      )||(
        next==='reserve'&&index===2
      )||(
        next==='classics'&&index===3
      )||(
        next==='policy'&&index===4
      );

      button.classList.toggle('active',active);

      if(active){
        button.setAttribute('aria-current','page');
      }else{
        button.removeAttribute('aria-current');
      }
    });
  }

  function addImage(parent,card){
    const path=[card?.backdropPath,card?.posterPath].find(
      value=>typeof value==='string'
        &&/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(value)
    );

    if(!path)return;

    const image=el('img');
    image.alt='';
    image.loading='lazy';
    image.referrerPolicy='no-referrer';
    image.addEventListener(
      'error',()=>image.remove(),{once:true}
    );

    image.src='https://image.tmdb.org/t/p/w300'+path;

    parent.append(image);
  }

  function protectionIcon(){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');

    const attrs={
      viewBox:'0 0 24 24',
      fill:'none',
      stroke:'currentColor',
      'stroke-width':'1.7',
      'stroke-linecap':'round',
      'stroke-linejoin':'round',
      'aria-hidden':'true'
    };

    Object.entries(attrs).forEach(
      ([k,v])=>svg.setAttribute(k,v)
    );

    const rect=document.createElementNS(ns,'rect');

    Object.entries({
      x:'5',y:'10',width:'14',height:'11',rx:'2'
    }).forEach(([k,v])=>rect.setAttribute(k,v));

    const path=document.createElementNS(ns,'path');
    path.setAttribute('d','M8 10V7a4 4 0 0 1 8 0v3M12 14v3');

    svg.append(rect,path);

    return svg;
  }


  const actionErrors={
    EDITORIAL_DATE_PROTECTED:
      'Эта дата защищена от изменений.',
    EDITORIAL_STALE_INPUT:
      'Календарь изменился. Данные обновлены.',
    EDITORIAL_STALE_POSITION:
      'Произведение уже изменилось.',
    EDITORIAL_EXTENSION_BUSY:
      'Система занята. Повторите попытку.',
    EDITORIAL_POSITION_MISSING:
      'Позиция календаря отсутствует.'
  };

  async function changePin(day,card,media){
    if(mutationBusy||!request||!data||
       view!=='calendar'||day.dateProtected)return;

    const pinned=!card.pinned;
    const label=pinned?'Закрепить':'Открепить';

    if(!window.confirm(
      label+' произведение «'+card.title+'»?'
      +(card.isClassic&&!pinned
        ?'\nОтметка классики также может быть снята.'
        :'')
    ))return;

    const current=generation;
    const call=request;
    const onDenied=denied;

    mutationBusy=true;

    document.querySelectorAll('.calendar-pin-action')
      .forEach(button=>button.disabled=true);

    status('Сохранение изменений…');

    let message='';
    let failed=false;

    try{
      const response=await call('set-pin',{
        p_date:day.date,
        p_media:media,
        p_expected_id:card.tmdbId,
        p_pinned:pinned,
        p_revision:data.revision
      });

      if(current!==generation)return;

      if([401,403].includes(response.status)){
        clear();
        onDenied(response.status);
        return;
      }

      if(response.status!==200){
        const result=await response.json()
          .catch(()=>({}));

        failed=true;

        message=actionErrors[result.error]
          ||'Сервер отклонил изменение.';

      }else{
        const result=await response.json();

        if(result.id!==card.tmdbId||
           result.pinned!==pinned){
          throw Error('Unexpected response');
        }

        message=pinned
          ?'Произведение закреплено.'
          :'Закрепление снято.';
      }

    }catch{
      failed=true;
      message='Результат не подтверждён. Календарь обновляется.';
    }finally{
      mutationBusy=false;
    }

    if(current!==generation||view!=='calendar')return;

    await load();

    if(generation===current+1&&data){
      status(message,failed);
    }
  }

  function pinButton(day,card,media){
    const button=el(
      'button',
      'calendar-pin-action',
      card.pinned?'Открепить':'Закрепить'
    );

    button.type='button';
    button.disabled=mutationBusy;
    button.dataset.media=media;
    button.dataset.id=String(card.tmdbId);

    button.setAttribute(
      'aria-label',
      button.textContent+' '+card.title
    );

    button.onclick=()=>changePin(day,card,media);

    return button;
  }


  function closeReplacement(){
    replacementEpoch++;

    if(replacementDialog?.open){
      replacementDialog.close();
    }

    replacementDialog?.replaceChildren();
  }

  function replacementButton(day,card,media){
    const button=el(
      'button','calendar-replace-action','Заменить'
    );

    button.type='button';
    button.disabled=mutationBusy;
    button.dataset.media=media;
    button.dataset.id=String(card.tmdbId);

    button.setAttribute(
      'aria-label','Заменить '+card.title
    );

    button.onclick=()=>openReplacement(day,card,media);

    return button;
  }

  function replacementError(code){
    return ({
      EDITORIAL_DATE_PROTECTED:
        'Эта дата защищена.',
      EDITORIAL_POSITION_PINNED:
        'Сначала снимите закрепление.',
      EDITORIAL_STALE_INPUT:
        'Редакционные данные изменились.',
      EDITORIAL_STALE_POSITION:
        'Позиция календаря изменилась.',
      EDITORIAL_CANDIDATE_UNAVAILABLE:
        'Кандидат недоступен для замены.',
      EDITORIAL_CATEGORY_MISMATCH:
        'Категория произведения не совпадает.',
      EDITORIAL_EARLY_REPEAT:
        'Нарушение ограничения повторной публикации.',
      EDITORIAL_UNRELEASED_WORK:
        'Произведение ещё не выпущено.',
      EDITORIAL_EXTENSION_BUSY:
        'Система занята. Повторите попытку.',
      EDITORIAL_SAME_WORK:
        'Выбрано текущее произведение.'
    })[code]||'Сервер отклонил замену.';
  }

  async function openReplacement(day,card,media){
    if(mutationBusy||!request||!data||
       view!=='calendar'||day.dateProtected||
       card.pinned)return;

    closeReplacement();

    if(!replacementDialog){
      replacementDialog=el(
        'dialog','replacement-dialog'
      );

      replacementDialog.id='replacement-dialog';

      replacementDialog.setAttribute(
        'aria-labelledby','replacement-title'
      );

      replacementDialog.addEventListener(
        'cancel',event=>{
          event.preventDefault();

          if(!mutationBusy)closeReplacement();
        }
      );

      id('calendar-panel').append(replacementDialog);
    }

    const epoch=replacementEpoch;
    const current=generation;
    const call=request;
    const onDenied=denied;
    const revision=data.revision;

    const alive=()=>
      epoch===replacementEpoch
      &&current===generation
      &&replacementDialog.open;

    const heading=el('div','replacement-heading');

    const title=el(
      'h2','','Замена произведения'
    );

    title.id='replacement-title';

    const close=el('button','replacement-close','×');

    close.type='button';

    close.setAttribute('aria-label','Закрыть');

    close.onclick=()=>{
      if(!mutationBusy)closeReplacement();
    };

    heading.append(title,close);

    const context=el(
      'div','replacement-context',
      dateLabel(day.date,{
        day:'numeric',
        month:'long',
        year:'numeric'
      })
      +' · '+(media==='movie'?'Фильм':'Сериал')
      +' · Категория '+card.category
    );

    const existing=el('div','replacement-current');

    const thumb=el('div','week-thumb');

    addImage(thumb,card);

    const copy=el('div','');

    copy.append(
      el('div','replacement-muted','Текущее произведение'),
      el('div','replacement-name',card.title)
    );

    existing.append(thumb,copy);

    const message=el(
      'p','replacement-message','Проверяем резерв…'
    );

    message.id='replacement-message';
    message.setAttribute('role','status');

    const items=el('div','replacement-items');

    items.id='replacement-items';

    const pager=el('div','replacement-pager');

    const prev=el('button','','Назад');
    const next=el('button','','Далее');
    const count=el('span','replacement-muted');

    prev.type=next.type='button';

    pager.append(prev,count,next);
    pager.hidden=true;

    const footer=el('div','replacement-footer');

    const cancel=el('button','','Отмена');

    cancel.type='button';

    cancel.onclick=()=>{
      if(!mutationBusy)closeReplacement();
    };

    const apply=el(
      'button','replacement-apply','Подтвердить замену'
    );

    apply.id='replacement-apply';
    apply.type='button';
    apply.disabled=true;

    footer.append(cancel,apply);

    replacementDialog.replaceChildren(
      heading,context,existing,
      message,items,pager,footer
    );

    replacementDialog.showModal();

    let selected=null;
    let offset=0;
    let loading=false;
    const limit=30;

    function choose(candidate,button){
      if(mutationBusy||loading)return;

      selected=candidate;

      items.querySelectorAll('button')
        .forEach(node=>{
          const active=node===button;

          node.classList.toggle('selected',active);
          node.setAttribute(
            'aria-pressed',String(active)
          );
        });

      apply.disabled=false;
    }

    async function fetchCandidates(){
      if(loading||mutationBusy||!alive())return;

      loading=true;
      selected=null;
      apply.disabled=true;
      items.replaceChildren();
      pager.hidden=true;
      message.textContent='Проверяем резерв…';

      try{
        const response=await call('reserve',{
          p_media:media,
          p_date:day.date,
          p_limit:limit,
          p_offset:offset,
          p_category:card.category,
          p_available_only:true
        });

        if(!alive())return;

        if([401,403].includes(response.status)){
          closeReplacement();
          clear();
          onDenied(response.status);
          return;
        }

        if(response.status!==200)throw Error();

        const result=await response.json();

        if(!alive())return;

        if(result.positionId!==card.tmdbId||
           result.positionCategory!==card.category||
           result.revision!==revision){

          message.textContent=
            'Календарь изменился. Закройте окно и обновите данные.';

          return;
        }

        if(result.date!==day.date||
           result.media!==media||
           !Array.isArray(result.items)||
           !Number.isSafeInteger(result.filtered)||
           result.filtered<0||
           !Number.isSafeInteger(result.available)||
           !Number.isSafeInteger(result.reserve)||
           !Number.isSafeInteger(result.unverified)){
          throw Error('Invalid reserve response');
        }

        if(result.blocked){
          message.textContent=({
            PINNED:'Произведение закреплено.',
            PROTECTED:'Дата защищена.',
            NO_POSITION:'Позиция отсутствует.'
          })[result.blocked]
            ||'Замена заблокирована.';

          return;
        }

        if(!result.items.length){
          message.textContent=
            'Нет подходящих кандидатов. В резерве: '
            +result.reserve
            +'. Не подтверждено: '
            +result.unverified+'.';

          return;
        }

        if(!result.items.every(candidate=>
          Number.isSafeInteger(candidate.id)
          &&candidate.id>0
          &&candidate.id!==card.tmdbId
          &&typeof candidate.title==='string'
          &&candidate.title.trim()
          &&candidate.category===card.category
          &&candidate.reason===null
        ))throw Error('Invalid candidate');

        message.textContent=
          'Доступно кандидатов: '+result.filtered;

        for(const candidate of result.items){
          const button=el(
            'button','replacement-candidate'
          );

          button.type='button';
          button.dataset.id=String(candidate.id);

          button.setAttribute('aria-pressed','false');

          const name=el(
            'span','replacement-name',candidate.title
          );

          const meta=el('span','replacement-muted');

          const details=[candidate.category];

          if(Number.isFinite(candidate.rating)){
            details.push(
              '★ '+candidate.rating.toFixed(1)
            );
          }

          if(Number.isFinite(candidate.votes)){
            details.push(
              new Intl.NumberFormat('ru-RU')
                .format(candidate.votes)+' голосов'
            );
          }

          if(candidate.released){
            details.push(
              String(candidate.released).slice(0,4)
            );
          }

          meta.textContent=details.join(' · ');

          button.append(name,meta);

          button.onclick=()=>choose(candidate,button);

          items.append(button);
        }

        count.textContent=
          (offset+1)+'–'
          +(offset+result.items.length)
          +' из '+result.filtered;

        prev.disabled=offset===0;

        next.disabled=(
          offset+result.items.length>=result.filtered
        );

        pager.hidden=result.filtered<=limit;

      }catch{
        if(alive()){
          message.textContent=
            'Не удалось получить резерв. Откройте окно повторно.';
        }
      }finally{
        loading=false;
      }
    }

    prev.onclick=()=>{
      if(loading||mutationBusy)return;

      offset=Math.max(0,offset-limit);
      fetchCandidates();
    };

    next.onclick=()=>{
      if(loading||mutationBusy)return;

      offset+=limit;
      fetchCandidates();
    };

    apply.onclick=async()=>{
      if(!selected||loading||mutationBusy||!alive())return;

      const candidate=selected;

      if(!window.confirm(
        'Заменить «'+card.title+'» на «'
        +candidate.title+'» на '+day.date+'?'
        +(day.date===data?.today
          ?'\n\nВнимание: произведение сегодняшнего дня уже могло быть показано пользователям.'
          :'')
      ))return;

      mutationBusy=true;

      replacementDialog.querySelectorAll('button')
        .forEach(button=>button.disabled=true);

      message.textContent='Сохраняем замену…';

      let outcome='Результат не подтверждён.';
      let failed=true;
      let saved=false;

      try{
        const response=await call('replace',{
          p_date:day.date,
          p_media:media,
          p_expected_id:card.tmdbId,
          p_new_id:candidate.id,
          p_revision:revision
        });

        if(!alive())return;

        if([401,403].includes(response.status)){
          closeReplacement();
          clear();
          onDenied(response.status);
          return;
        }

        const result=await response.json()
          .catch(()=>({}));

        if(!alive())return;

        if(response.status!==200){
          outcome=replacementError(result.error);
        }else if(
          result.previousId===card.tmdbId
          &&result.replacementId===candidate.id
          &&result.date===day.date
          &&result.media===media
        ){
          saved=true;
        }

      }catch{
        outcome='Результат не подтверждён.';
      }finally{
        mutationBusy=false;
      }

      if(!alive())return;

      closeReplacement();

      await load();

      if(generation!==current+1||!data)return;

      if(saved){
        const position=data.days.find(
          row=>row.date===day.date
        );

        if(position?.[media]?.tmdbId===candidate.id){
          outcome='Произведение успешно заменено.';
          failed=false;
        }else{
          outcome=
            'Получено подтверждение сервера, но позиция изменилась. Проверьте календарь.';
        }
      }

      status(outcome,failed);
    };

    fetchCandidates();
  }

  function workCell(card,media,category,day){
    const td=el('td','calendar-'+media);

    if(!card){
      td.append(el('span','calendar-empty','Нет позиции'));
      return td;
    }

    if(category!=='all'&&card.category!==category){
      td.append(el('span','calendar-empty','—'));
      return td;
    }

    const wrap=el('div','week-film');
    const thumb=el('div','week-thumb');

    addImage(thumb,card);

    const copy=el('div','');
    const title=el(
      'div','week-name',
      card.title||'Нет названия'
    );

    const meta=el('div','calendar-card-details');

    if(Number.isFinite(card.rating)){
      meta.append(el(
        'span','calendar-rating',
        '★ '+card.rating.toFixed(1)
      ));
    }

    if(Number.isFinite(card.votes)){
      meta.append(el(
        'span','',
        new Intl.NumberFormat('ru-RU').format(card.votes)
          +' голосов'
      ));
    }

    if(['E','D'].includes(card.category)){
      meta.append(el(
        'span','calendar-category',card.category
      ));
    }

    if(card.pinned){
      meta.append(el(
        'span','calendar-pin','Закреплено'
      ));
    }

    if(card.isClassic){
      meta.append(el(
        'span','calendar-classic','Классика'
      ));
    }

    copy.append(title,meta);

    if(!day.dateProtected){
      const actions=el('div','calendar-actions');
      actions.append(pinButton(day,card,media));

      if(!card.pinned){
        actions.append(
          replacementButton(day,card,media)
        );
      }
      copy.append(actions);
    }
    wrap.append(thumb,copy);
    td.append(wrap);

    return td;
  }

  function render(){
    if(!data)return;

    const picker=id('calendar-date');

    picker.min=data.firstDate||'';
    picker.max=data.lastDate||'';

    const availableDays=data.days.filter(day=>
      data.firstDate&&data.lastDate&&
      day.date>=data.firstDate&&day.date<=data.lastDate
    );

    picker.disabled=availableDays.length===0;

    if(!availableDays.some(day=>day.date===picker.value)){
      picker.value=availableDays.some(day=>day.date===data.today)
        ?data.today
        :(availableDays[0]?.date||'');
    }

    const media=id('calendar-media').value;
    const category=id('calendar-category').value;

    const rows=[];

    for(const day of data.days){
      const inRange=Boolean(
        data.firstDate&&data.lastDate
        &&day.date>=data.firstDate
        &&day.date<=data.lastDate
      );

      if(!inRange)continue;

      const selected=media==='all'
        ?[day.movie,day.tv]
        :[day[media]];

      if(category!=='all'&&!selected.some(
        card=>card?.category===category
      ))continue;

      const row=el('tr','');
      row.dataset.date=day.date;

      if(day.date===picker.value){
        row.classList.add('is-selected');
      }

      if(day.date===data.today){
        row.classList.add('is-today');
      }

      if(!inRange){
        row.classList.add('outside-range');
      }

      const date=el('td','calendar-date');

      date.append(
        el('div','',dateLabel(
          day.date,{day:'numeric',month:'short'}
        )),
        el('div','calendar-weekday',dateLabel(
          day.date,{weekday:'short'}
        ))
      );

      if(day.date===data.today){
        date.append(el(
          'div','calendar-today-label','Сегодня'
        ));
      }

      const cell=el('td','');
      const label=el('div','calendar-position-status');

      if(!inRange){
        label.textContent='Вне календаря';
      }else if(!selected.some(Boolean)){
        label.textContent='Нет позиции';
      }else if(day.dateProtected){
        label.append(
          protectionIcon(),
          el('span','','Ручные изменения закрыты')
        );
      }else{
        label.classList.add('editable');
        label.textContent=day.automationProtected
          ?'Вручную доступно'
          :'Доступно для изменений';

        if(day.automationProtected){
          label.append(el(
            'small','calendar-auto-protected',
            'Защищено от автоматизации'
          ));
        }
      }

      cell.append(label);

      row.append(
        date,
        workCell(day.movie,'movie',category,day),
        workCell(day.tv,'tv',category,day),
        cell
      );

      rows.push(row);
    }

    id('calendar-rows').replaceChildren(...rows);

    document.querySelectorAll(
      '#calendar-panel .calendar-movie'
    ).forEach(node=>{
      node.hidden=media==='tv';
    });

    document.querySelectorAll(
      '#calendar-panel .calendar-tv'
    ).forEach(node=>{
      node.hidden=media==='movie';
    });

    document.querySelector('.calendar-table')
      .classList.toggle('single-media',media!=='all');

    id('calendar-month').textContent=monthLabel(month);

    id('calendar-prev').disabled=(
      !data.firstDate
      ||month<=data.firstDate.slice(0,7)
    );

    id('calendar-next').disabled=(
      !data.lastDate
      ||month>=data.lastDate.slice(0,7)
    );

    id('calendar-range').textContent=(
      data.firstDate&&data.lastDate
      ?dateLabel(data.firstDate,{
          day:'numeric',month:'short',year:'numeric'
        })
        +' — '+dateLabel(data.lastDate,{
          day:'numeric',month:'short',year:'numeric'
        })
      :'Календарь пуст'
    );

    id('calendar-data').hidden=false;

    status(
      rows.length===0
      ?'По выбранным фильтрам ничего не найдено.'
      :''
    );
  }

  function valid(data,expected){
    if(!data||data.month!==expected+'-01'
      ||!dayPattern.test(data.today)
      ||typeof data.revision!=='string'
      ||!data.revision
      ||!Array.isArray(data.days))return false;

    const start=utcDate(data.month);
    const end=utcDate(data.month);

    end.setUTCMonth(end.getUTCMonth()+1);

    const count=(end-start)/86400000;

    if(data.days.length!==count)return false;

    return data.days.every((day,index)=>{
      const expectedDay=new Date(
        start.getTime()+index*86400000
      ).toISOString().slice(0,10);

      return day?.date===expectedDay
        &&typeof day.dateProtected==='boolean'
        &&typeof day.automationProtected==='boolean';
    });
  }

  async function load(jumpToToday=false){
    if(!request||view!=='calendar')return;
    closeReplacement();

    month=month||today().slice(0,7);

    const current=++generation;
    const selectedMonth=month;
    id('calendar-date').disabled=true;
    const call=request;
    const onDenied=denied;

    data=null;

    id('calendar-data').hidden=true;
    id('calendar-rows').replaceChildren();
    id('calendar-month').textContent=monthLabel(month);
    id('calendar-prev').disabled=true;
    id('calendar-next').disabled=true;

    status('Загрузка календаря…');

    try{
      const response=await call(
        'calendar?month='+selectedMonth+'-01'
      );

      if(current!==generation)return;

      if([401,403].includes(response.status)){
        clear();
        onDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const result=await response.json();

      if(current!==generation)return;
      if(!valid(result,selectedMonth))throw Error();

      data=result;

      const target=typeof jumpToToday==='string'
        ?jumpToToday
        :(jumpToToday?data.today:null);

      if(target){
        id('calendar-date').value=target;
      }

      render();

      if(target){
        const row=Array.from(
          id('calendar-rows').querySelectorAll('tr')
        ).find(node=>node.dataset.date===target);

        row?.scrollIntoView({
          block:'center',
          inline:'nearest',
          behavior:'auto'
        });
      }

    }catch{
      if(current!==generation)return;

      status(
        'Не удалось загрузить календарь. Нажмите «Обновить».',
        true
      );
    }
  }

  function navigate(next){
    if(window.MovenAutomation.blockNavigation())return;
    if(window.MovenPolicy.busy())return;
    if(!request||mutationBusy||window.MovenClassics.busy())return;
    closeReplacement();

    generation++;
    selectView(next);
    const auto=next==='automation';
    id('automation-panel').hidden=!auto;
    buttons[5].classList.toggle('active',auto);
    if(auto){
      buttons.forEach((b,i)=>{
        if(i!==5){b.classList.remove('active');b.removeAttribute('aria-current')}
      });
      buttons[5].setAttribute('aria-current','page');
      for(const key of ['overview','calendar','reserve','classics','policy']){
        const node=id(key+'-panel');if(node)node.hidden=true;
      }
    }else{
      buttons[5].removeAttribute('aria-current');
      window.MovenAutomation.clear();
    }

    if(next!=='policy'){
      window.MovenPolicy.clear();
    }


    if(next!=='classics'){
      window.MovenClassics.clear();
    }

    if(next!=='reserve'){
      window.MovenReserve.clear();
    }

    const historyOpen=next==='history';
    id('history-panel').hidden=!historyOpen;
    buttons[6].classList.toggle('active',historyOpen);
    if(historyOpen){
      for(const [i,b] of Array.from(buttons).entries()){
        if(i!==6){b.classList.remove('active');b.removeAttribute('aria-current')}
      }
      buttons[6].setAttribute('aria-current','page');
      window.MovenOverview.clear();
      for(const k of ['overview','calendar','reserve','classics','policy','automation']){
        const node=id(k+'-panel');if(node)node.hidden=true;
      }
      id('calendar-data').hidden=true;
      id('calendar-rows').replaceChildren();
      window.MovenHistory.open(id('history-panel'),request,denied);
      return;
    }
    buttons[6].removeAttribute('aria-current');
    window.MovenHistory.clear();
    if(next==='automation'){
      window.MovenOverview.clear();
      id('calendar-data').hidden=true;
      id('calendar-rows').replaceChildren();
      window.MovenAutomation.open(id('automation-panel'),request,denied);
      return;
    }
    if(next==='policy'){
      window.MovenOverview.clear();

      id('calendar-data').hidden=true;
      id('calendar-rows').replaceChildren();

      window.MovenPolicy.open(request,denied);
      return;
    }

    if(next==='overview'){
      id('calendar-data').hidden=true;
      id('calendar-rows').replaceChildren();

      window.MovenOverview.load(request,info,denied);
    }else if(next==='calendar'){
      window.MovenOverview.clear();
      load();
    }else if(next==='reserve'){
      window.MovenOverview.clear();

      id('calendar-data').hidden=true;
      id('calendar-rows').replaceChildren();

      window.MovenReserve.open(request,denied);
    }else if(next==='classics'){
      window.MovenOverview.clear();
      id('calendar-data').hidden=true;
      id('calendar-rows').replaceChildren();
      window.MovenClassics.open(request,denied);
    }
  }

  function open(call,details,onDenied){
    request=call;
    info=details;
    denied=onDenied;
    navigate(view);
  }

  buttons[6].disabled=false;
  buttons[6].onclick=()=>navigate('history');
  buttons[5].disabled=false;
  buttons[5].onclick=()=>navigate('automation');
  buttons[4].disabled=false;
  buttons[4].onclick=()=>navigate('policy');

  overviewButton.onclick=()=>navigate('overview');

  calendarButton.disabled=false;
  calendarButton.onclick=()=>navigate('calendar');

  reserveButton.disabled=false;
  reserveButton.onclick=()=>navigate('reserve');

  classicsButton.disabled=false;
  classicsButton.onclick=()=>navigate('classics');

  const link=document.querySelector('.calendar-link');

  link.disabled=false;
  link.onclick=()=>navigate('calendar');

  id('calendar-date').onchange=()=>{
    if(mutationBusy||!data||view!=='calendar')return;

    const target=id('calendar-date').value;

    if(!dayPattern.test(target)||
       target<data.firstDate||target>data.lastDate){
      render();
      status('Дата находится вне календаря.',true);
      return;
    }

    month=target.slice(0,7);

    id('calendar-media').value='all';
    id('calendar-category').value='all';

    load(target);
  };

  id('calendar-prev').onclick=()=>{
    if(mutationBusy)return;
    month=moveMonth(month,-1);
    load();
  };

  id('calendar-next').onclick=()=>{
    if(mutationBusy)return;
    month=moveMonth(month,1);
    load();
  };

  id('calendar-today').onclick=()=>{
    if(mutationBusy)return;
    month=(data?.today||today()).slice(0,7);
    id('calendar-media').value='all';
    id('calendar-category').value='all';
    load(true);
  };

  id('calendar-refresh').onclick=()=>load();
  id('calendar-media').onchange=render;
  id('calendar-category').onchange=render;

  window.MovenCalendar=Object.freeze({
    open,clear,reset
  });
})();

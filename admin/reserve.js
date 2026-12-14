
'use strict';

(()=>{
  const id=name=>document.getElementById(name);
  const limit=30;

  let request=null;
  let denied=null;
  let media='movie';
  let offset=0;
  let generation=0;

  const labels={
    READY:'Готово по правилам',
    UNVERIFIED:'Ожидает проверки',
    UNAVAILABLE:'Недоступно',
    BELOW_POLICY:'Ниже требований',
    MISSING_METADATA:'Нет метаданных',
    NOT_READY:'Не готово'
  };

  function el(tag,cls,text){
    const node=document.createElement(tag);

    if(cls)node.className=cls;
    if(text!==undefined)node.textContent=text;

    return node;
  }

  function number(value){
    return Number.isFinite(value)
      ?new Intl.NumberFormat('ru-RU').format(value)
      :'—';
  }

  function feedback(message,error=false){
    id('reserve-feedback').textContent=message;
    id('reserve-feedback').classList.toggle('error',error);
  }

  function clear(){
    generation++;
    request=null;
    denied=null;

    id('reserve-summary').hidden=true;
    id('reserve-data').hidden=true;
    id('reserve-rows').replaceChildren();

    for(const key of [
      'total','confirmed','ready','unverified','e','d'
    ]){
      id('reserve-'+key).textContent='—';
    }

    id('reserve-count').textContent='';
    id('reserve-page').textContent='';

    feedback('');
  }

  function reset(){
    media='movie';
    offset=0;
    id('reserve-filters').reset();
    updateTabs();
  }

  function updateTabs(){
    for(const type of ['movie','tv']){
      const button=id('reserve-'+type);
      const active=media===type;

      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    }
  }

  function imagePath(item){
    return [item.backdropPath,item.posterPath].find(
      value=>typeof value==='string'
        &&/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(value)
    );
  }

  function row(item){
    const tr=el('tr');
    tr.dataset.id=String(item.tmdbId);

    const work=el('td');
    const wrap=el('div','reserve-work');
    const thumb=el('div','reserve-thumb');

    const path=imagePath(item);

    if(path){
      const image=el('img');
      image.alt='';
      image.loading='lazy';
      image.referrerPolicy='no-referrer';
      image.src='https://image.tmdb.org/t/p/w300'+path;

      image.addEventListener(
        'error',()=>image.remove(),{once:true}
      );

      thumb.append(image);
    }

    const copy=el('div');

    copy.append(el(
      'div','reserve-work-title',
      item.title||'Нет названия'
    ));

    const secondary=[
      item.originalTitle!==item.title
        ?item.originalTitle:'',
      item.releaseDate?.slice(0,4)
    ].filter(Boolean);

    copy.append(el(
      'div','reserve-secondary',secondary.join(' · ')
    ));

    wrap.append(thumb,copy);
    work.append(wrap);

    const rating=el('td');

    const displayed=(
      item.confirmedRating??item.storedRating
    );

    rating.append(
      el(
        'div','reserve-score',
        Number.isFinite(displayed)
          ?'★ '+displayed.toFixed(2):'—'
      ),
      el(
        'div','reserve-secondary',
        item.observed?'Подтверждён':'Сохранённый'
      )
    );

    if(item.observed){
      rating.append(el(
        'div','reserve-secondary',
        'Сохранённый: '+number(item.storedRating)
      ));
    }

    const votes=el(
      'td','',
      number(item.confirmedVotes??item.storedVotes)
    );

    if(item.observed){
      votes.append(el(
        'div','reserve-secondary',
        'Сохранённые: '+number(item.storedVotes)
      ));
    }

    const category=el('td');

    category.append(
      el('div','reserve-green',item.storedCategory),
      el(
        'div','reserve-secondary',
        item.observed
          ?'Подтверждённая: '
            +(item.confirmedCategory??'нет')
          :'Сохранённая'
      )
    );

    const status=el('td');
    const label=el(
      'span','reserve-status',labels[item.status]
    );

    label.dataset.status=item.status;
    status.append(label);

    if(item.checkedAt){
      const checked=new Date(item.checkedAt);

      if(Number.isFinite(checked.getTime())){
        status.append(el(
          'div','reserve-secondary',
          new Intl.DateTimeFormat(
            'ru-RU',{
              day:'numeric',
              month:'short',
              year:'numeric',
              timeZone:'UTC'
            }
          ).format(checked)
        ));
      }
    }

    tr.append(work,rating,votes,category,status);

    return tr;
  }

  function valid(result,selectedMedia){
    if(!result||result.media!==selectedMedia
       ||result.limit!==limit
       ||result.offset!==offset
       ||!result.summary
       ||!Number.isSafeInteger(result.filtered)
       ||result.filtered<0
       ||!Array.isArray(result.items)
       ||result.items.length>limit)return false;

    const keys=[
      'total','confirmed','ready',
      'unverified','storedE','storedD'
    ];

    if(!keys.every(key=>
      Number.isSafeInteger(result.summary[key])
      &&result.summary[key]>=0
    ))return false;

    return result.items.every(item=>
      item.mediaType===selectedMedia
      &&Number.isSafeInteger(item.tmdbId)
      &&item.tmdbId>0
      &&typeof item.title==='string'
      &&['E','D'].includes(item.storedCategory)
      &&Object.hasOwn(labels,item.status)
    );
  }

  function render(result){
    const summary=result.summary;

    for(const [key,value] of Object.entries({
      total:summary.total,
      confirmed:summary.confirmed,
      ready:summary.ready,
      unverified:summary.unverified,
      e:summary.storedE,
      d:summary.storedD
    })){
      id('reserve-'+key).textContent=number(value);
    }

    id('reserve-summary').hidden=false;

    id('reserve-rows').replaceChildren(
      ...result.items.map(row)
    );

    id('reserve-count').textContent=
      'Найдено: '+number(result.filtered);

    const pageCount=Math.max(
      1,Math.ceil(result.filtered/limit)
    );

    id('reserve-page').textContent=
      'Страница '+(Math.floor(offset/limit)+1)
      +' из '+pageCount;

    id('reserve-prev').disabled=offset===0;

    id('reserve-next').disabled=
      offset+limit>=result.filtered;

    id('reserve-data').hidden=false;

    feedback(
      result.items.length
        ?''
        :'По выбранным условиям ничего не найдено.'
    );
  }

  async function load(){
    if(!request)return;

    const selectedMedia=media;
    const current=++generation;
    const call=request;
    const onDenied=denied;

    id('reserve-data').hidden=true;
    id('reserve-summary').hidden=true;
    id('reserve-rows').replaceChildren();

    feedback('Загрузка резерва…');

    try{
      const response=await call('reserve-catalog',{
        p_media:selectedMedia,
        p_category:id('reserve-category').value||null,
        p_status:id('reserve-state').value||null,
        p_search:id('reserve-search').value.trim()||null,
        p_min_rating:id('reserve-rating').value
          ?Number(id('reserve-rating').value):null,
        p_limit:limit,
        p_offset:offset
      });

      if(current!==generation)return;

      if([401,403].includes(response.status)){
        clear();
        onDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const result=await response.json();

      if(current!==generation)return;

      if(!valid(result,selectedMedia))throw Error();

      render(result);

    }catch{
      if(current!==generation)return;

      feedback(
        'Не удалось загрузить резерв. Нажмите «Обновить».',
        true
      );
    }
  }

  function open(call,onDenied){
    request=call;
    denied=onDenied;
    updateTabs();
    load();
  }

  for(const type of ['movie','tv']){
    id('reserve-'+type).onclick=()=>{
      if(media===type)return;

      media=type;
      offset=0;
      updateTabs();
      load();
    };
  }

  id('reserve-filters').onsubmit=event=>{
    event.preventDefault();
    offset=0;
    load();
  };

  id('reserve-reset').onclick=()=>{
    id('reserve-filters').reset();
    offset=0;
    load();
  };

  id('reserve-refresh').onclick=()=>load();

  id('reserve-prev').onclick=()=>{
    offset=Math.max(0,offset-limit);
    load();
  };

  id('reserve-next').onclick=()=>{
    offset+=limit;
    load();
  };

  window.MovenReserve=Object.freeze({
    open,clear,reset
  });
})();

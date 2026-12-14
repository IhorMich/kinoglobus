
'use strict';

(()=>{
  const byId=id=>document.getElementById(id);
  const el=(tag,cls,text)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text!==undefined)node.textContent=text;
    return node;
  };

  let generation=0;

  const datePattern=/^\d{4}-\d{2}-\d{2}$/;

  function formatDate(value,long=false){
    if(typeof value!=='string'||!datePattern.test(value))
      return '—';

    const date=new Date(value+'T00:00:00Z');

    if(!Number.isFinite(date.getTime()))return '—';

    return new Intl.DateTimeFormat('ru-RU',{
      day:'numeric',
      month:long?'long':'short',
      ...(long?{year:'numeric'}:{}),
      timeZone:'UTC'
    }).format(date);
  }

  function imagePath(value,size){
    if(typeof value!=='string'||
       !/^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(value))
      return null;

    return 'https://image.tmdb.org/t/p/'+size+value;
  }

  function addImage(parent,path,size){
    const src=imagePath(path,size);

    if(!src)return;

    const img=el('img');
    img.alt='';
    img.referrerPolicy='no-referrer';
    img.addEventListener('error',()=>img.remove(),{once:true});
    img.src=src;

    parent.append(img);
  }

  function titleOf(card){
    return typeof card?.title==='string'&&card.title.trim()
      ?card.title:'Нет данных';
  }

  function flags(card){
    const result=[];

    if(['E','D'].includes(card?.category))
      result.push(card.category);

    if(card?.pinned===true)
      result.push('Закреплено');

    if(card?.isClassic===true)
      result.push('Классика');

    if(card?.isEditorial===true)
      result.push('Редакторское закрепление');

    return result;
  }


  function lockIcon(){
    const ns='http://www.w3.org/2000/svg';

    const svg=document.createElementNS(ns,'svg');

    const attrs={
      class:'admin-icon',
      viewBox:'0 0 24 24',
      fill:'none',
      stroke:'currentColor',
      'stroke-width':'1.7',
      'stroke-linecap':'round',
      'stroke-linejoin':'round',
      'aria-hidden':'true'
    };

    Object.entries(attrs).forEach(([k,v])=>{
      svg.setAttribute(k,v);
    });

    const rect=document.createElementNS(ns,'rect');

    Object.entries({
      x:'5',y:'10',width:'14',height:'11',rx:'2'
    }).forEach(([k,v])=>rect.setAttribute(k,v));

    const path=document.createElementNS(ns,'path');

    path.setAttribute(
      'd','M8 10V7a4 4 0 0 1 8 0v3M12 14v3'
    );

    svg.append(rect,path);

    return svg;
  }

  function protectionCell(day){
    const cell=el('td','week-lock');

    if(day.movie&&day.tv){
      const label=el('span','lock-label');

      label.append(
        lockIcon(),
        el('span','','Защищено от автоматизации')
      );

      cell.append(label);
    }else{
      cell.textContent='Неполные данные';
    }

    return cell;
  }

  function hero(card,label){
    const box=el('article','overview-hero');

    addImage(
      box,
      imagePath(card?.backdropPath,'w780')
        ?card.backdropPath:card?.posterPath,
      'w780'
    );

    const copy=el('div','hero-copy');

    copy.append(
      el('div','hero-label',label),
      el('div','hero-title',titleOf(card))
    );

    if(card?.originalTitle&&
       card.originalTitle!==card.title){
      copy.append(el(
        'div','hero-meta admin-original-title',
        card.originalTitle
      ));
    }

    const meta=el('div','hero-meta');

    if(Number.isFinite(card?.rating)){
      meta.append(el(
        'span','hero-rating','★ '+card.rating.toFixed(1)
      ));
    }

    flags(card).forEach(flag=>{
      meta.append(el('span','',flag));
    });

    if(card){
      const lock=el('span','hero-lock');
      lock.title='Защищено от автоматизации';
      lock.setAttribute('role','img');
      lock.setAttribute('aria-label','Защищено от автоматизации');
      lock.append(lockIcon());
      box.append(lock);
    }

    copy.append(meta);
    box.append(copy);

    return box;
  }

  function weekCell(card){
    const cell=el('td');
    const item=el('div','week-film');
    const thumb=el('div','week-thumb');

    addImage(
      thumb,
      imagePath(card?.backdropPath,'w300')
        ?card.backdropPath:card?.posterPath,
      'w300'
    );

    const text=el('div','');

    text.append(el('div','week-name',titleOf(card)));

    if(card?.originalTitle&&
       card.originalTitle!==card.title){
      text.append(el(
        'div','week-flags admin-original-title',
        card.originalTitle
      ));
    }

    const labels=flags(card);

    if(labels.length){
      text.append(el('div','week-flags',labels.join(' · ')));
    }

    item.append(thumb,text);
    cell.append(item);

    return cell;
  }

  function validOverview(data){
    if(!data||typeof data.date!=='string'||
       !datePattern.test(data.date)||
       data.today?.date!==data.date||
       !Array.isArray(data.nextSevenDays)||
       data.nextSevenDays.length!==7)
      return false;

    const start=new Date(data.date+'T00:00:00Z');

    if(!Number.isFinite(start.getTime()))return false;

    return data.nextSevenDays.every((day,i)=>{
      const expected=new Date(
        start.getTime()+(i+1)*86400000
      ).toISOString().slice(0,10);

      return day?.date===expected;
    });
  }

  function render(data){
    byId('overview-date').textContent=formatDate(data.date,true);
    byId('overview-date').dateTime=data.date;

    byId('overview-today').replaceChildren(
      hero(data.today.movie,'Фильм дня'),
      hero(data.today.tv,'Сериал дня')
    );

    const rows=data.nextSevenDays.map(day=>{
      const row=el('tr');

      row.append(
        el('td','',formatDate(day.date)),
        weekCell(day.movie),
        weekCell(day.tv),
        protectionCell(day)
      );

      return row;
    });

    byId('overview-week').replaceChildren(...rows);
    byId('overview-content').hidden=false;
  }

  function status(text,error=false){
    const node=byId('overview-status');

    node.textContent=text;
    node.classList.toggle('error',error);
  }

  function clear(){
    generation++;

    byId('overview-content').hidden=true;
    byId('overview-today').replaceChildren();
    byId('overview-week').replaceChildren();
    byId('overview-date').textContent='';
    byId('overview-date').removeAttribute('datetime');

    status('');
  }

  async function load(request,info,onDenied){
    clear();

    const current=generation;

    status('Загрузка календаря…');

    try{
      const response=await request('overview');

      if(current!==generation)return;

      if([401,403].includes(response.status)){
        clear();
        onDenied(response.status);
        return;
      }

      if(response.status!==200)throw Error();

      const data=await response.json();

      if(current!==generation)return;
      if(!validOverview(data))throw Error();

      render(data);
      status('');

    }catch{
      if(current!==generation)return;

      status(
        'Не удалось загрузить обзор. Нажмите «Обновить».',
        true
      );
    }
  }

  window.MovenOverview=Object.freeze({load,clear});
})();

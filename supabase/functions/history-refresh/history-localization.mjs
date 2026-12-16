
export const regions=Object.freeze({de:'DE',en:'US',es:'ES',fr:'FR',it:'IT',pl:'PL',ru:'RU',uk:'UA'});
const text=v=>typeof v==='string'?v.trim():'';
export function selectTranslations(media,rows){
 if(!Array.isArray(rows))throw Error('INVALID_TRANSLATIONS');
 const result={},field=media==='movie'?'title':'name';
 for(const [lang,region] of Object.entries(regions)){
  const options=rows.filter(r=>r?.iso_639_1===lang&&r.data&&typeof r.data==='object').sort((a,b)=>Number(a.iso_3166_1!==region)-Number(b.iso_3166_1!==region)||String(a.iso_3166_1||'').localeCompare(String(b.iso_3166_1||'')));
  const t={};for(const [dest,src] of [['title',field],['overview','overview']])for(const r of options){const s=text(r.data[src]);if(s){t[dest]=s;t[dest+'_locale']=lang+'-'+String(r.iso_3166_1||'');break;}}
  result[lang]=t;
 }return result;
}
export function localizations(media,p,translations,allows){
 const field=media==='movie'?'title':'name',originalField=media==='movie'?'original_title':'original_name';
 const original=text(p[originalField]),base=text(p[field]);
 const safe=s=>s&&allows({...p,[field]:s});
 const out={};
 for(const lang of Object.keys(regions)){
  const t=translations[lang]||{},translated=text(t.title);let title='',title_source='';
  if(!t.excluded&&safe(translated)&&String(t.title_locale||'').startsWith(lang+'-')){title=translated;title_source='translation';}
  else if(lang===p.original_language&&safe(original)){title=original;title_source='original_language';}
  else if(lang==='en'&&safe(base)){title=base;title_source='tmdb_en_us';}
  else if(safe(original)){title=original;title_source='original_fallback';}
  else if(safe(base)){title=base;title_source='tmdb_en_us_fallback';}
  if(!title)throw Error('NO_SAFE_TITLE');
  const overview=!t.excluded&&String(t.overview_locale||'').startsWith(lang+'-')?text(t.overview):'';
  out[lang]={title,title_source,overview,overview_source:overview?'translation':'missing'};
 }return out;
}

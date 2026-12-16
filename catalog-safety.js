/* One content policy for TMDB data and saved film snapshots. */
const movieCatalog = (() => {
  const blockedIds = new Set();
  const explicitTitle = /\b(?:porn(?:o|ography|ographic)?|hardcore sex|xxx|sex tape compilation)\b|порно(?:фильм|графия|ролик)?/iu;
  const explicitKeyword = /^(?:porn(?:o|ography|ographic film)?|adult film|adult video|hardcore sex|explicit sex|sexploitation|hentai|softcore porn(?:ography)?)$/iu;

  function readKeywords(item) {
    const metadata = item.keywords;
    if (metadata === undefined) return [];
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;

    const groups = [metadata.keywords, metadata.results].filter(group => group !== undefined);
    if (groups.some(group => !Array.isArray(group) ||
      group.some(keyword => typeof keyword?.name !== "string"))) return null;

    return groups.flat();
  }

  function hasExplicitMetadata(item) {
    const keywords = readKeywords(item);
    return keywords === null || [item.title, item.original_title, item.original, item.name, item.original_name]
      .some(title => explicitTitle.test(String(title || '').normalize('NFKC'))) ||
      keywords.some(keyword => explicitKeyword.test(String(keyword.name || '').trim()));
  }

  function allows(item) {
    return item?.adult === false && !blockedIds.has(Number(item.id)) && !hasExplicitMetadata(item);
  }

  function allowsPerson(person) {
    return person?.adult === false && !hasExplicitMetadata(person);
  }

  function allowsTrailer(video) {
    if (!video || video.adult === true) return false;
    const name = String(video.name || '').normalize('NFKC').replace(/[\s\p{Pd}]+/gu, ' ');
    return !explicitTitle.test(name) && !/\b(?:red band|uncensored|age restricted|adults? only)\b|\b18\s*\+|без цензуры/iu.test(name);
  }

  function savedFilm(record) {
    if (allows(record)) return record;
    if (!record || record.adult === true || hasExplicitMetadata(record) || blockedIds.has(Number(record.id))) return null;
    // Old snapshots did not record the classification. Keep the reference,
    // but do not show its title or artwork before a fresh lookup.
    const {id, cc, countries, productionCountries, watchedAt} = record;
    return {id, cc, countries, productionCountries, watchedAt};
  }

  function sanitize(data, endpoint) {
    if (!data || typeof data !== 'object') return data;
    const movie = /^(?:movie|tv)\/\d+$/.test(endpoint);
    const person = /^person\/\d+$/.test(endpoint);
    if ((movie || person) && readKeywords(data) === null) {
      throw new TypeError("Invalid catalog keyword metadata");
    }
    if ((movie && !allows(data)) || (person && !allowsPerson(data))) {
      if (movie && data.id != null) blockedIds.add(Number(data.id));
      const error = new Error('Этот материал недоступен.');
      error.code = 'CATALOG_RESTRICTED';
      throw error;
    }
    function filterRows(rows, strict) {
      return rows.filter(row => strict ? (row?.media_type === "person" ? allowsPerson(row) : allows(row)) : row?.adult !== true).map(clean);
    }
    function clean(item) {
      if (!item || typeof item !== 'object') return item;
      const result = {...item};
      for (const key of ['known_for', 'items']) {
        if (Array.isArray(item[key])) result[key] = filterRows(item[key], true);
      }
      for (const key of ['movie_credits', 'combined_credits', 'credits', 'aggregate_credits']) {
        if (item[key]) result[key] = clean(item[key]);
      }
      if (Array.isArray(item.cast)) result.cast = filterRows(item.cast, personCredits);
      if (Array.isArray(item.crew)) result.crew = filterRows(item.crew, personCredits);
      return result;
    }
    const personCredits = person || /^person\/\d+\/(?:movie|combined)_credits$/.test(endpoint);
    const result = clean(data);
    const filmResults = /^(?:discover\/(?:movie|tv)|search\/(?:movie|person|multi|tv)|(?:movie|tv)\/\d+\/(?:recommendations|similar))$/.test(endpoint);
    if (Array.isArray(result.results) && filmResults) {
      result.results = endpoint === 'search/person'
        ? result.results.filter(allowsPerson).map(clean)
        : filterRows(result.results, true);
    }
    return result;
  }

  async function request(input, options) {
    const url = new URL(input);
    window.KGSeries?.route(url);
    const endpoint = url.pathname.replace(/^\/3\//, '');
    if (/^(?:discover|search)\//.test(endpoint) || url.searchParams.has('include_adult')) {
      url.searchParams.set('include_adult', 'false');
    }
    if (/^(?:movie|tv)\/\d+$/.test(endpoint)) {
      const parts = new Set((url.searchParams.get('append_to_response') || '').split(',').filter(Boolean));
      parts.add('keywords');
      url.searchParams.set('append_to_response', [...parts].join(','));
    }
    const response = await fetch(url, options);
    // Consume failed responses before returning their HTTP status.
    // Preserve error JSON for callers that explicitly request it.
    let errorBody;
    if(!response.ok){
      try{
        errorBody={data:await response.json()};
      }catch(error){
        errorBody={error};
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      async json() {

        if(errorBody){
          const body=errorBody;
          errorBody=null;
          if("error" in body)throw body.error;
          return body.data;
        }
        const data = await response.json();
        if(!response.ok)return data;
        const normalized=window.KGSeries?.normalizeResponse(data,endpoint)||data,result=sanitize(normalized,endpoint);
        if(/^discover\/(?:movie|tv)$/.test(endpoint)&&['vote_average.desc','vote_count.desc'].includes(url.searchParams.get('sort_by'))){
          const rows=Array.isArray(normalized.results)?normalized.results:[],ratings=rows.map(f=>Number(f?.vote_average)),votes=rows.map(f=>Number(f?.vote_count));
          const valid=Array.isArray(normalized.results)&&ratings.every(r=>Number.isFinite(r)&&r>=0&&r<=10)&&votes.every(v=>Number.isInteger(v)&&v>=0);
          const ids=rows.map(f=>Number(f?.id));
          const uniqueIds=ids.every(id=>Number.isSafeInteger(id)&&id>0)&&new Set(ids).size===ids.length;
          result._kgRankingPage={count:rows.length,valid,uniqueIds,rMin:ratings.length?Math.min(...ratings):null,rMax:ratings.length?Math.max(...ratings):null,vMax:votes.length?Math.max(...votes):null,ratingDescending:valid&&ratings.every((r,i)=>!i||r<=ratings[i-1]),votesDescending:valid&&votes.every((v,i)=>!i||v<=votes[i-1])};
        }
        return result;
      }
    };
  }

  return Object.freeze({request, allows, savedFilm, allowsTrailer});
})();

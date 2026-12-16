
const languages=['de','en','es','fr','it','pl','ru','uk'];
const text=value=>typeof value==='string'?value.trim():'';

export function prepareManualWork(evidence,context){
    const {observation,decision,checkedOn}=evidence;
    const p=observation.payload;
    const media=context.media;
    const id=context.id;

    if (
        checkedOn!==context.today ||
        observation.media_type!==media ||
        observation.tmdb_id!==id ||
        p.id!==id ||
        p.adult!==false ||
        decision.status!=='eligible' ||
        decision.category!==context.category
    ) throw Error('INVALID_MANUAL_EVIDENCE');

    const originalTitle=text(
        media==='movie'?p.original_title:p.original_name
    );

    const rating=observation.rating;
    const votes=observation.votes;
    const release=observation.release_date;

    const pathValid=value=>
        typeof value==='string' &&
        /^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(value);

    const image=decision.image;

    if(
        !originalTitle ||
        decision.originalTitle!==originalTitle ||
        !/^[a-z]{2}$/.test(p.original_language||'') ||
        !text(p.overview) ||
        !Number.isFinite(rating) ||
        rating<0 || rating>10 ||
        !Number.isSafeInteger(votes) || votes<0 ||
        p.vote_average!==rating || p.vote_count!==votes ||
        !/^\d{4}-\d{2}-\d{2}$/.test(release||'') ||
        release>context.today ||
        p[media==='movie'?'release_date':'first_air_date']!==release ||
        !pathValid(p.poster_path) ||
        !pathValid(p.backdrop_path) ||
        image?.source!=='tmdb' ||
        image.path!==p.backdrop_path ||
        !Number.isSafeInteger(image.width) ||
        !Number.isSafeInteger(image.height) ||
        image.width<1280 || image.height<720
    ) throw Error('INVALID_MANUAL_EVIDENCE');

    if(
        !Array.isArray(p.genres) ||
        !p.genres.length ||
        p.genres.some(g=>
            !Number.isSafeInteger(g?.id)||g.id<=0
        )
    ) throw Error('INVALID_MANUAL_GENRES');

    if(media==='tv'&&(
        id===4498 ||
        !['Scripted','Miniseries'].includes(p.type) ||
        p.genres.some(g=>[99,10763,10764,10767].includes(g.id))
    )) throw Error('INVALID_MANUAL_TV_TYPE');

    const localized=decision.localized;

    if(!languages.every(
        language=>text(localized?.[language]?.overview)
    )) throw Error('INVALID_MANUAL_LOCALIZATIONS');

    const countryCodes=values=>[
        ...new Set(values.filter(
            code=>typeof code==='string' &&
                  /^[A-Z]{2}$/.test(code)
        ))
    ].sort();

    let countries=countryCodes(
        Array.isArray(p.origin_country)?p.origin_country:[]
    );

    if(!countries.length){
        countries=countryCodes(
            Array.isArray(p.production_countries)
                ?p.production_countries.map(x=>x?.iso_3166_1)
                :[]
        );
    }

    if(!countries.length)throw Error('INVALID_MANUAL_COUNTRIES');

    const titleLanguages=languages.filter(
        language=>text(localized[language].title)
    );

    const missingTitles=languages.filter(
        language=>!titleLanguages.includes(language)
    );

    const detailSnapshot={...p};

    delete detailSnapshot.images;
    delete detailSnapshot.translations;

    const work={
        id,media,adult:false,
        category:context.category,
        release,released:true,rating,votes,
        originalLanguage:p.original_language,
        originalTitle,
        title:text(localized.ru.title)||originalTitle,
        genres:p.genres,
        countries,
        backdrop:p.backdrop_path,
        localized,
        detailSnapshot,
        all8Descriptions:true,
        classification:media==='movie'?'MOVIE':'FICTION',
        contentType:p.type??null,
        snapshotVotes:votes,
        snapshotRating:rating,
        descriptionLanguages:languages,
        missingDescriptions:[],
        titleLanguages,
        missingTitles,
        all8Titles:missingTitles.length===0,
        calendarDate:null
    };

    return {work,image};
}

export async function assignmentDigest(context,evidence){
    const {observation,decision}=evidence;
    const p=observation.payload;

    const identity=[
        context.date,context.media,context.expectedId,
        context.id,context.revision,context.category,
        context.today,context.replacesEditorial===true,
        observation.rating,observation.votes,
        observation.release_date,
        p.title??p.name??null,
        p.original_title??p.original_name??null,
        p.poster_path??null,p.backdrop_path??null,
        decision.image?.width??null,
        decision.image?.height??null,
        decision.status,
        ...(context.move?[context.move]:[])
    ];

    const bytes=await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(identity))
    );

    return Array.from(
        new Uint8Array(bytes),
        x=>x.toString(16).padStart(2,'0')
    ).join('');
}

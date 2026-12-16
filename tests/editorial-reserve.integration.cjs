"use strict";
// Local disposable DB. Use archived validation only in the isolated fixture, never in the worker.
const {execFileSync}=require("node:child_process");
const {randomBytes}=require("node:crypto");
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
process.chdir(path.join(__dirname,".."));
const db="moven_reserve_"+randomBytes(8).toString("hex");
const report=process.env.MOVEN_EXTENSION_REPORT;
const json=(name)=>JSON.parse(fs.readFileSync(path.join(report,name+".json"),"utf8"));
const read=file=>fs.readFileSync("supabase/migrations/"+file,"utf8");
const literal=value=>"convert_from(decode('"+Buffer.from(JSON.stringify(value)).toString("base64")+"','base64'),'UTF8')::jsonb";
function sql(text,name=db){
    try{
        return execFileSync("docker",["exec","-i","supabase_db_moven","psql","-X","-qAt","-U","supabase_admin",
            "-v","ON_ERROR_STOP=1","-d",name],{input:text+"\n",encoding:"utf8",timeout:60_000,
            maxBuffer:4*1024*1024,stdio:["pipe","pipe","pipe"]}).trim();
    }catch(e){throw Error(String(e.stderr||e.message).slice(0,500));}
}
async function main(){
    const {buildCalendarPayload}=await import("../supabase/functions/_shared/editorial-calendar-payload.mjs");
    const {checkEditorialEvidence}=await import("../supabase/functions/_shared/editorial-candidate-policy.mjs");
    const examples=json("extension-enriched-works");
    const evidence=json("../HOME-DAILY-03-CLOUD-20261213-141221/candidate-evidence-final");
    const eligible=evidence.filter(x=>x.decision.status==="eligible");
    assert.equal(eligible.length,1);
    const ran=eligible[0];
    assert.equal(ran.tmdb_id,11645);
    const fixtures=examples.map(w=>{
        const p=w.detailSnapshot;
        const translations=Object.entries(w.localized).map(([iso_639_1,x])=>({
            iso_639_1,iso_3166_1:x.overviewRegion,data:{title:x.title,name:x.title,overview:x.overview}
        }));
        const evidencePayload={...p,translations:{translations},images:{backdrops:[
            {file_path:p.backdrop_path,width:1280,height:720}
        ]}};
        const decision=checkEditorialEvidence({media_type:w.media,tmdb_id:w.id,rating:p.vote_average,
            votes:p.vote_count,release_date:w.release,payload:evidencePayload},"2026-12-13");
        assert.equal(decision.status,"eligible");
        assert.equal(decision.category,w.category);
        const validation={rating:p.vote_average,votes:p.vote_count,releaseDate:w.release,checkedOn:"2026-12-13",decision};
        return {media:w.media,id:w.id,release:w.release,payload:{...p,moven_editorial_validation:validation}};
    });
    console.log("PASS: 4 test fixtures via existing decision policy, 1 archived eligible movie (11645)");
    if(process.argv.includes("--offline"))return;
    const raw=sql(`BEGIN READ ONLY;
        SELECT o.payload FROM moven_editorial.editorial_refresh_observations o
        JOIN moven_editorial.editorial_refresh_runs r USING(run_id)
        WHERE r.status='succeeded' AND o.media_type='movie' AND o.tmdb_id=11645
        AND o.rating=8.037 AND o.votes=2002 AND o.release_date=DATE '1985-06-01'
        ORDER BY r.finished_at DESC LIMIT 1;
        COMMIT;`,"postgres");
    if(raw){
        const p=JSON.parse(raw);
        if(p.backdrop_path===ran.decision.image.path && p.original_title===ran.decision.originalTitle &&
          p.vote_average===ran.rating && p.vote_count===ran.votes && p.release_date===ran.releaseDate && p.poster_path){
            fixtures.push({media:"movie",id:ran.tmdb_id,release:ran.releaseDate,payload:{...p,moven_editorial_validation:ran}});
        }
    }
    console.log("Reference movie 11645:",fixtures.length===5?"matching local observation + archived evidence":"SKIP: matching full observation unavailable");
    sql("CREATE DATABASE "+db+" TEMPLATE template0;","postgres");
    try{
        sql("GRANT CREATE ON DATABASE "+db+" TO postgres; SET ROLE postgres; CREATE SCHEMA moven_refresh_api; "+
           "REVOKE ALL ON SCHEMA moven_refresh_api FROM PUBLIC; GRANT USAGE ON SCHEMA moven_refresh_api TO moven_editorial_worker;");
        for(const file of ["20261211144423_moven_editorial_storage.sql","20261211151055_moven_editorial_refresh_storage.sql",
            "20261211202118_moven_editorial_refresh_unavailable.sql","20261213231000_moven_editorial_reserve_import.sql"])
            sql("SET ROLE postgres;\n"+read(file));
        const first="00000000-0000-0000-0000-000000000001";
        const second="00000000-0000-0000-0000-000000000002";
        const failed="00000000-0000-0000-0000-000000000003";
        sql(`INSERT INTO moven_editorial.editorial_refresh_runs(run_id,scheduled_for,started_at,finished_at,status)
            VALUES ('${first}',now()-interval '3 days',now()-interval '3 days',now()-interval '2 days','succeeded'),
            ('${second}',now()-interval '2 days',now()-interval '2 days',now()-interval '1 day','succeeded'),
            ('${failed}',now()-interval '1 day',now()-interval '1 day',now(),'failed');`);
        function add(run,w){
            const p=w.payload;
            sql(`INSERT INTO moven_editorial.editorial_refresh_observations
              (run_id,media_type,tmdb_id,rating,votes,release_date,payload)
              SELECT '${run}',j->>'media',(j->>'id')::bigint,(j#>>'{payload,vote_average}')::numeric,
              (j#>>'{payload,vote_count}')::bigint,(j->>'release')::date,j->'payload' FROM (SELECT ${literal(w)} AS j) AS src;`);
        }
        for(const w of fixtures)add(first,w);
        function copy(i){
            const x=structuredClone(fixtures[0]);
            x.id=x.payload.id=90000000+i;
            return x;
        }
        add(failed,copy(1));
        const reviewed=copy(2);
        add(first,reviewed);
        reviewed.payload.moven_editorial_validation.decision.status="review";
        add(second,reviewed);
        add(first,copy(3));
        sql(`INSERT INTO moven_editorial.editorial_refresh_unavailable(run_id,media_type,tmdb_id,http_status)
          VALUES ('${second}','movie',90000003,404);`);
        const bad=copy(4);
        bad.payload.moven_editorial_validation.decision.image.width=1279;
        add(first,bad);
        const missing=copy(5);
        delete missing.payload.moven_editorial_validation.decision.localized.uk;
        add(first,missing);
        const changed=copy(6);
        changed.payload.moven_editorial_validation.votes++;
        add(first,changed);
        const unverified=copy(7);
        delete unverified.payload.moven_editorial_validation;
        add(first,unverified);
        const apply=()=>JSON.parse(sql("SET ROLE moven_editorial_worker; SELECT moven_refresh_api.import_editorial_reserve();"));
        assert.equal(sql("SELECT bool_or(has_function_privilege(rolname,'moven_refresh_api.import_editorial_reserve()','EXECUTE')) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role');"),"f");
        const result=apply();
        console.log("Isolated result:",result);
        assert.deepEqual(result,{inserted:fixtures.length,considered:fixtures.length+3,deferred:3});
        const list=()=>sql("SELECT jsonb_agg(payload ORDER BY media_type,tmdb_id) FROM moven_editorial.editorial_reserve;");
        const before=list();
        const works=JSON.parse(before);
        assert.deepEqual(works.map(x=>x.media+":"+x.id).sort(),fixtures.map(x=>x.media+":"+x.id).sort());
        for(const work of works){
            const payload=buildCalendarPayload(work);
            assert.equal(payload.translations.translations.length,8);
            assert.ok(work.countries.length>0);
            assert.equal(work.detailSnapshot.moven_editorial_validation,undefined);
        }
        console.log("PASS: worker permissions, successful observations only, later review/404 respected, 8 languages, HD, rating consistency");
        assert.equal(apply().inserted,0);
        assert.equal(list(),before);
        assert.equal(sql("SELECT (SELECT count(*) FROM moven_editorial.editorial_calendar)+(SELECT count(*) FROM moven_editorial.editorial_history);"),"0");
        console.log("PASS: no duplicates, existing catalog rows preserved, calendar/history untouched");
    }finally{
        sql("DROP DATABASE "+db+" WITH (FORCE);","postgres");
        console.log("Temporary database removed");
    }
}
main().catch(e=>{console.error(String(e.message).slice(0,500),String(e.stack).split("\n").filter(x=>x.startsWith("    at ")).slice(0,3));process.exitCode=1;});

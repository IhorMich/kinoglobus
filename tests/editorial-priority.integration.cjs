"use strict";
// Explicit local integration only. Never apply migrations to the source database.
const {execFileSync}=require("node:child_process");
const {randomBytes}=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
process.chdir(path.join(__dirname,".."));
const db="moven_priority_"+randomBytes(8).toString("hex");
const container="supabase_db_moven";
const report=process.env.MOVEN_EXTENSION_REPORT;
const json=name=>JSON.parse(fs.readFileSync(path.join(report,name+".json"),"utf8"));
const read=file=>fs.readFileSync("supabase/migrations/"+file,"utf8");
const literal=text=>"convert_from(decode('"+Buffer.from(text).toString("base64")+"','base64'),'UTF8')";
function docker(args,input){
    return execFileSync("docker",["exec","-i",container,...args],{input,encoding:"utf8",
        timeout:90000,maxBuffer:128*1024*1024,stdio:["pipe","pipe","pipe"]});
}
function psql(database,text){
    try{
        return docker(["psql","-X","-qAt","-U","supabase_admin","-v","ON_ERROR_STOP=1","-d",database],
            text+"\n").trim();
    }catch(e){throw Error(String(e.stderr||e.message).slice(0,480));}
}
const sql=text=>psql(db,text);
const worker=text=>sql("SET ROLE moven_editorial_worker; "+text);
async function main(){
    const {runCalendarCycle}=await import("../supabase/functions/_shared/editorial-calendar-source.mjs");
    const {createTmdbClient}=await import("../supabase/functions/_shared/editorial-tmdb-client.mjs");
    const cached=json("extension-enriched-works");

    const reference=json("database-snapshot");
    const offline=process.argv.includes("--offline");
    const calls=[];
    const newcomers=cached.filter(x=>x.id===4977||x.id===1396);
    function seedReleases(day){
        for(const row of newcomers){
            row.id=row.detailSnapshot.id=90001000+(row.media==="movie"?1:2);
            row.release=new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
            row.detailSnapshot[row.media==="movie"?"release_date":"first_air_date"]=row.release;
            row.calendarDate=null;
        }
    }
    const testClient=createTmdbClient({token:"offline",fetchImpl:async url=>{
        const item=json("extension-enriched-works").find(
            w=>new URL(url).pathname==="/3/"+w.media+"/"+w.id);
        if(!item) throw Error("No saved response");
        return Response.json(item.detailSnapshot);
    }});
    let batch;

    async function query(text,args){
        const op=text.match(/moven_refresh_api\.(\w+)/)[1];
        calls.push(op);
        if(offline){
            if(op==="calendar_inputs")return {rows:[{value:{...reference,revision:"b".repeat(32),
                candidates:[...reference.candidates,...newcomers].map(({id,media,release,rating,votes,category,genres,countries})=>
                    ({id,media,release,rating,votes,category,genres,countries}))}}]};
            if(op==="calendar_details")return {rows:[{value:JSON.parse(args[0]).map(k=>
                [...reference.candidates,...newcomers].find(w=>w.media===k.media&&w.id===k.id))}]};
            batch=JSON.parse(args[1]);
            return {rows:[{outcome:{inserted:6,archived:2,replaced:2}}]};
        }
        const prep="PREPARE q"+(args.length?"("+args.map(()=>"text").join(",")+")":"")+" AS "+text+";";
        const run="EXECUTE q"+(args.length?"("+args.map(literal).join(",")+")":"")+";";
        const value=JSON.parse(worker(prep+run));
        if(op==="calendar_inputs"){
            assert.equal(value.candidates.length,reference.candidates.length+2);
            assert.ok(value.candidates.every(x=>Array.isArray(x.genres)&&Array.isArray(x.countries)),
                "Database payload lacks genres/countries");
        }
        return {rows:[op==="commit_calendar"?{outcome:value}:{value}]};
    }
    if(offline){
        seedReleases(reference.today);
        const first=await runCalendarCycle({query,client:testClient,prioritizeReleases:true});
        assert.deepEqual([first.inserted,first.archived,first.replaced],[4,2,2]);
        assert.deepEqual(batch.filter(r=>r.previousId).map(r=>[r.previousId,r.id,r.date]),
            [[862,90001001,"2026-12-21"],[246,90001002,"2026-12-21"]]);
        assert.ok(batch.every(x=>x.id!==862&&x.id!==246));
        assert.deepEqual(calls,["calendar_inputs","calendar_details","commit_calendar"]);
        console.log("PASS: offline priority cycle, 2 replacements and 4 additions");
        return;
    }
    const tables=["editorial_works","editorial_calendar","editorial_history"].flatMap(t=>["-t","moven_editorial."+t]);
    const dump=docker(["pg_dump","-U","supabase_admin","-d","postgres","--data-only","--no-owner","--no-privileges",...tables],"");
    psql("postgres","CREATE DATABASE "+db+" TEMPLATE template0;");
    try{
        sql("GRANT CREATE ON DATABASE "+db+" TO postgres; SET ROLE postgres; CREATE SCHEMA moven_refresh_api; "+
           "REVOKE ALL ON SCHEMA moven_refresh_api FROM PUBLIC; GRANT USAGE ON SCHEMA moven_refresh_api TO moven_editorial_worker;\n"+
           read("20261211144423_moven_editorial_storage.sql"));
        sql(dump);
        // Restore the archived calendar identities in the disposable DB.
        assert.match(db,/^moven_(source|daily|priority)_[0-9a-f]{16}$/);
        assert.equal(reference.calendar.length,730);
        const snapshotCalendar=literal(JSON.stringify(reference.calendar));
        const snapshotHistory=literal(JSON.stringify(reference.history));
        sql(`BEGIN;
            TRUNCATE moven_editorial.editorial_calendar,
                     moven_editorial.editorial_history;
            INSERT INTO moven_editorial.editorial_calendar
                (date,media_type,tmdb_id,category,payload)
            SELECT (j->>'date')::date,j->>'media',
                   (j->>'id')::bigint,j->>'category',w.payload
            FROM jsonb_array_elements(${snapshotCalendar}::jsonb) j
            JOIN moven_editorial.editorial_works w
              ON w.media_type=j->>'media'
             AND w.tmdb_id=(j->>'id')::bigint;
            INSERT INTO moven_editorial.editorial_history
                (date,media_type,tmdb_id,payload)
            SELECT (j->>'date')::date,j->>'media',
                   (j->>'id')::bigint,
                   COALESCE(w.payload,'{}'::jsonb)
            FROM jsonb_array_elements(${snapshotHistory}::jsonb) j
            LEFT JOIN moven_editorial.editorial_works w
              ON w.media_type=j->>'media'
             AND w.tmdb_id=(j->>'id')::bigint;
            COMMIT;`);
        assert.equal(Number(sql("SELECT count(*) FROM moven_editorial.editorial_calendar;")),reference.calendar.length);
        assert.equal(Number(sql("SELECT count(*) FROM moven_editorial.editorial_history;")),reference.history.length);
        console.log("PASS: archived calendar and history identities restored");
        const today=sql("SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date;");
        const offset=(Date.parse(today)-Date.parse(reference.today))/86400000;
        assert.ok(Number.isInteger(offset));
        // Align the historical reference only in this throwaway database.
        if(offset){
            for(const table of ["editorial_calendar","editorial_history"]){
                const name="moven_editorial."+table;
                sql("BEGIN; CREATE TEMP TABLE tmp AS SELECT * FROM "+name+"; TRUNCATE "+name+
                    "; UPDATE tmp SET date=date+("+offset+"); INSERT INTO "+name+" SELECT * FROM tmp; COMMIT;");
            }
            console.log("Disposable date offset:",offset);
        }
        for(const file of ["20261213191932_moven_editorial_calendar_protection.sql",
            "20261213223000_moven_editorial_calendar_extension.sql","20261213224500_moven_editorial_calendar_source.sql","20261213234000_moven_editorial_priority.sql"]){
            sql("SET ROLE postgres;\n"+read(file));
        }
        assert.equal(sql("SELECT has_function_privilege('moven_editorial_worker','moven_refresh_api.apply_calendar_extension(date,jsonb)','EXECUTE');"),"f");
        assert.equal(sql("SELECT bool_or(has_function_privilege(rolname, p.oid,'EXECUTE')) FROM pg_roles CROSS JOIN pg_proc p WHERE rolname IN ('anon','authenticated','service_role') AND p.pronamespace='moven_refresh_api'::regnamespace;"),"f");
        console.log("PASS: restricted worker API");

        seedReleases(today);
        for(const row of newcomers){
            sql(`INSERT INTO moven_editorial.editorial_works
                (media_type,tmdb_id,category,rating,votes,release_date,payload,image_evidence,source_sha256)
                SELECT j->>'media',(j->>'id')::bigint,j->>'category',(j->>'rating')::numeric,
                (j->>'votes')::bigint,(j->>'release')::date,j,'{}',repeat('0',64)
                FROM (SELECT ${literal(JSON.stringify(row))}::jsonb AS j) src;`);
        }
        const checkState=()=>sql("SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY date,media_type)::text) FROM moven_editorial.editorial_calendar c; SELECT count(*) FROM moven_editorial.calendar_replacements;");
        const protectedHash=()=>sql("SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY date,media_type)::text) FROM moven_editorial.editorial_calendar c WHERE date BETWEEN DATE '"+today+"' AND DATE '"+today+"'+7;");
        const before=checkState(),protectedBefore=protectedHash();
        const cycle=cb=>runCalendarCycle({client:testClient,query:cb,prioritizeReleases:true});
        async function rejectChange(mutate,error){
            await assert.rejects(cycle(async(text,args)=>{
                if(text.includes("commit_calendar")){
                    const rows=JSON.parse(args[1]);
                    mutate(rows.filter(row=>row.previousId));
                    args[1]=JSON.stringify(rows);
                }
                return query(text,args);
            }),error);
            assert.equal(checkState(),before);
        }
        await rejectChange(rows=>{rows[0].date=today;},/EDITORIAL_DATE_PROTECTED/);
        await rejectChange(rows=>{rows[0].category="E";},/EDITORIAL_REPLACEMENT_CONFLICT/);
        await rejectChange(rows=>{rows[1].payload.translations.translations.pop();},/EDITORIAL_INVALID_TRANSLATIONS/);
        console.log("PASS: day protection, wrong category and late failure roll back calendar and audit");
        const first=await cycle(query);
        assert.deepEqual([first.inserted,first.archived,first.replaced],[4,2,2]);
        assert.equal(protectedHash(),protectedBefore);
        assert.equal(sql("SELECT count(*) FROM moven_editorial.calendar_replacements WHERE position_date=DATE '"+today+"'+8 AND (previous_id,replacement_id) IN ((862,90001001),(246,90001002));"),"2");
        assert.equal(sql("SELECT count(*) FROM moven_editorial.editorial_reserve WHERE (media_type,tmdb_id) IN (('movie',862),('tv',246));"),"2");
        const after=checkState();
        assert.equal(sql("SELECT count(*) FROM moven_editorial.editorial_calendar WHERE date>DATE '"+today+"';"),"730");
        console.log("PASS: two day +8 replacements, displaced works in reserve, 4 additions, 730 slots");
        const second=await cycle(query);
        assert.deepEqual([second.inserted,second.replaced,second.archived,second.fetched],[0,0,0,0]);
        assert.equal(checkState(),after);
        console.log("PASS: repeat cycle does not change the calendar or log");
    }finally{
        psql("postgres","DROP DATABASE "+db+" WITH (FORCE);");
        console.log("Disposable database removed");
    }
}
main().catch(e=>{console.error(String(e.message).slice(0,600),String(e.stack).split("\n").filter(x=>x.startsWith("    at ")).slice(0,3));process.exitCode=1;});

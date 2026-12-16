"use strict";
// Explicit local integration only. Never apply migrations to the source database.
const {execFileSync}=require("node:child_process");
const {randomBytes}=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
process.chdir(path.join(__dirname,".."));
const db="moven_source_"+randomBytes(8).toString("hex");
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
    const expected=json("production-payload-preview");
    const reference=json("database-snapshot");
    const client=createTmdbClient({token:"offline",fetchImpl:async url=>{
        const w=cached.find(x=>new URL(url).pathname==="/3/"+x.media+"/"+x.id);
        if(!w)throw Error("OFFLINE_REFERENCE_UNAVAILABLE");
        return Response.json(w.detailSnapshot);
    }});
    const offline=process.argv.includes("--offline");
    const calls=[];
    async function query(text,args){
        const op=text.match(/moven_refresh_api\.(\w+)/)[1];
        calls.push(op);
        if(offline){
            if(op==="calendar_inputs")return {rows:[{value:{...reference,revision:"b".repeat(32),
                candidates:reference.candidates.map(({id,media,release,rating,votes,category,genres,countries})=>
                    ({id,media,release,rating,votes,category,genres,countries}))}}]};
            if(op==="calendar_details")return {rows:[{value:JSON.parse(args[0]).map(k=>
                reference.candidates.find(w=>w.media===k.media&&w.id===k.id))}]};
            assert.deepEqual(JSON.parse(args[1]).map(x=>x.payload),expected);
            return {rows:[{outcome:{inserted:4,archived:2}}]};
        }
        const prep="PREPARE q"+(args.length?"("+args.map(()=>"text").join(",")+")":"")+" AS "+text+";";
        const run="EXECUTE q"+(args.length?"("+args.map(literal).join(",")+")":"")+";";
        const value=JSON.parse(worker(prep+run));
        if(op==="calendar_inputs"){
            assert.equal(value.candidates.length,reference.candidates.length);
            assert.ok(value.candidates.every(x=>Array.isArray(x.genres)&&Array.isArray(x.countries)),
                "Database payload lacks genres/countries");
        }
        return {rows:[op==="commit_calendar"?{outcome:value}:{value}]};
    }
    if(offline){
        await runCalendarCycle({query,client});
        assert.deepEqual(calls,["calendar_inputs","calendar_details","commit_calendar"]);
        console.log("PASS: offline reference cycle, 4 exact payloads");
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
            "20261213223000_moven_editorial_calendar_extension.sql","20261213224500_moven_editorial_calendar_source.sql"]){
            sql("SET ROLE postgres;\n"+read(file));
        }
        assert.equal(sql("SELECT has_function_privilege('moven_editorial_worker','moven_refresh_api.apply_calendar_extension(date,jsonb)','EXECUTE');"),"f");
        assert.equal(sql("SELECT bool_or(has_function_privilege(rolname, p.oid,'EXECUTE')) FROM pg_roles CROSS JOIN pg_proc p WHERE rolname IN ('anon','authenticated','service_role') AND p.pronamespace='moven_refresh_api'::regnamespace;"),"f");
        console.log("PASS: restricted worker API");
        const old=worker("SELECT moven_refresh_api.calendar_inputs()->>'revision';");
        assert.match(old,/^[0-9a-f]{32}$/);
        sql("UPDATE moven_editorial.editorial_works SET rating=rating WHERE ctid=(SELECT ctid FROM moven_editorial.editorial_works LIMIT 1);");
        assert.throws(()=>worker("SELECT moven_refresh_api.calendar_details('[]','"+old+"');"),/EDITORIAL_STALE_INPUT/);
        assert.throws(()=>worker("SELECT moven_refresh_api.commit_calendar(DATE '"+today+"','[]','"+old+"');"),/EDITORIAL_STALE_INPUT/);
        console.log("PASS: concurrent catalog change invalidates both reads and commits");
        const first=await runCalendarCycle({client,query,scanStart:new Date(Date.parse(today)-7*86400000).toISOString().slice(0,10),
            scanEnd:new Date(Date.parse(today)-86400000).toISOString().slice(0,10)});
        assert.equal(first.inserted,4);
        assert.equal(first.archived,2);
        assert.deepEqual(calls,["calendar_inputs","calendar_details","commit_calendar"]);
        const stored=JSON.parse(sql("SELECT jsonb_agg(payload ORDER BY media_type,date) FROM moven_editorial.editorial_calendar WHERE date>DATE '"+today+"'+363;"));
        assert.deepEqual(stored,expected);
        console.log("PASS: actual local table copy, 4 exact payloads, 2 archived");
        calls.length=0;
        const second=await runCalendarCycle({client,query});
        assert.deepEqual([second.planned,second.inserted,second.archived,second.fetched],[0,0,0,0]);
        assert.deepEqual(calls,["calendar_inputs","commit_calendar"]);
        assert.equal(sql("SELECT count(*) FROM moven_editorial.editorial_calendar WHERE date>DATE '"+today+"';"),"730");
        console.log("PASS: 730 future positions, second cycle no details or additions");
    }finally{
        psql("postgres","DROP DATABASE "+db+" WITH (FORCE);");
        console.log("Disposable database removed");
    }
}
main().catch(e=>{console.error(String(e.message).slice(0,600),String(e.stack).split("\n").filter(x=>x.startsWith("    at ")).slice(0,3));process.exitCode=1;});

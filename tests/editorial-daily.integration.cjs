"use strict";
// Explicit local integration only. Never apply migrations to the source database.
const {execFileSync}=require("node:child_process");
const {randomBytes}=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
process.chdir(path.join(__dirname,".."));
const db="moven_daily_"+randomBytes(8).toString("hex");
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
// psql -At returns t/f for boolean columns and JSON text for jsonb.
function decodeWorkerResult(op, raw) {
    const text=raw.trim();
    if(!text) throw new Error("EMPTY_WORKER_RESULT:"+op);
    if(op==="claim_daily" || op==="fail_daily"){
        if(text==="t" || text==="true")return true;
        if(text==="f" || text==="false")return false;
        throw new Error("INVALID_WORKER_BOOLEAN:"+op);
    }
    try {return JSON.parse(text);}
    catch {throw new Error("INVALID_WORKER_JSON:"+op);}
}
async function main(){
    for(const op of ["claim_daily","fail_daily"]){
        assert.equal(decodeWorkerResult(op,"t"),true);
        assert.equal(decodeWorkerResult(op,"f"),false);
        assert.throws(()=>decodeWorkerResult(op,""),/EMPTY_WORKER_RESULT/);
        assert.throws(()=>decodeWorkerResult(op,"t\nf"),/INVALID_WORKER_BOOLEAN/);
    }
    assert.deepEqual(decodeWorkerResult("commit_daily",'{"inserted":4}'),{inserted:4});
    assert.throws(()=>decodeWorkerResult("commit_daily","t"),/INVALID_WORKER_JSON/);
    console.log("PASS: strict psql boolean and JSON decoding");

    const {runDailyDispatch}=await import("../supabase/functions/_shared/editorial-daily.mjs");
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
            if(op==="claim_daily")return {rows:[{outcome:decodeWorkerResult(op,"t")}]};
            if(op==="import_editorial_reserve")return {rows:[{outcome:{considered:0,inserted:0,deferred:0}}]};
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
        const value=decodeWorkerResult(op,worker(prep+run));
        if(op==="calendar_inputs"){
            assert.equal(value.candidates.length,reference.candidates.length);
            assert.ok(value.candidates.every(x=>Array.isArray(x.genres)&&Array.isArray(x.countries)),
                "Database payload lacks genres/countries");
        }
        return {rows:[["calendar_inputs","calendar_details"].includes(op)?{value}:{outcome:value}]};
    }

    if(offline){
        const result=await runDailyDispatch({dispatchId:"11111111-1111-4111-8111-111111111111",query,client});
        assert.equal(result.status,"succeeded");
        assert.deepEqual(calls,["claim_daily","import_editorial_reserve","calendar_inputs","calendar_details","commit_daily"]);
        console.log("PASS: offline daily flow, 4 exact payloads");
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

        // Only local stubs in the disposable DB. Never use live HTTP, Vault, or cron.
        sql(`SET ROLE postgres;
          CREATE SCHEMA stub_vault;
          CREATE SCHEMA stub_net;
          CREATE SCHEMA stub_cron;
          CREATE TABLE stub_vault.decrypted_secrets(name text,decrypted_secret text);
          INSERT INTO stub_vault.decrypted_secrets VALUES
             ('moven_editorial_refresh_url','https://example.invalid/functions/v1/editorial-refresh'),
             ('moven_editorial_refresh_token',repeat('x',40));
          CREATE TABLE stub_net.calls(id bigserial PRIMARY KEY, endpoint text, msg jsonb);
          CREATE FUNCTION stub_net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer)
          RETURNS bigint LANGUAGE plpgsql AS $$
          DECLARE request bigint;
          BEGIN
            IF url IS DISTINCT FROM 'https://example.invalid/functions/v1/editorial-daily'
               OR headers->>'Authorization' IS DISTINCT FROM 'Bearer '||repeat('x',40)
               OR timeout_milliseconds<>30000 THEN RAISE EXCEPTION 'BAD_REQUEST'; END IF;
            INSERT INTO stub_net.calls(endpoint,msg) VALUES(url,body) RETURNING id INTO request;
            RETURN request;
          END; $$;
          CREATE TABLE stub_cron.job(jobname text PRIMARY KEY,username text,spec text,cmd text);
          CREATE FUNCTION stub_cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $$
            INSERT INTO stub_cron.job VALUES($1,current_user,$2,$3) ON CONFLICT DO NOTHING;
            SELECT 1::bigint; $$;
          CREATE FUNCTION stub_cron.unschedule(text) RETURNS boolean LANGUAGE sql AS $$
            DELETE FROM stub_cron.job WHERE jobname=$1; SELECT true; $$;`);
        for(const file of [
            '20261211151055_moven_editorial_refresh_storage.sql',
            '20261211202118_moven_editorial_refresh_unavailable.sql',
            '20261213191932_moven_editorial_calendar_protection.sql',
            '20261213223000_moven_editorial_calendar_extension.sql',
            '20261213224500_moven_editorial_calendar_source.sql',
            '20261213231000_moven_editorial_reserve_import.sql',
            '20261213234000_moven_editorial_priority.sql',
            '20261213235500_moven_editorial_daily.sql'
        ]){
            let text=read(file);
            if(file.endsWith('_daily.sql')){
                text=text.replace(/\b(vault|net|cron)\./g,"stub_$1.");
                assert.ok(text.includes("stub_net.http_post")&&text.includes("stub_cron.schedule")&&text.includes("stub_vault.decrypted_secrets"));
            }
            sql("SET ROLE postgres;\n"+text);
        }
        const admin=text=>sql('SET ROLE postgres; '+text);
        const tick=()=>admin('SELECT moven_editorial.daily_tick();');
        const expire=()=>admin("UPDATE moven_editorial.daily_runs SET retry_after=now()-interval '1 minute';");
        assert.equal(tick(),"");
        assert.equal(admin("SELECT count(*) FROM stub_cron.job;"),"0");
        assert.equal(admin("SELECT has_function_privilege('moven_editorial_worker','moven_editorial.set_daily_enabled(boolean)','EXECUTE');"),"f");
        admin("SELECT moven_editorial.set_daily_enabled(true); SELECT moven_editorial.set_daily_enabled(true);");
        assert.equal(admin("SELECT count(*) FROM stub_cron.job WHERE spec='*/5 * * * *' AND cmd='SELECT moven_editorial.daily_tick();';"),"1");
        admin("UPDATE moven_editorial.daily_config SET start_utc='24:00';");
        assert.equal(tick(),"");
        admin("UPDATE moven_editorial.daily_config SET start_utc='00:00';");
        console.log("PASS: default off, admin only, schedule and time gate (stub cron)");
        const a=tick();
        assert.match(a,/^[0-9a-f-]{36}$/);
        assert.equal(admin("SELECT msg->>'dispatchId' FROM stub_net.calls WHERE id=1;"),a);
        assert.equal(tick(),"");
        assert.equal(worker("SELECT moven_refresh_api.claim_daily('"+a+"');"),"t");
        assert.equal(worker("SELECT moven_refresh_api.claim_daily('"+a+"');"),"f");
        expire();
        const b=tick();
        assert.notEqual(a,b);
        assert.throws(()=>worker("SELECT moven_refresh_api.commit_daily(DATE '"+today+"','[]','stale','"+a+"');"),/DAILY_LEASE_LOST/);
        assert.equal(worker("SELECT moven_refresh_api.claim_daily('"+b+"');"),"t");
        assert.equal(worker("SELECT moven_refresh_api.fail_daily('"+b+"');"),"t");
        assert.equal(tick(),"");
        expire();
        admin("UPDATE moven_editorial.daily_config SET max_attempts=2;");
        assert.equal(tick(),"");
        admin("UPDATE moven_editorial.daily_config SET max_attempts=6;");
        console.log("PASS: single claim, stale dispatch fenced, failure backoff and retry cap");
        const c=tick();
        const run=await runDailyDispatch({query,client,dispatchId:c});
        assert.equal(run.status,"succeeded");
        assert.deepEqual([run.calendar.inserted,run.calendar.archived],[4,2]);
        assert.equal(admin("SELECT status FROM moven_editorial.daily_runs;"),"succeeded");
        assert.equal(worker("SELECT moven_refresh_api.fail_daily('"+c+"');"),"f");
        assert.equal((await runDailyDispatch({query,client,dispatchId:c})).status,"skipped");
        expire();
        assert.equal(tick(),"");
        assert.equal(admin("SELECT count(*) FROM stub_net.calls;"),"3");
        assert.equal(sql("SELECT count(*) FROM moven_editorial.editorial_calendar WHERE date>DATE '"+today+"';"),"730");
        assert.deepEqual(JSON.parse(sql("SELECT jsonb_agg(payload ORDER BY media_type,date) FROM moven_editorial.editorial_calendar WHERE date>DATE '"+today+"'+363;")),expected);
        console.log("PASS: daily commit, 730 slots, 4 exact payloads, duplicate and late failure ignored");
        admin("SELECT moven_editorial.set_daily_enabled(false);");
        assert.equal(admin("SELECT count(*) FROM stub_cron.job;"),"0");
        console.log("PASS: schedule deactivation");
    }finally{
        psql("postgres","DROP DATABASE "+db+" WITH (FORCE);");
        console.log("Disposable database removed");
    }
}
main().catch(e=>{console.error(String(e.message).slice(0,600),String(e.stack).split("\n").filter(x=>x.startsWith("    at ")).slice(0,3));process.exitCode=1;});

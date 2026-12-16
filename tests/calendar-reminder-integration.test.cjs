const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function setup({enabled=true, failSync=false}={}) {
  const storage = new Map(), payloads = [];
  let permissionCalls = 0;
  const date = `${new Date().getFullYear()+1}-06-15`;
  const base = 1000000000000;
  const show = {id:base+91,title:"MOVEN Calendar Test"};
  const ep = n=>({
    season_number:2,episode_number:n,
    name:`Episode ${n}`,air_date:date
  });

  const ctx = vm.createContext({
    console,Date,JSON,
    Event:class {},
    uiText:value=>value,
    localStorage:{
      getItem:key=>storage.get(key) || null,
      setItem:(key,value)=>storage.set(key,value)
    },
    document:{
      addEventListener(){},
      dispatchEvent(){},
      querySelectorAll(){return [];}
    },
    addEventListener(){},
    KGSeries:{
      isSeriesId:id=>id>=base,
      rawId:id=>id-base
    },
    Capacitor:{
      getPlatform:()=>"android",
      isPluginAvailable:name=>name==="ReleaseAlerts",
      Plugins:{
        CalendarExport:{
          share(){throw Error("Unexpected external export");}
        },
        ReleaseAlerts:{
          async enable(){
            permissionCalls++;
            return {enabled};
          },
          async synchronize({events}){
            if (failSync) throw Error("Native sync failure");
            payloads.push(JSON.parse(JSON.stringify(events)));
            return {enabled};
          }
        }
      }
    }
  });

  ctx.window=ctx;

  for (const name of ["reminder-time.js","reminder-options.js","release-alerts.js","release-follow.js"]) {
    vm.runInContext(
      fs.readFileSync(path.join(process.cwd(),name),"utf8"),
      ctx,{filename:name}
    );
  }

  const follow=ctx.KGReleaseFollow;
  const read=()=>JSON.parse(storage.get("kg.releaseFollows.v1") || "{}");

  return {
    ctx,follow,show,ep,date,read,payloads,
    calls:()=>permissionCalls,
    seed:items=>storage.set("kg.releaseFollows.v1",JSON.stringify(items))
  };
}

test("single episode uses native internal reminder, not export",async()=>{
  const s=setup();
  const result=await s.follow.applyCalendarReminders(s.show,[s.ep(1)],15);
  assert.equal(result.count,1);
  assert.equal(result.notificationsDisabled,false);
  assert.equal(s.read()["episode:91:2:1"].settings.lead,15);
  assert.equal(s.follow.calendarItems().length,1);
  assert.equal(s.payloads.at(-1).length,1);
  assert.equal(s.payloads.at(-1)[0].lead,15);
  assert.equal(s.calls(),1);
});

test("remaining episodes use one shared subscription store",async()=>{
  const s=setup();
  await s.follow.applyCalendarReminders(s.show,[s.ep(1),s.ep(2),s.ep(2)],0);
  assert.equal(Object.keys(s.read()).length,2);
  assert.equal(s.payloads.at(-1).length,2);
  assert.equal(s.calls(),1);
});

test("repeat edits the same reminder and preserves existing movie",async()=>{
  const s=setup();
  const movie={
    key:"movie:7",kind:"movie",id:7,title:"Existing movie",
    date:s.date,settings:{releases:true,includeCalendar:true,lead:120}
  };
  s.seed({"movie:7":movie});
  await s.follow.applyCalendarReminders(s.show,[s.ep(1)],15);
  const old=s.read()["episode:91:2:1"];
  await s.follow.applyCalendarReminders(s.show,[s.ep(1)],0);
  assert.equal(Object.keys(s.read()).length,2);
  assert.deepEqual(s.read()["movie:7"],movie);
  assert.equal(s.read()["episode:91:2:1"].followedAt,old.followedAt);
  assert.equal(s.follow.calendarReminderLead(s.show,s.ep(1)),0);
  const events=s.payloads.at(-1).filter(e=>e.id.startsWith("episode:"));
  assert.equal(events.length,1);
  assert.equal(events[0].lead,0);
});

test("denied permission preserves internal calendar entry",async()=>{
  const s=setup({enabled:false});
  const result=await s.follow.applyCalendarReminders(s.show,[s.ep(1)],15);
  assert.equal(result.notificationsDisabled,true);
  assert.equal(s.follow.calendarItems().length,1);
});

test("native synchronization failure is reported",async()=>{
  const s=setup({failSync:true});
  const result=await s.follow.applyCalendarReminders(s.show,[s.ep(1)],15);
  assert.equal(result.notificationsDisabled,true);
  assert.equal(s.follow.calendarItems().length,1);
});

test("invalid or elapsed reminder is not saved",async()=>{
  const s=setup();
  await assert.rejects(s.follow.applyCalendarReminders(s.show,[s.ep(1)],999));
  await assert.rejects(s.follow.applyCalendarReminders(
    s.show,[{...s.ep(1),air_date:"2000-01-01"}],15
  ));
  assert.equal(Object.keys(s.read()).length,0);
});

test("removing an episode removes its scheduled alarm",async()=>{
  const s=setup();
  await s.follow.applyCalendarReminders(s.show,[s.ep(1)],15);
  s.follow.remove(s.read()["episode:91:2:1"]);
  await s.ctx.KGReleaseAlerts.synchronize(
    Object.values(s.read()),true
  );
  assert.equal(Object.keys(s.read()).length,0);
  assert.equal(s.payloads.at(-1).length,0);
});


test("individual episode reminder overrides overlapping series alarm",async()=>{
  const s=setup();
  const series={
    key:"series:91",kind:"series",id:91,title:s.show.title,
    dates:[
      {season:2,number:1,date:s.date},
      {season:2,number:2,date:s.date}
    ],
    settings:{releases:true,includeCalendar:true,lead:120},
    followedAt:1
  };

  s.seed({"series:91":series});

  await s.follow.applyCalendarReminders(s.show,[s.ep(1)],15);

  const alarms=s.payloads.at(-1);

  assert.equal(alarms.length,2);
  assert.equal(
    alarms.filter(e=>e.id.startsWith("episode:91:2:1:")).length,1
  );
  assert.equal(
    alarms.find(e=>e.id.startsWith("episode:91:2:1:")).lead,15
  );
  assert.equal(
    alarms.find(e=>e.id.startsWith("episode:91:2:2:")).lead,120
  );
  assert.deepEqual(s.read()["series:91"],series);

  s.follow.remove(s.read()["episode:91:2:1"]);

  await s.ctx.KGReleaseAlerts.synchronize(
    Object.values(s.read()),true
  );

  assert.equal(s.payloads.at(-1).length,2);
  assert.equal(
    s.payloads.at(-1).find(
      e=>e.id.startsWith("episode:91:2:1:")
    ).lead,120
  );
});

test("remaining season skips elapsed alarms and saves future episodes",async()=>{
  const s=setup();

  const result=await s.follow.applyCalendarReminders(
    s.show,
    [{...s.ep(1),air_date:"2000-01-01"},s.ep(2),s.ep(3)],
    15,true
  );

  assert.equal(result.count,2);
  assert.deepEqual(
    Object.keys(s.read()).sort(),
    ["episode:91:2:2","episode:91:2:3"]
  );
  assert.equal(s.payloads.at(-1).length,2);
});

test("season without future alarms leaves subscriptions unchanged",async()=>{
  const s=setup();

  await assert.rejects(s.follow.applyCalendarReminders(
    s.show,
    [{...s.ep(1),air_date:"2000-01-01"}],
    15,true
  ));

  assert.equal(Object.keys(s.read()).length,0);
  assert.equal(s.calls(),0);
  assert.equal(s.payloads.length,0);
});

function routingSetup() {
  const s=setup();
  const opened=[], requests=[];
  s.ctx.apiKey="test";
  s.ctx.filmLocale="ru-RU";
  s.ctx.movieCatalog={allows:film=>film.adult===false};

  vm.runInContext(fs.readFileSync(path.join(process.cwd(),"series-page.js"),"utf8"),
    s.ctx,{filename:"series-page.js"});

  s.ctx.requestTmdb=async path=>{
    requests.push(path);
    const film={id:Number(path.split("/")[1]),title:"Test",adult:false};
    return s.ctx.KGSeries.normalizeResponse(film,path);
  };

  s.ctx.KGFilmCard={
    openDialog:async film=>{opened.push(["movie",film.id]);}
  };

  s.ctx.KGEpisodePage={
    open:(show,episode,season)=>{
      opened.push(["episode",show.id,season,episode.episode_number]);
      return {};
    }
  };

  s.ctx.KGPersonalCalendar={
    open:date=>opened.push(["calendar",date])
  };

  s.seed({
    "movie:7":{
      key:"movie:7",kind:"movie",id:7,date:s.date
    },
    "series:91":{
      key:"series:91",kind:"series",id:91,
      dates:[{season:2,number:3,date:s.date,title:"Episode 3"}]
    }
  });

  return {...s,opened,requests};
}

test("notification opens the exact movie",async()=>{
  const s=routingSetup();

  assert.equal(await s.follow.openReleaseNotification(
    `movie:7:${s.date}:15`
  ),true);

  assert.deepEqual(s.opened,[["movie",7]]);
  assert.deepEqual(s.requests,["movie/7"]);
});

test("series notification opens the exact episode from a normalized TV response",async()=>{
  const s=routingSetup();

  assert.equal(await s.follow.openReleaseNotification(
    `episode:91:2:3:${s.date}:0:v2:1796826180000`
  ),true);

  assert.deepEqual(s.opened,[["episode",1000000000091,2,3]]);
  assert.deepEqual(s.requests,["tv/91"]);
});

test("series notification rejects a normalized response for a different series",async()=>{
  const s=routingSetup();
  s.ctx.requestTmdb=async()=>s.ctx.KGSeries.normalize({id:92,title:"Other series",adult:false});

  assert.equal(await s.follow.openReleaseNotification(
    `episode:91:2:3:${s.date}:0:v2:1796826180000`
  ),false);

  assert.deepEqual(s.opened,[]);
});

test("invalid or unrelated notifications cannot open cards",async()=>{
  const s=routingSetup();

  for(const id of ["invalid",`movie:999:${s.date}:15`,
      `movie:7:${s.date}:999`]) {
    assert.equal(await s.follow.openReleaseNotification(id),false);
  }

  assert.equal(s.requests.length,0);
  assert.equal(s.opened.length,0);
});

test("notification respects existing catalog protection",async()=>{
  const s=routingSetup();
  s.ctx.requestTmdb=async()=>({id:7,adult:true});

  assert.equal(await s.follow.openReleaseNotification(
    `movie:7:${s.date}:15`
  ),false);

  assert.equal(s.opened.length,0);
});

test("offline notification falls back to personal calendar",async()=>{
  const s=routingSetup();
  s.ctx.requestTmdb=async()=>{throw Error("Offline");};

  assert.equal(await s.follow.openReleaseNotification(
    `movie:7:${s.date}:15`
  ),false);

  assert.deepEqual(s.opened,[["calendar",s.date]]);
});


test("disable one inherited episode and re-enable it with 60-minute lead",async()=>{
  const s=routingSetup(), alerts=s.ctx.KGReleaseAlerts;
  const plugin=alerts.native(), calls=[], sync=plugin.synchronize;
  plugin.synchronize=async function(payload){calls.push(payload.events);return sync.call(this,payload);};
  s.seed({"series:91":{key:"series:91",kind:"series",id:91,title:"Test",settings:{releases:true,includeCalendar:true,lead:120},
    dates:[{season:2,number:3,date:s.date},{season:2,number:4,date:s.date}]}});
  const show=s.ctx.KGSeries.normalize({id:91,title:"Test"});
  const ep={season_number:2,episode_number:3,air_date:s.date,name:"Episode 3"};
  assert.equal(s.follow.calendarReminderState(show,ep).active,true);
  assert.equal(s.follow.calendarReminderState(show,ep).lead,120);
  await s.follow.disableCalendarReminder(show,ep);
  assert.equal(s.follow.calendarReminderState(show,ep).active,false);
  assert.ok(s.follow.calendarItems().some(
    item=>item.key==="episode:91:2:3"
  ));
  assert.ok(calls.at(-1).some(e=>e.id.startsWith("episode:91:2:4:")));
  assert.ok(!calls.at(-1).some(e=>e.id.startsWith("episode:91:2:3:")));
  const result=await s.follow.applyCalendarReminders(show,[ep],60);
  assert.equal(result.count,1);
  assert.equal(s.follow.calendarReminderState(show,ep).active,true);
  assert.equal(s.follow.calendarReminderState(show,ep).lead,60);
  const alarms=calls.at(-1).filter(e=>e.id.startsWith("episode:91:2:3:"));
  assert.equal(alarms.length,1);
  assert.equal(alarms[0].lead,60);
  assert.ok(calls.at(-1).some(e=>e.id.startsWith("episode:91:2:4:") && e.lead===120));
  assert.ok(alerts.leadOptions.includes(10080));
});

const modernPreference = (time="18:45",daysBefore=0) => ({
  mode:"date-relative",
  daysBefore,
  time
});

function exactEpisode(s,n=1) {
  const episode=s.ep(n);

  const [year,month,day]=s.date.split("-").map(Number);

  return {
    ...episode,
    releaseMetadata:{
      date:s.date,
      precision:"exact",
      verified:true,
      source:"controlled-test-fixture",
      at:new Date(year,month-1,day,21,30).getTime()
    }
  };
}

test("V2 01 explicit reminder clock is stored",async()=>{
  const s=setup();

  const result=await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference()
  );

  assert.equal(result.count,1);

  const saved=s.read()["episode:91:2:1"];

  assert.deepEqual(
    saved.settings.reminder,
    modernPreference()
  );

  const event=s.payloads.at(-1)[0];

  assert.equal(event.timeContract,2);
  assert.equal(new Date(event.at).getHours(),18);
  assert.equal(new Date(event.at).getMinutes(),45);
});

test("V2 02 previous calendar day stored correctly",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference("20:17",1)
  );

  const event=s.payloads.at(-1)[0];

  const expected=new Date(s.date+"T20:17:00");
  expected.setDate(expected.getDate()-1);

  assert.equal(event.at,expected.getTime());
});

test("V2 03 editing preserves identity and changes clock",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference("18:45")
  );

  const before=s.read()["episode:91:2:1"];

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference("21:17")
  );

  const after=s.read()["episode:91:2:1"];

  assert.equal(after.followedAt,before.followedAt);

  assert.equal(Object.keys(s.read()).length,1);

  assert.equal(after.settings.reminder.time,"21:17");

  assert.equal(s.payloads.at(-1).length,1);

  assert.equal(
    new Date(s.payloads.at(-1)[0].at).getMinutes(),
    17
  );
});

test("V2 04 saved preference restored for editing",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference("23:19",1)
  );

  const state=s.follow.calendarReminderState(
    s.show,s.ep(1)
  );

  assert.equal(state.active,true);

  assert.equal(state.reminder.mode,"date-relative");
  assert.equal(state.reminder.daysBefore,1);
  assert.equal(state.reminder.time,"23:19");
});

test("V2 05 missing clock rejected without storage changes",async()=>{
  const s=setup();

  const before=JSON.stringify(s.read());

  await assert.rejects(
    s.follow.applyCalendarReminders(
      s.show,[s.ep(1)],modernPreference("")
    )
  );

  assert.equal(JSON.stringify(s.read()),before);
  assert.equal(s.calls(),0);
});

test("V2 06 date-only release rejects exact intervals",async()=>{
  const s=setup();

  for(const minutesBefore of [0,15,60,1440]) {
    await assert.rejects(
      s.follow.applyCalendarReminders(
        s.show,[s.ep(1)],{
          mode:"exact-relative",minutesBefore
        }
      )
    );
  }

  assert.equal(Object.keys(s.read()).length,0);
  assert.equal(s.calls(),0);
});

test("V2 07 verified episode stores exact reminder",async()=>{
  const s=setup();
  const episode=exactEpisode(s);

  await s.follow.applyCalendarReminders(
    s.show,[episode],{
      mode:"exact-relative",minutesBefore:15
    }
  );

  const saved=s.read()["episode:91:2:1"];

  assert.equal(saved.releaseMetadata.verified,true);

  assert.equal(
    saved.settings.reminder.minutesBefore,
    15
  );

  assert.equal(
    s.payloads.at(-1)[0].at,
    episode.releaseMetadata.at-900000
  );
});

test("V2 08 mixed season rejects exact reminder atomically",async()=>{
  const s=setup();

  await assert.rejects(
    s.follow.applyCalendarReminders(
      s.show,[exactEpisode(s,1),s.ep(2)],{
        mode:"exact-relative",minutesBefore:60
      },true
    )
  );

  assert.equal(Object.keys(s.read()).length,0);
  assert.equal(s.calls(),0);
});

test("V2 09 mixed season accepts explicit calendar clock",async()=>{
  const s=setup();

  const result=await s.follow.applyCalendarReminders(
    s.show,[exactEpisode(s,1),s.ep(2)],
    modernPreference("20:33"),true
  );

  assert.equal(result.count,2);

  const alarms=s.payloads.at(-1);

  assert.equal(alarms.length,2);

  for(const event of alarms) {
    assert.equal(new Date(event.at).getHours(),20);
    assert.equal(new Date(event.at).getMinutes(),33);
  }
});

test("V2 10 disable preserves reminder preference",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference("18:45")
  );

  await s.follow.disableCalendarReminder(
    s.show,s.ep(1)
  );

  const saved=s.read()["episode:91:2:1"];

  assert.equal(saved.settings.releases,false);
  assert.equal(saved.settings.reminder.time,"18:45");
  assert.equal(s.payloads.at(-1).length,0);

  assert.ok(s.follow.calendarItems().some(
    item=>item.key==="episode:91:2:1"
  ));
});

test("V2 11 invalid edit preserves existing reminder",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference()
  );

  const before=JSON.stringify(s.read());

  await assert.rejects(
    s.follow.applyCalendarReminders(
      s.show,[s.ep(1)],modernPreference("25:00")
    )
  );

  assert.equal(JSON.stringify(s.read()),before);
});

test("V2 12 legacy edit cannot overwrite modern reminder",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference()
  );

  const before=JSON.stringify(s.read());

  await assert.rejects(
    s.follow.applyCalendarReminders(
      s.show,[s.ep(1)],15
    )
  );

  assert.equal(JSON.stringify(s.read()),before);
});

test("V2 13 unverified exact metadata rejected",async()=>{
  const s=setup();
  const episode=exactEpisode(s);

  episode.releaseMetadata.verified=false;

  await assert.rejects(
    s.follow.applyCalendarReminders(
      s.show,[episode],{
        mode:"exact-relative",minutesBefore:15
      }
    )
  );

  assert.equal(Object.keys(s.read()).length,0);
});

test("V2 14 modern storage preserves unrelated movie",async()=>{
  const s=setup();

  const movie={
    key:"movie:7",
    kind:"movie",
    id:7,
    title:"Independent movie",
    date:s.date,
    settings:{
      releases:true,
      includeCalendar:true,
      lead:120
    }
  };

  s.seed({"movie:7":movie});

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference()
  );

  assert.deepEqual(s.read()["movie:7"],movie);
});

test("V2 15 native failure preserves explicit preference",async()=>{
  const s=setup({failSync:true});

  const result=await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference()
  );

  assert.equal(result.notificationsDisabled,true);

  assert.equal(
    s.read()["episode:91:2:1"].settings.reminder.time,
    "18:45"
  );
});

test("V2 16 disabling then re-enabling retains identity",async()=>{
  const s=setup();

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference()
  );

  const before=s.read()["episode:91:2:1"];

  await s.follow.disableCalendarReminder(
    s.show,s.ep(1)
  );

  await s.follow.applyCalendarReminders(
    s.show,[s.ep(1)],modernPreference("22:30")
  );

  const after=s.read()["episode:91:2:1"];

  assert.equal(after.followedAt,before.followedAt);
  assert.equal(after.settings.releases,true);
  assert.equal(after.settings.reminder.time,"22:30");

  assert.equal(s.payloads.at(-1).length,1);
});

function settingsMovie(s, overrides={}) {
  return {
    key:"movie:701",
    kind:"movie",
    id:701,
    title:"Controlled settings movie",
    date:s.date,
    ...overrides
  };
}

function cardPreferences(reminder) {
  return {
    releases:true,
    trailers:false,
    includeCalendar:true,
    lead:0,
    reminder
  };
}

test("CARD V2 01 explicit movie clock is persisted",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await s.follow.applySettings(
    item,cardPreferences(modernPreference("18:45")),false
  );

  const saved=s.read()[item.key];

  assert.equal(saved.settings.reminder.time,"18:45");

  const alarms=s.ctx.KGReleaseAlerts.plannedEvents([saved]);

  assert.equal(alarms.length,1);
  assert.equal(new Date(alarms[0].at).getHours(),18);
  assert.equal(new Date(alarms[0].at).getMinutes(),45);
});

test("CARD V2 02 settings reader preserves reminder",async()=>{
  const s=setup();
  const reminder=modernPreference("20:17");

  const item=settingsMovie(s,{
    settings:cardPreferences(reminder)
  });

  assert.equal(
    s.ctx.KGReleaseAlerts.settings(item).reminder.time,
    "20:17"
  );
});

test("CARD V2 03 unrelated settings edit preserves clock",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await s.follow.applySettings(
    item,cardPreferences(modernPreference("18:45")),false
  );

  const options={
    releases:true,
    trailers:false,
    includeCalendar:false,
    lead:0
  };

  await s.follow.applySettings(item,options,false);

  const saved=s.read()[item.key];

  assert.equal(saved.settings.reminder.time,"18:45");
  assert.equal(saved.settings.includeCalendar,false);
});

test("CARD V2 04 undated movie creates no artificial alarm",async()=>{
  const s=setup();
  const item=settingsMovie(s,{date:""});

  await s.follow.applySettings(
    item,cardPreferences(null),false
  );

  const saved=s.read()[item.key];

  assert.ok(saved);
  assert.equal(saved.settings.releases,true);

  assert.equal(
    s.ctx.KGReleaseAlerts.plannedEvents([saved]).length,
    0
  );
});

test("CARD V2 05 unknown premiere rejects exact interval",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await assert.rejects(
    s.follow.applySettings(item,cardPreferences({
      mode:"exact-relative",minutesBefore:60
    }),false)
  );

  assert.equal(Object.keys(s.read()).length,0);
});

test("CARD V2 06 verified movie accepts exact interval",async()=>{
  const s=setup();

  const premiere=new Date(s.date+"T21:30:00").getTime();

  const item=settingsMovie(s,{
    releaseMetadata:{
      date:s.date,
      precision:"exact",
      verified:true,
      source:"controlled-test-fixture",
      at:premiere
    }
  });

  await s.follow.applySettings(item,cardPreferences({
    mode:"exact-relative",minutesBefore:60
  }),false);

  const saved=s.read()[item.key];

  const alarms=s.ctx.KGReleaseAlerts.plannedEvents([saved]);

  assert.equal(alarms.length,1);
  assert.equal(alarms[0].at,premiere-3600000);
});

test("CARD V2 07 exact export receives verified metadata",async()=>{
  const s=setup();

  const premiere=new Date(s.date+"T21:30:00").getTime();

  const item=settingsMovie(s,{
    releaseMetadata:{
      date:s.date,
      precision:"exact",
      verified:true,
      source:"controlled-test-fixture",
      at:premiere
    },
    settings:cardPreferences({
      mode:"exact-relative",minutesBefore:15
    })
  });

  const events=s.ctx.KGReleaseAlerts.events(item);

  assert.equal(events.length,1);
  assert.equal(events[0].releaseMetadata.at,premiere);
  assert.equal(events[0].releaseMetadata.verified,true);
});

test("CARD V2 08 invalid edit leaves storage unchanged",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await s.follow.applySettings(
    item,cardPreferences(modernPreference()),false
  );

  const before=JSON.stringify(s.read());

  await assert.rejects(
    s.follow.applySettings(
      item,cardPreferences(modernPreference("25:00")),false
    )
  );

  assert.equal(JSON.stringify(s.read()),before);
});

test("CARD V2 09 legacy subscription retains old preference",async()=>{
  const s=setup();
  const item=settingsMovie(s,{
    settings:{
      releases:true,
      trailers:false,
      includeCalendar:true,
      lead:15
    }
  });

  s.seed({[item.key]:item});

  await s.follow.applySettings(
    item,{...item.settings,includeCalendar:false},false
  );

  const saved=s.read()[item.key];

  assert.equal(saved.settings.lead,15);
  assert.equal(saved.settings.reminder,undefined);
});

test("CARD V2 10 date-only weekly reminder uses selected clock",()=>{
  const s=setup();

  const item=settingsMovie(s,{
    settings:cardPreferences({
      mode:"date-relative",
      daysBefore:7,
      time:"20:35"
    })
  });

  const now=new Date(s.date+"T00:00:00");
  now.setDate(now.getDate()-14);

  const events=s.ctx.KGReleaseAlerts.plannedEvents(
    [item],now.getTime()
  );

  const expected=new Date(s.date+"T20:35:00");
  expected.setDate(expected.getDate()-7);

  assert.equal(events.length,1);
  assert.equal(events[0].at,expected.getTime());
});

test("CARD V2 11 new subscription cannot use implicit 09:00",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await s.follow.applySettings(item,{
    releases:true,
    trailers:false,
    includeCalendar:true,
    lead:0
  },false);

  const saved=s.read()[item.key];

  assert.equal(saved.settings.reminder,null);

  assert.equal(
    s.ctx.KGReleaseAlerts.plannedEvents([saved]).length,
    0
  );
});

test("CARD V2 12 mixed series rejects exact preference",async()=>{
  const s=setup();

  const item={
    key:"series:91",
    kind:"series",
    id:91,
    title:"Mixed series",
    dates:[
      {
        season:2,number:1,date:s.date,
        releaseMetadata:{
          date:s.date,
          precision:"exact",
          verified:true,
          source:"controlled-test-fixture",
          at:new Date(s.date+"T21:00:00").getTime()
        }
      },
      {season:2,number:2,date:s.date}
    ]
  };

  await assert.rejects(
    s.follow.applySettings(item,cardPreferences({
      mode:"exact-relative",minutesBefore:15
    }),false)
  );

  assert.equal(Object.keys(s.read()).length,0);
});

function lifecycleMetadata(date,hour=21,minute=30) {
  const [year,month,day]=date.split("-").map(Number);

  return {
    date,
    precision:"exact",
    verified:true,
    source:"controlled-test-fixture",
    at:new Date(year,month-1,day,hour,minute).getTime()
  };
}

function lifecycleFilm(item,extra={}) {
  return {
    id:item.id,
    title:item.title,
    release_date:item.date,
    ...extra
  };
}

function lifecycleAlarms(s) {
  return s.ctx.KGReleaseAlerts.plannedEvents(
    Object.values(s.read())
  );
}

test("META 01 undated subscription remains stored when date appears",async()=>{
  const s=setup();
  const item=settingsMovie(s,{date:""});

  await s.follow.applySettings(
    item,cardPreferences(null),false
  );

  const before=s.read()[item.key];

  s.follow.observe(
    lifecycleFilm(item,{release_date:s.date})
  );

  const after=s.read()[item.key];

  assert.equal(after.date,s.date);
  assert.equal(after.followedAt,before.followedAt);
  assert.equal(after.settings.reminder,null);
  assert.equal(lifecycleAlarms(s).length,0);
});

test("META 02 exact metadata enrichment preserves explicit clock",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await s.follow.applySettings(
    item,cardPreferences(modernPreference("18:45")),false
  );

  s.follow.observe(
    lifecycleFilm(item,{
      releaseMetadata:lifecycleMetadata(s.date)
    })
  );

  const after=s.read()[item.key];

  assert.equal(after.releaseMetadata.verified,true);
  assert.equal(after.settings.reminder.time,"18:45");

  const alarm=lifecycleAlarms(s)[0];

  assert.equal(new Date(alarm.at).getHours(),18);
  assert.equal(new Date(alarm.at).getMinutes(),45);
});

test("META 03 changed exact timestamp recalculates relative alarm",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date,21,30)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:15
    }),false
  );

  const before=lifecycleAlarms(s)[0].at;
  const updated=lifecycleMetadata(s.date,22,17);

  s.follow.observe(
    lifecycleFilm(item,{releaseMetadata:updated})
  );

  const alarm=lifecycleAlarms(s)[0];

  assert.equal(alarm.at,updated.at-900000);
  assert.notEqual(alarm.at,before);

  assert.equal(
    s.read()[item.key].settings.reminder.minutesBefore,
    15
  );
});

test("META 04 explicit exact-time withdrawal removes alarm",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:60
    }),false
  );

  s.follow.observe(
    lifecycleFilm(item,{releaseMetadata:null})
  );

  const saved=s.read()[item.key];

  assert.equal(saved.releaseMetadata,null);
  assert.equal(saved.settings.reminder.minutesBefore,60);
  assert.equal(lifecycleAlarms(s).length,0);
});

test("META 05 unverified replacement cannot restore exact alarm",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:15
    }),false
  );

  s.follow.observe(
    lifecycleFilm(item,{
      releaseMetadata:{
        ...item.releaseMetadata,
        verified:false
      }
    })
  );

  assert.equal(lifecycleAlarms(s).length,0);

  assert.equal(
    s.read()[item.key].releaseMetadata,null
  );
});

test("META 06 partial same-date card preserves verified metadata",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:15
    }),false
  );

  const original=lifecycleAlarms(s)[0].at;

  s.follow.observe(lifecycleFilm(item));

  assert.equal(lifecycleAlarms(s)[0].at,original);
  assert.equal(
    s.read()[item.key].releaseMetadata.verified,true
  );
});

test("META 07 changed release date invalidates previous exact time",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:15
    }),false
  );

  const next=s.ctx.KGReminderTime.shiftDate(s.date,2);

  s.follow.observe(
    lifecycleFilm(item,{release_date:next})
  );

  const saved=s.read()[item.key];

  assert.equal(saved.date,next);
  assert.ok(!saved.releaseMetadata);
  assert.equal(lifecycleAlarms(s).length,0);
});

test("META 08 date-relative reminder follows new premiere date",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  await s.follow.applySettings(
    item,cardPreferences(modernPreference("20:17",1)),false
  );

  const next=s.ctx.KGReminderTime.shiftDate(s.date,3);

  s.follow.observe(
    lifecycleFilm(item,{release_date:next})
  );

  const expected=new Date(next+"T20:17:00");
  expected.setDate(expected.getDate()-1);

  assert.equal(
    lifecycleAlarms(s)[0].at,expected.getTime()
  );

  assert.equal(
    s.read()[item.key].settings.reminder.time,"20:17"
  );
});

test("META 09 restored verified metadata restores saved exact interval",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:60
    }),false
  );

  s.follow.observe(
    lifecycleFilm(item,{releaseMetadata:null})
  );

  assert.equal(lifecycleAlarms(s).length,0);

  const restored=lifecycleMetadata(s.date,23,10);

  s.follow.observe(
    lifecycleFilm(item,{releaseMetadata:restored})
  );

  assert.equal(
    lifecycleAlarms(s)[0].at,restored.at-3600000
  );
});

test("META 10 outdated exact metadata cannot survive date change",async()=>{
  const s=setup();

  const item=settingsMovie(s,{
    releaseMetadata:lifecycleMetadata(s.date)
  });

  await s.follow.applySettings(
    item,cardPreferences({
      mode:"exact-relative",minutesBefore:15
    }),false
  );

  const next=s.ctx.KGReminderTime.shiftDate(s.date,2);

  s.follow.observe(
    lifecycleFilm(item,{
      release_date:next,
      releaseMetadata:item.releaseMetadata
    })
  );

  assert.equal(s.read()[item.key].releaseMetadata,null);
  assert.equal(lifecycleAlarms(s).length,0);
});

test("META 11 metadata changes preserve unrelated subscription",async()=>{
  const s=setup();
  const item=settingsMovie(s);

  const unrelated={
    key:"movie:702",
    kind:"movie",
    id:702,
    title:"Independent movie",
    date:s.date,
    settings:cardPreferences(modernPreference("22:30"))
  };

  s.seed({[unrelated.key]:unrelated});

  await s.follow.applySettings(
    item,cardPreferences(modernPreference()),false
  );

  s.follow.observe(
    lifecycleFilm(item,{
      releaseMetadata:lifecycleMetadata(s.date)
    })
  );

  assert.deepEqual(s.read()[unrelated.key],unrelated);
  assert.equal(Object.keys(s.read()).length,2);
});

test("META 12 metadata update preserves legacy settings unchanged",()=>{
  const s=setup();

  const item=settingsMovie(s,{
    settings:{
      releases:true,
      trailers:false,
      includeCalendar:true,
      lead:15
    }
  });

  s.seed({[item.key]:item});

  s.follow.observe(
    lifecycleFilm(item,{
      releaseMetadata:lifecycleMetadata(s.date)
    })
  );

  assert.deepEqual(
    s.read()[item.key].settings,item.settings
  );

  assert.equal(
    s.read()[item.key].settings.reminder,undefined
  );
});

test("LEGACY series notification opens the exact episode from a normalized TV response",async()=>{
  const s=routingSetup();

  assert.equal(await s.follow.openReleaseNotification(
    `episode:91:2:3:${s.date}:15`
  ),true);

  assert.deepEqual(s.opened,[["episode",1000000000091,2,3]]);
  assert.deepEqual(s.requests,["tv/91"]);
});

test("LEGACY series notification rejects a normalized response for a different series",async()=>{
  const s=routingSetup();
  s.ctx.requestTmdb=async()=>s.ctx.KGSeries.normalize({id:92,title:"Other series",adult:false});

  assert.equal(await s.follow.openReleaseNotification(
    `episode:91:2:3:${s.date}:15`
  ),false);

  assert.deepEqual(s.opened,[]);
});

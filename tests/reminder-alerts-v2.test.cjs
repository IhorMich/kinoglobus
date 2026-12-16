"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function setup(plugin) {
  const ctx=vm.createContext({
    Date,
    JSON,
    console,
    uiText:value=>value
  });

  ctx.window=ctx;
  if (plugin) ctx.Capacitor = {
    isPluginAvailable: name => name === "ReleaseAlerts",
    Plugins: {ReleaseAlerts: plugin}
  };

  for (const file of [
    "reminder-time.js",
    "reminder-options.js",
    "release-alerts.js"
  ]) {
    vm.runInContext(
      fs.readFileSync(
        path.join(__dirname,"..",file),"utf8"
      ),
      ctx,{filename:file}
    );
  }

  return ctx.KGReleaseAlerts;
}

const now = new Date(2026,11,9,12).getTime();

const date = "2026-12-17";

const preference = {
  mode:"date-relative",
  daysBefore:0,
  time:"18:45"
};

const exactMetadata = {
  date,
  precision:"exact",
  verified:true,
  source:"controlled-test-fixture",
  at:new Date(2026,11,17,21,30).getTime()
};

function item(reminder=preference) {
  return {
    key:"episode:91:2:1",
    kind:"episode",
    id:91,
    title:"MOVEN Test",
    season:2,
    number:1,
    date,
    settings:{
      releases:true,
      includeCalendar:true,
      lead:0,
      reminder
    }
  };
}

test("01 date-only alarm uses selected hours and minutes",()=>{
  const alerts=setup();

  const events=alerts.plannedEvents([item()],now);

  assert.equal(events.length,1);
  assert.equal(events[0].at,
    new Date(2026,11,17,18,45).getTime()
  );
  assert.equal(events[0].timeContract,2);
  assert.equal(events[0].hour,undefined);
});

test("02 previous-day alarm preserves chosen clock",()=>{
  const alerts=setup();

  const events=alerts.plannedEvents([
    item({...preference,daysBefore:1})
  ],now);

  assert.equal(events[0].at,
    new Date(2026,11,16,18,45).getTime()
  );
});

test("03 no chosen time means no alarm",()=>{
  const alerts=setup();

  const events=alerts.plannedEvents([
    item({...preference,time:""})
  ],now);

  assert.equal(events.length,0);
});

test("04 null modern reminder cannot fall back to 09:00",()=>{
  const alerts=setup();

  assert.equal(
    alerts.plannedEvents([item(null)],now).length,
    0
  );
});

test("05 date-only release rejects relative minutes",()=>{
  const alerts=setup();

  for (const minutesBefore of [0,15,60]) {
    const events=alerts.plannedEvents([
      item({mode:"exact-relative",minutesBefore})
    ],now);

    assert.equal(events.length,0);
  }
});

test("06 verified premiere supports fifteen-minute alarm",()=>{
  const alerts=setup();

  const source={
    ...item({
      mode:"exact-relative",minutesBefore:15
    }),
    releaseMetadata:exactMetadata
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events.length,1);
  assert.equal(events[0].at,exactMetadata.at-900000);
  assert.equal(events[0].releasePrecision,"exact");
});

test("07 verified premiere supports one-hour alarm",()=>{
  const alerts=setup();

  const source={
    ...item({
      mode:"exact-relative",minutesBefore:60
    }),
    releaseMetadata:exactMetadata
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events[0].at,exactMetadata.at-3600000);
});

test("08 unverified metadata cannot generate exact alarm",()=>{
  const alerts=setup();

  const source={
    ...item({
      mode:"exact-relative",minutesBefore:15
    }),
    releaseMetadata:{
      ...exactMetadata,verified:false
    }
  };

  assert.equal(
    alerts.plannedEvents([source],now).length,0
  );
});

test("09 outdated premiere metadata rejected",()=>{
  const alerts=setup();

  const source={
    ...item({
      mode:"exact-relative",minutesBefore:15
    }),
    date:"2026-12-19",
    releaseMetadata:exactMetadata
  };

  assert.equal(
    alerts.plannedEvents([source],now).length,0
  );
});

test("10 release rescheduling retains selected reminder clock",()=>{
  const alerts=setup();

  const source={
    ...item(),
    date:"2026-12-19"
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events[0].at,
    new Date(2026,11,19,18,45).getTime()
  );
});

test("11 confirmed metadata does not change date preference",()=>{
  const alerts=setup();

  const source={
    ...item(),
    releaseMetadata:exactMetadata
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events[0].at,
    new Date(2026,11,17,18,45).getTime()
  );

  assert.equal(
    events[0].reminder.mode,
    "date-relative"
  );
});

test("12 same-day future reminder remains available",()=>{
  const alerts=setup();

  const source={
    ...item(),
    date:"2026-12-09"
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events.length,1);
  assert.equal(events[0].at,
    new Date(2026,11,9,18,45).getTime()
  );
});

test("13 elapsed reminder is not scheduled",()=>{
  const alerts=setup();

  const source={
    ...item(),
    date:"2026-12-08"
  };

  assert.equal(
    alerts.plannedEvents([source],now).length,0
  );
});

test("14 disabled reminder creates no notification",()=>{
  const alerts=setup();
  const source=item();

  source.settings.releases=false;

  assert.equal(
    alerts.plannedEvents([source],now).length,0
  );
});

test("15 separate movie reminder uses chosen time",()=>{
  const alerts=setup();

  const source={
    ...item(),
    key:"movie:7",
    kind:"movie",
    id:7,
    season:undefined,
    number:undefined
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events.length,1);
  assert.ok(events[0].id.startsWith("movie:7:"));
  assert.equal(events[0].at,
    new Date(2026,11,17,18,45).getTime()
  );
});

test("16 season creates independent episode alarms",()=>{
  const alerts=setup();

  const source={
    ...item(),
    key:"series:91",
    kind:"series",
    dates:[
      {season:2,number:1,date},
      {season:2,number:2,date:"2026-12-24"}
    ]
  };

  const events=alerts.plannedEvents([source],now);

  assert.equal(events.length,2);

  assert.equal(events[0].at,
    new Date(2026,11,17,18,45).getTime()
  );

  assert.equal(events[1].at,
    new Date(2026,11,24,18,45).getTime()
  );
});

test("17 individual episode overrides series reminder",()=>{
  const alerts=setup();

  const series={
    ...item(),
    key:"series:91",
    kind:"series",
    dates:[{season:2,number:1,date}]
  };

  const episode=item({
    ...preference,time:"20:35"
  });

  const events=alerts.plannedEvents([
    episode,series
  ],now);

  assert.equal(events.length,1);
  assert.equal(events[0].at,
    new Date(2026,11,17,20,35).getTime()
  );
});

test("18 legacy subscription retains old calculation",()=>{
  const alerts=setup();

  const source=item();

  delete source.settings.reminder;
  source.settings.lead=15;

  const events=alerts.plannedEvents([source],now);

  assert.equal(events.length,1);
  assert.equal(events[0].hour,9);

  assert.equal(events[0].at,
    new Date(2026,11,17,8,45).getTime()
  );

  assert.equal(events[0].timeContract,undefined);
});

test("19 planning does not modify stored subscription",()=>{
  const alerts=setup();

  const source=item();

  const before=JSON.stringify(source);

  alerts.plannedEvents([source],now);

  assert.equal(JSON.stringify(source),before);
});

test("20 invalid modern mode cannot use legacy fallback",()=>{
  const alerts=setup();

  const source=item({
    mode:"invalid",
    lead:15
  });

  assert.equal(
    alerts.plannedEvents([source],now).length,0
  );
});

test("ID 01 calendar identity includes stable wall-clock value",()=>{
  const alerts=setup();
  const event=alerts.plannedEvents([item()],now)[0];

  const expected=Date.parse("2026-12-17T18:45:00Z");

  assert.ok(event.id.endsWith(":v2:"+expected));
});

test("ID 02 changing selected clock changes delivery identity",()=>{
  const alerts=setup();

  const first=alerts.plannedEvents([
    item({...preference,time:"18:45"})
  ],now)[0];

  const second=alerts.plannedEvents([
    item({...preference,time:"22:30"})
  ],now)[0];

  assert.notEqual(first.at,second.at);
  assert.notEqual(first.id,second.id);
});

test("ID 03 changing minutes changes delivery identity",()=>{
  const alerts=setup();

  const first=alerts.plannedEvents([
    item({...preference,time:"18:45"})
  ],now)[0];

  const second=alerts.plannedEvents([
    item({...preference,time:"18:46"})
  ],now)[0];

  assert.notEqual(first.id,second.id);
  assert.equal(second.at-first.at,60000);
});

test("ID 04 repeated unchanged calculation retains identity",()=>{
  const alerts=setup();

  const first=alerts.plannedEvents([item()],now)[0];
  const second=alerts.plannedEvents([item()],now)[0];

  assert.equal(first.id,second.id);
});

test("ID 05 previous day differs from release day",()=>{
  const alerts=setup();

  const first=alerts.plannedEvents([
    item({...preference,daysBefore:0})
  ],now)[0];

  const second=alerts.plannedEvents([
    item({...preference,daysBefore:1})
  ],now)[0];

  assert.notEqual(first.id,second.id);
});

test("ID 06 exact premiere rescheduling changes identity",()=>{
  const alerts=setup();

  const source={
    ...item({mode:"exact-relative",minutesBefore:15}),
    releaseMetadata:{...exactMetadata}
  };

  const first=alerts.plannedEvents([source],now)[0];

  source.releaseMetadata.at+=3600000;

  const second=alerts.plannedEvents([source],now)[0];

  assert.notEqual(first.id,second.id);
  assert.equal(second.at-first.at,3600000);
});

test("ID 07 legacy identifier remains unchanged",()=>{
  const alerts=setup();
  const source=item();

  delete source.settings.reminder;
  source.settings.lead=15;

  const event=alerts.plannedEvents([source],now)[0];

  assert.ok(event.id.endsWith(":2026-12-17:15"));
  assert.ok(!event.id.includes(":v2:"));
});

test("ID 08 modern and legacy identities remain separate",()=>{
  const alerts=setup();

  const modern=alerts.plannedEvents([item()],now)[0];

  const legacy=item();

  delete legacy.settings.reminder;

  const old=alerts.plannedEvents([legacy],now)[0];

  assert.notEqual(modern.id,old.id);
});

test("ID 09 individual episode still overrides series",()=>{
  const alerts=setup();

  const series={
    ...item(),
    key:"series:91",
    kind:"series",
    dates:[{season:2,number:1,date}]
  };

  const episode=item({
    ...preference,time:"22:30"
  });

  const events=alerts.plannedEvents([
    series,episode
  ],now);

  assert.equal(events.length,1);

  assert.equal(
    events[0].at,
    new Date(2026,11,17,22,30).getTime()
  );

  assert.ok(
    events[0].id.endsWith(
      ":v2:"+Date.parse("2026-12-17T22:30:00Z")
    )
  );
});

test("ID 10 invalid reminder never receives identity",()=>{
  const alerts=setup();

  assert.equal(alerts.plannedEvents([
    item({...preference,time:"25:00"})
  ],now).length,0);
});

test("ID 11 exact time withdrawal removes scheduled identity",()=>{
  const alerts=setup();

  const source={
    ...item({mode:"exact-relative",minutesBefore:15}),
    releaseMetadata:{...exactMetadata}
  };

  assert.equal(
    alerts.plannedEvents([source],now).length,1
  );

  source.releaseMetadata=null;

  assert.equal(
    alerts.plannedEvents([source],now).length,0
  );
});

test("ID 12 movie and episode identities remain independent",()=>{
  const alerts=setup();

  const movie={
    ...item(),
    key:"movie:91",
    kind:"movie",
    season:undefined,
    number:undefined
  };

  const events=alerts.plannedEvents([
    movie,item()
  ],now);

  assert.equal(events.length,2);
  assert.equal(new Set(events.map(e=>e.id)).size,2);
});

function withTimezoneMatrix(callback) {
  const previous=process.env.TZ;

  try {
    return [
      "Europe/Warsaw",
      "Europe/London",
      "America/New_York",
      "Asia/Tokyo",
      "UTC"
    ].map(zone=>{
      process.env.TZ=zone;
      return callback(zone);
    });
  } finally {
    if(previous===undefined) delete process.env.TZ;
    else process.env.TZ=previous;
  }
}

test("TZ 01 calendar clock stays local in all timezones",()=>{
  withTimezoneMatrix(()=>{
    const alerts=setup();
    const event=alerts.plannedEvents([item()],now)[0];

    assert.equal(new Date(event.at).getHours(),18);
    assert.equal(new Date(event.at).getMinutes(),45);
  });
});

test("TZ 02 calendar identity survives timezone changes",()=>{
  const ids=withTimezoneMatrix(()=>{
    return setup().plannedEvents([item()],now)[0].id;
  });

  assert.equal(new Set(ids).size,1);
});

test("TZ 03 calendar absolute timestamp follows timezone",()=>{
  const times=withTimezoneMatrix(()=>{
    return setup().plannedEvents([item()],now)[0].at;
  });

  assert.equal(new Set(times).size,4);
});

test("TZ 04 exact alarm retains absolute time and identity",()=>{
  const premiere=Date.parse("2026-12-17T20:00:00Z");

  const results=withTimezoneMatrix(()=>{
    const source={
      ...item({
        mode:"exact-relative",minutesBefore:15
      }),
      releaseMetadata:{
        ...exactMetadata,at:premiere
      }
    };

    return setup().plannedEvents([source],now)[0];
  });

  assert.equal(new Set(results.map(e=>e.id)).size,1);
  assert.equal(new Set(results.map(e=>e.at)).size,1);

  assert.equal(results[0].at,premiere-900000);

  assert.ok(results[0].id.endsWith(
    ":v2:"+results[0].at
  ));
});

test("TZ 05 previous calendar day remains local",()=>{
  withTimezoneMatrix(()=>{
    const event=setup().plannedEvents([
      item({...preference,daysBefore:1})
    ],now)[0];

    const local=new Date(event.at);

    assert.equal(local.getDate(),16);
    assert.equal(local.getHours(),18);
    assert.equal(local.getMinutes(),45);
  });
});

test("TZ 06 editing calendar clock changes stable identity",()=>{
  withTimezoneMatrix(()=>{
    const alerts=setup();

    const first=alerts.plannedEvents([
      item({...preference,time:"18:45"})
    ],now)[0];

    const second=alerts.plannedEvents([
      item({...preference,time:"22:30"})
    ],now)[0];

    assert.notEqual(first.id,second.id);
  });
});

test("TZ 07 timezone change does not create second delivery key",()=>{
  const delivered=new Set();

  withTimezoneMatrix(()=>{
    const event=setup().plannedEvents([item()],now)[0];

    delivered.add("delivered:"+event.id);
  });

  assert.equal(delivered.size,1);
});

test("TZ 08 DST gap rejected in Warsaw",()=>{
  const old=process.env.TZ;

  try {
    process.env.TZ="Europe/Warsaw";

    const source={
      ...item({
        mode:"date-relative",
        daysBefore:0,
        time:"02:30"
      }),
      date:"2027-03-28"
    };

    const events=setup().plannedEvents(
      [source],Date.parse("2027-03-01T00:00:00Z")
    );

    assert.equal(events.length,0);

  } finally {
    if(old===undefined) delete process.env.TZ;
    else process.env.TZ=old;
  }
});

test("TZ 09 DST overlap uses earlier occurrence",()=>{
  const old=process.env.TZ;

  try {
    process.env.TZ="Europe/Warsaw";

    const source={
      ...item({
        mode:"date-relative",
        daysBefore:0,
        time:"02:30"
      }),
      date:"2027-10-31"
    };

    const event=setup().plannedEvents(
      [source],Date.parse("2027-10-01T00:00:00Z")
    )[0];

    assert.equal(
      event.at,
      Date.parse("2027-10-31T00:30:00Z")
    );

  } finally {
    if(old===undefined) delete process.env.TZ;
    else process.env.TZ=old;
  }
});

test("an unchanged reminder is scheduled after notification permission is granted", async () => {
  let enabled = false;
  const calls = [];
  const alerts = setup({
    async synchronize({events}) {
      calls.push(events);
      return {enabled,exactAllowed:true};
    }
  });
  const upcoming = {...item(),date:"2099-12-17"};
  const first = await alerts.synchronize([upcoming]);
  assert.equal(first.enabled,false);
  enabled = true;
  const second = await alerts.synchronize([upcoming]);
  assert.equal(second?.enabled,true);
  assert.equal(calls.length,2);
  assert.equal(calls[1].length,1);
  assert.equal(calls[1][0].id,calls[0][0].id);
  assert.equal(await alerts.synchronize([upcoming]),null);
  assert.equal(calls.length,2);
});

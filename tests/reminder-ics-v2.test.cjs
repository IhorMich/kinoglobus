"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

function setup() {
  const exports=[];

  const ctx=vm.createContext({
    Date,JSON,Intl,TextEncoder,console,
    uiText:value=>value,
    interfaceLanguage:"ru",
    Capacitor:{
      getPlatform:()=>"android",
      Plugins:{
        CalendarExport:{
          async share(payload) {
            exports.push(payload.content);
          }
        }
      }
    }
  });

  ctx.window=ctx;

  for(const name of [
    "reminder-time.js",
    "reminder-options.js",
    "release-alerts.js",
    "series-calendar.js"
  ]) {
    vm.runInContext(
      fs.readFileSync(
        path.join(__dirname,"..",name),"utf8"
      ),ctx,{filename:name}
    );
  }

  return {
    api:ctx.KGSeriesCalendar,
    exports
  };
}

const now=new Date(2026,11,9,12).getTime();
const date="2026-12-17";

function dateEvent(time="18:45",daysBefore=0) {
  const [hour,minute]=time.split(":").map(Number);

  return {
    id:"episode-1",
    title:"MOVEN Test",
    date,
    at:new Date(
      2026,11,17-daysBefore,hour,minute
    ).getTime(),
    timeContract:2,
    reminder:{
      mode:"date-relative",
      daysBefore,
      time
    }
  };
}

function exactEvent(minutesBefore=15) {
  const premiere=new Date(2026,11,17,21).getTime();

  return {
    id:"episode-2",
    title:"Exact premiere",
    date,
    at:premiere-minutesBefore*60000,
    timeContract:2,
    reminder:{
      mode:"exact-relative",
      minutesBefore
    },
    releaseMetadata:{
      date,
      precision:"exact",
      verified:true,
      source:"controlled-test-fixture",
      at:premiere
    }
  };
}

const stamp=value=>new Date(value).toISOString()
  .replace(/[-:]/g,"")
  .replace(/\.\d+/,"");

test("01 date-only export uses chosen reminder time",()=>{
  const {api}=setup();
  const item=dateEvent();
  const content=api.buildReminderCalendar([item],now);

  assert.ok(content.includes(
    "DTSTART:"+stamp(item.at)
  ));

  assert.ok(content.includes("TRIGGER:PT0S"));

  assert.ok(content.includes(
    "SUMMARY:Напоминание о выходе:"
  ));
});

test("02 previous-day reminder exports previous date",()=>{
  const {api}=setup();
  const item=dateEvent("20:17",1);
  const content=api.buildReminderCalendar([item],now);

  assert.ok(content.includes(
    "DTSTART:"+stamp(item.at)
  ));
});

test("03 exact premiere exports real release timestamp",()=>{
  const {api}=setup();
  const item=exactEvent();
  const content=api.buildReminderCalendar([item],now);

  assert.ok(content.includes(
    "DTSTART:"+stamp(item.releaseMetadata.at)
  ));

  assert.ok(content.includes("TRIGGER:-PT15M"));
});

test("04 one-hour relative alarm",()=>{
  const {api}=setup();
  const content=api.buildReminderCalendar([
    exactEvent(60)
  ],now);

  assert.ok(content.includes("TRIGGER:-PT60M"));
});

test("05 at-release exact alarm",()=>{
  const {api}=setup();
  const content=api.buildReminderCalendar([
    exactEvent(0)
  ],now);

  assert.ok(content.includes("TRIGGER:PT0S"));
});

test("06 legacy artificial timestamp rejected",()=>{
  const {api}=setup();

  assert.throws(()=>api.buildReminderCalendar([{
    id:"legacy",
    date,
    title:"Legacy",
    lead:15,
    hour:9
  }],now));
});

test("07 inconsistent selected timestamp rejected",()=>{
  const {api}=setup();
  const item=dateEvent();

  item.at+=60000;

  assert.throws(()=>
    api.buildReminderCalendar([item],now)
  );
});

test("08 unverified exact metadata rejected",()=>{
  const {api}=setup();
  const item=exactEvent();

  item.releaseMetadata.verified=false;

  assert.throws(()=>
    api.buildReminderCalendar([item],now)
  );
});

test("09 elapsed reminders cannot be exported",()=>{
  const {api}=setup();
  const item=dateEvent();

  assert.throws(()=>
    api.buildReminderCalendar([item],item.at)
  );
});

test("10 multiple episodes produce separate events",()=>{
  const {api}=setup();

  const content=api.buildReminderCalendar([
    dateEvent(),
    exactEvent()
  ],now);

  assert.equal(
    (content.match(/BEGIN:VEVENT/g)||[]).length,2
  );
});

test("11 duplicate identity exported only once",()=>{
  const {api}=setup();
  const item=dateEvent();

  const content=api.buildReminderCalendar([
    item,item
  ],now);

  assert.equal(
    (content.match(/BEGIN:VEVENT/g)||[]).length,1
  );
});

test("12 UTC timestamps are explicit",()=>{
  const {api}=setup();

  const content=api.buildReminderCalendar([
    dateEvent()
  ],now);

  assert.match(content,/\r\nDTSTART:\d{8}T\d{6}Z\r\n/);
});

test("13 long localized titles are folded safely",()=>{
  const {api}=setup();
  const item=dateEvent();

  item.title="Шетланд — длинное название ".repeat(12);

  const content=api.buildReminderCalendar([item],now);

  for(const line of content.split("\r\n")) {
    assert.ok(Buffer.byteLength(line,"utf8")<=75);
  }

  const unfolded=content.replace(/\r\n /g,"");

  assert.ok(unfolded.includes(item.title));
});

test("14 calendar separators and newlines escaped",()=>{
  const {api}=setup();
  const item=dateEvent();

  item.title="Title, season; episode\nSecond line";

  const content=api.buildReminderCalendar([item],now)
    .replace(/\r\n /g,"");

  assert.ok(content.includes(
    "Title\\, season\\; episode\\nSecond line"
  ));
});

test("15 export does not modify reminder preference",()=>{
  const {api}=setup();
  const item=dateEvent();

  const before=JSON.stringify(item);

  api.buildReminderCalendar([item],now);

  assert.equal(JSON.stringify(item),before);
});

test("16 Android export shares actual ICS content",async()=>{
  const {api,exports}=setup();

  const year=new Date().getFullYear()+1;

  const item=dateEvent();

  item.date=`${year}-06-15`;
  item.at=new Date(year,5,15,18,45).getTime();

  await api.exportReminders([item]);

  assert.equal(exports.length,1);
  assert.ok(exports[0].includes(
    "DTSTART:"+stamp(item.at)
  ));

  assert.ok(exports[0].includes("END:VCALENDAR"));
});

test("17 metadata enrichment retains chosen calendar time",()=>{
  const {api}=setup();

  const item={
    ...dateEvent(),
    releaseMetadata:exactEvent().releaseMetadata
  };

  const content=api.buildReminderCalendar([item],now);

  assert.ok(content.includes(
    "DTSTART:"+stamp(item.at)
  ));

  assert.ok(content.includes("TRIGGER:PT0S"));
});

test("18 empty calendar is rejected",()=>{
  const {api}=setup();

  assert.throws(()=>
    api.buildReminderCalendar([],now)
  );
});

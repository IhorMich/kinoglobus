"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const TODAY = "2026-12-07";
const PAST = "2026-12-06";
const TOMORROW = "2026-12-08";
const JANUARY = "2027-01-03";
const SERIES = {id: 993081, name: "Harbor Series", adult: false, first_air_date: "2026-12-01",
    networks: [{name: "Netflix"}]};
const SERIES_ID = 1_000_000_000_000 + SERIES.id;
const EPISODES = [
    {episode_number: 1, air_date: PAST, name: "The Arrival"},
    {episode_number: 2, air_date: TODAY, name: "The Lighthouse"},
    {episode_number: 3, air_date: TOMORROW, name: "The Crossing"},
    {episode_number: 4, air_date: JANUARY, name: "The Return"}
].map(item => ({...item, id: 993100 + item.episode_number, season_number: 1,
    overview: "A story from the harbor.", runtime: 45, credits: {cast: [{id: 993150, name: "Dana Shore"}]}}));

const labels = {
    ru: {
        seriesCalendar: "Календарь сериалов", personal: "Мой календарь", december: "декабрь 2026 г.", january: "январь 2027 г.",
        weekdays: ["пн", "вт", "ср", "чт", "пт", "сб", "вс"], upcoming: "Выйдет", released: "Вышел",
        today: "Сегодня", tomorrow: "Завтра", nextMonth: "Следующий месяц", previousMonth: "Предыдущий месяц",
        nextWeek: "Следующая неделя", showMonth: "Показать месяц", collapse: "Свернуть календарь", expand: "Развернуть календарь",
        tracked: "Отслеживаемые", allServices: "Все сервисы", episode: "Серия", episodeMeta: n => `Сезон 1 · Эпизод ${n}`,
        reminder: "Напомнить", reminderTitle: "Напомнить о релизе", reminderScope: "Только этот эпизод", lead: "За 15 минут",
        close: "Закрыть", waiting: "Ждём дату", empty: "На этот день нет серий в расписании.",
        notWatched: "Ещё не просмотрено", watched: "Просмотрен в дневнике", actor: "Актёр",
        scheduleError: "Не удалось загрузить расписание.", retry: "Повторить"
    },
    en: {
        seriesCalendar: "Series calendar", personal: "My Calendar", december: "December 2026", january: "January 2027",
        weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], upcoming: "Scheduled for", released: "Released",
        today: "Today", tomorrow: "Tomorrow", nextMonth: "Next month", previousMonth: "Previous month",
        nextWeek: "Next week", showMonth: "Show month", collapse: "Collapse calendar", expand: "Expand calendar",
        tracked: "Tracked", allServices: "All services", episode: "Episode", episodeMeta: n => `Season 1 · Episode ${n}`,
        reminder: "Remind me", reminderTitle: "Release reminder", reminderScope: "This episode only", lead: "15 minutes before",
        close: "Close", waiting: "Waiting for a date", empty: "No episodes scheduled for this day.",
        notWatched: "Not watched yet", watched: "Logged as watched", actor: "Actor",
        scheduleError: "Could not load the schedule.", retry: "Try again"
    }
};

function reply(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

function localDate(value, locale, options) {
    return new Intl.DateTimeFormat(locale, {...options, timeZone: "UTC"}).format(new Date(value + "T12:00:00Z"));
}

async function assertEnglishUI(root) {
    const untranslated = await root.evaluate(element => {
        const attributes = ["aria-label", "alt", "title", "placeholder"];
        const visible = [...element.querySelectorAll(attributes.map(name => "[" + name + "]").join(","))]
            .filter(node => node.getClientRects().length && !node.closest('[aria-hidden="true"]'));
        return [element.innerText, ...visible.flatMap(node => attributes.map(name => node.getAttribute(name)))].filter(
            value => value && /[А-Яа-яЁё]/.test(value)
        );
    });
    expect(untranslated).toEqual([]);
}

async function setup({page, context, locale, failSchedule = false}) {
    const errors = [];
    let blocked = failSchedule;
    const catalog = createCatalogHttpMock();
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/discover/tv" && url.searchParams.has("air_date.gte")) {
            return blocked ? reply({status_message: "Fixture schedule unavailable"}, 503)
                : reply({page: 1, total_pages: 1, results: [SERIES]});
        }
        const root = `/3/tv/${SERIES.id}`;
        if (url.pathname === root) return reply({...SERIES, seasons: [{season_number: 1, air_date: SERIES.first_air_date, episode_count: 4}]});
        if (url.pathname === root + "/season/1") return reply({season_number: 1, episodes: EPISODES});
        const episode = EPISODES.find(item => url.pathname === root + "/season/1/episode/" + item.episode_number);
        if (episode) return reply(episode);
        if (url.pathname === "/3/tv/993082") return reply({status_message: "Fixture metadata unavailable"}, 503);
        return catalog.dispatch(input);
    }}});
    await page.clock.setFixedTime(new Date(TODAY + "T12:00:00+01:00"));
    await page.addInitScript(({origin, locale, series, id, episodes, today}) => {
        if (location.origin !== origin) return;
        const follows = {};
        for (const episode of episodes.slice(0, 3)) {
            const key = `episode:${series.id}:1:${episode.episode_number}`;
            follows[key] = {key, kind: "episode", id: series.id, title: series.name, season: 1,
                number: episode.episode_number, date: episode.air_date, episodeTitle: episode.name, service: "Netflix", followedAt: 1};
        }
        const waitingKey = "series:993082";
        follows[waitingKey] = {key: waitingKey, kind: "series", id: 993082, title: "Waiting Show", dates: [], followedAt: 1};
        const data = {
            tmdbKey: "moven-test-key", kgInterfaceLanguage: locale,
            "kgSeries.bookmarks": {[id]: {...series, id, title: series.name}},
            "kg.releaseFollows.v1": follows,
            [`kgSeries.episodes.v1.${series.id}`]: ["1:1"],
            [`kgSeries.episodeNotes.v1.${series.id}`]: {"1:1": {date: today, diary: true}}
        };
        for (const [key, value] of Object.entries(data)) localStorage.setItem(key, JSON.stringify(value));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, {origin: LOCAL_ORIGIN, locale, series: SERIES, id: SERIES_ID, episodes: EPISODES, today: TODAY});
    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 30000});
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    return {errors, recover() {blocked = false;}};
}

for (const [locale, text] of Object.entries(labels)) {
    test(`Series calendar localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        const {errors, recover} = await setup({page, context, locale, failSchedule: true});
        await page.locator('[data-media-view="series"]:visible').click();
        await page.locator('[data-view="collections"]:visible').first().click();
        // This screen has a collections route without a visible menu entry.
        await page.locator('nav[data-media="tv"]:has([data-collection-route="series-gold"])').evaluate(nav => {
            const route = document.createElement("button");
            route.dataset.collectionRoute = "series-calendar";
            nav.append(route);
            route.click();
            route.remove();
        });
        const calendar = page.locator(".kg-cal:not(dialog):not([hidden])");
        const day = value => calendar.locator(`[data-cal-date="${value}"]`);
        const rows = calendar.locator(".kg-cal-episode");
        await expect(calendar.getByRole("heading", {name: text.seriesCalendar, exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: text.december, exact: true})).toBeVisible();
        await expect(calendar.locator(".kg-cal-weekday")).toHaveText(text.weekdays, {ignoreCase: true});
        const formatted = localDate(TODAY, locale, {weekday: "long", day: "numeric", month: "long"});
        await expect(day(TODAY)).toHaveAccessibleName(formatted);
        await expect(day(TODAY)).toHaveAttribute("aria-current", "date");
        await expect(calendar.getByRole("heading", {name: `${text.today}, ${formatted}`, exact: true})).toBeVisible();
        await expect(calendar.getByRole("status")).toHaveText(text.scheduleError);
        recover();
        await calendar.getByRole("button", {name: text.retry, exact: true}).click();
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText(text.episodeMeta(2));
        await expect(rows.last()).toContainText(text.episodeMeta(3));
        await expect(calendar.getByRole("button", {name: text.allServices, exact: true})).toBeVisible();
        await calendar.getByRole("button", {name: text.tracked, exact: true}).click();
        await expect(rows).toHaveCount(2);
        await day("2026-12-20").click();
        await expect(calendar.getByText(text.empty, {exact: true})).toBeVisible();
        await expect(rows).toHaveCount(0);
        await calendar.getByRole("button", {name: text.nextMonth, exact: true}).click();
        await expect(calendar.getByRole("heading", {name: text.january, exact: true})).toBeVisible();
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText(EPISODES[3].name);
        await calendar.getByRole("button", {name: text.collapse, exact: true}).click();
        await expect(calendar.locator("#kg-cal-grid")).toBeHidden();
        await calendar.getByRole("button", {name: text.expand, exact: true}).click();
        await expect(calendar.locator("#kg-cal-grid")).toBeVisible();
        await expect(calendar.getByRole("button", {name: text.previousMonth, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(calendar);
        expect(errors).toEqual([]);
    });

    test(`Personal calendar and episode status localization ${locale}`, async ({page, context}) => {
        test.setTimeout(80000);
        await page.addInitScript(origin => {
            if (location.origin !== origin) return;
            const probe = {requests:0, calls:[], exports:[]};
            window.calendarReminderProbe = probe;
            window.Capacitor = {
                getPlatform: () => "android",
                isPluginAvailable: name => name === "ReleaseAlerts",
                Plugins: {
                    ReleaseAlerts: {
                        capabilities: async () => ({
                            enabled:true,
                            exactAllowed:true
                        }),
                        enable: async () => {
                            probe.requests++;
                            return {enabled:true};
                        },
                        synchronize: async ({events}) => {
                            probe.calls.push(events);
                            return {enabled:true};
                        }
                    },
                    CalendarExport: {
                        share: async ({content}) => {
                            probe.exports.push(content);
                            return {};
                        }
                    }
                }
            };
        }, LOCAL_ORIGIN);

        const {errors} = await setup({page, context, locale});
        await page.evaluate(() => window.KGStartDemoSession("", "MOVEN Localization"));
        await page.locator('#kg-profile[open] [data-profile-action="week"]').click();
        const calendar = page.getByRole("dialog", {name: text.personal, exact: true});
        const day = value => calendar.locator(`[data-mc-date="${value}"]`);
        const details = page.getByRole("dialog", {name: text.episode, exact: true});
        const card = name => calendar.locator("[data-mc-release]").filter({hasText: name});
        const readable = value => localDate(value, locale, {day: "numeric", month: "long"});
        const fullDate = value => localDate(value, locale, {day: "numeric", month: "long", year: "numeric"});
        await expect(calendar.locator(".kg-mc-weekday")).toHaveText(text.weekdays, {ignoreCase: true});
        await expect(calendar.getByRole("heading", {name: text.december, exact: true})).toBeVisible();
        await expect(calendar.getByRole("button", {name: text.nextWeek, exact: true})).toBeVisible();
        await expect(day(TODAY)).toHaveAccessibleName(localDate(TODAY, locale, {dateStyle: "full"}));
        await expect(calendar.getByRole("heading", {name: `${text.today}, ${readable(TODAY)}`, exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: `${text.tomorrow}, ${readable(TOMORROW)}`, exact: true})).toBeVisible();
        await expect(calendar.getByRole("heading", {name: text.waiting, exact: true})).toBeVisible();
        await expect(calendar.locator(".kg-mc-wait")).toContainText("Waiting Show");
        await expect(card(EPISODES[2].name)).toContainText(text.episodeMeta(3));
        if (locale === "en") await assertEnglishUI(calendar);

        // An elapsed notification time must not be scheduled.

        // Tomorrow's compact card must have its own reminder.
        const futureCard = calendar.locator(
            ".kg-mc-release:not(.kg-mc-feature)"
        ).filter({hasText:EPISODES[2].name});

        const futureReminder = futureCard.locator("[data-mc-reminder]");

        await expect(futureReminder).toHaveCount(1);

        const beforeClose = await page.evaluate(
            ()=>localStorage.getItem("kg.releaseFollows.v1")
        );

        await futureReminder.click();

        const futureDialog = page.locator(
            "dialog.kg-cal-reminder[open]"
        );

        await expect(futureDialog).toBeVisible();

        await expect(futureDialog.locator(".kg-rm-meta"))
            .toContainText(locale==="ru"?"Эпизод 3":"Episode 3");

        await futureDialog.locator("[data-cal-dismiss]").click();

        await expect(futureDialog).toHaveCount(0);

        expect(await page.evaluate(
            ()=>localStorage.getItem("kg.releaseFollows.v1")
        )).toBe(beforeClose);

        console.log("PASS Direct future reminder and close without saving");

        const todayOpener = calendar.locator(".kg-mc-release")
            .filter({hasText: EPISODES[1].name})
            .getByRole("button", {name:text.reminder, exact:true});

        await todayOpener.click();

        const elapsed = page.getByRole("dialog", {
            name:text.reminderTitle, exact:true
        });

        await expect(elapsed.locator(
            'input[name="reminder-option"]'
        )).toHaveCount(2);

        for (const id of ["before-15","before-60","at-release"]) {
            await expect(elapsed.locator(
                `input[name="reminder-option"][value="${id}"]`
            )).toHaveCount(0);
        }

        await elapsed.locator(
            'input[name="reminder-option"][value="release-day"]'
        ).locator("..").click();

        const elapsedClock=elapsed.locator(
            'input[name="reminder-clock"]'
        );

        await elapsedClock.fill("08:00");
        await elapsedClock.dispatchEvent("change");

        const elapsedBefore = await page.evaluate(() => ({
            item:JSON.parse(localStorage.getItem("kg.releaseFollows.v1"))
                ["episode:993081:1:2"],
            requests:window.calendarReminderProbe.requests,
            exports:window.calendarReminderProbe.exports.length
        }));

        await expect(elapsed.locator('button[type="submit"]')).toBeDisabled();

        await expect(elapsed.locator('[role="status"]'))
            .toHaveText(locale === "ru"
                ? "Время напоминания уже прошло. Выберите другое время или будущий релиз."
                : "The reminder time has passed. Choose another time or a future release.");

        await expect(elapsed).toBeVisible();

        const originalViewport=page.viewportSize();

        try {
            await page.setViewportSize({width:360,height:480});

            await expect.poll(async()=>elapsed.evaluate(d=>{
                const rect=d.getBoundingClientRect();
                const v=window.visualViewport;

                return rect.top>=-1 &&
                    rect.bottom<=v.height-20 &&
                    rect.left>=-1 &&
                    rect.right<=v.width+1 &&
                    d.scrollWidth<=d.clientWidth+2;
            })).toBe(true);

            for(const selector of [
                'button[type="submit"]',
                '[data-cal-export]'
            ]) {
                const button=elapsed.locator(selector);

                await button.scrollIntoViewIfNeeded();
                await expect(button).toBeInViewport({ratio:0.95});
            }

            await expect(elapsed.locator("[data-cal-dismiss]"))
                .toBeInViewport({ratio:0.95});
            console.log("PASS Compact reminder viewport and reachable buttons");
        } finally {
            await page.setViewportSize(originalViewport);
        }


        const elapsedAfter = await page.evaluate(() => ({
            item:JSON.parse(localStorage.getItem("kg.releaseFollows.v1"))
                ["episode:993081:1:2"],
            requests:window.calendarReminderProbe.requests,
            exports:window.calendarReminderProbe.exports.length
        }));

        expect(elapsedAfter.item.settings)
            .toEqual(elapsedBefore.item.settings);
        expect(elapsedAfter.requests).toBe(elapsedBefore.requests);
        expect(elapsedAfter.exports).toBe(elapsedBefore.exports);

        await elapsed.getByRole("button", {
            name:text.close, exact:true
        }).click();

        await expect(elapsed).toHaveCount(0);

        console.log("PASS Elapsed reminder time rejected");

        // Explicitly select the future episode under test.
        await day(TOMORROW).click();
        await expect(day(TOMORROW))
            .toHaveAttribute("aria-pressed","true");

        const opener = calendar.locator(".kg-mc-release")
            .filter({hasText:EPISODES[2].name})
            .getByRole("button", {name:text.reminder, exact:true});

        await opener.click();
        const reminder = page.getByRole("dialog", {name: text.reminderTitle, exact: true});
        await expect(reminder.getByRole("radio", {name: text.reminderScope, exact: true})).toBeChecked();
        const leadInput = value => reminder.locator(
            `input[name="reminder-option"][value="${value}"]`
        );

        const clock = reminder.locator(
            'input[name="reminder-clock"]'
        );

        async function chooseClock(option,time) {
            await leadInput(option).locator("..").click();
            await expect(leadInput(option)).toBeChecked();
            await clock.fill(time);
            await clock.dispatchEvent("change");
        }

        const reminderId = (date,time) =>
            `${episodeKey}:${date}:0:v2:${Date.parse(date+"T"+time+":00Z")}`;

        const datePreference = (time,daysBefore=0) => ({
            mode:"date-relative",daysBefore,time
        });

        const state = () => page.evaluate(() =>
            JSON.parse(localStorage.getItem("kg.releaseFollows.v1") || "{}")
        );
        const probe = () => page.evaluate(() => window.calendarReminderProbe);
        const episodeKey = `episode:${SERIES.id}:1:3`;
        const before = await state();
        async function reminderButtonState(active) {
            await expect(opener).toBeVisible();

            await expect(opener).toHaveAttribute(
                "aria-pressed",String(active)
            );

            await expect(opener).toHaveAccessibleName(
                text.reminder
            );

            const visual=await opener.evaluate(button=>{
                const rect=button.getBoundingClientRect();
                const style=getComputedStyle(button);

                return {
                    width:rect.width,
                    height:rect.height,
                    background:style.backgroundColor,
                    color:style.color,
                    border:style.borderTopWidth,
                    shadow:style.boxShadow,
                    text:button.innerText.trim(),
                    icon:!!button.querySelector("svg")
                };
            });

            expect(visual.text).toBe("");
            expect(visual.background).toBe("rgba(0, 0, 0, 0)");
            expect(visual.border).toBe("0px");
            expect(visual.shadow).toBe("none");
            expect(visual.icon).toBe(true);
            expect(visual.width).toBeGreaterThanOrEqual(44);
            expect(visual.height).toBeGreaterThanOrEqual(44);

            return visual;
        }

        const inactiveReminderPaint =
            await reminderButtonState(false);

        await expect(reminder.locator(".kg-rm-grid"))
            .not.toContainText(/Выберите время напоминания|Choose reminder time|Select reminder time/i);

        const optionTypography=await reminder.locator(
            ".kg-rm-option strong"
        ).evaluateAll(nodes=>nodes.map(node=>({
            text:node.textContent,
            size:parseFloat(getComputedStyle(node).fontSize),
            fits:node.scrollWidth<=node.clientWidth+1
        })));

        expect(optionTypography.length).toBeGreaterThan(0);

        for(const option of optionTypography) {
            expect(option.size).toBeGreaterThanOrEqual(15);
            expect(option.fits).toBe(true);
        }

        console.log(
            "REMINDER_TYPOGRAPHY:",
            JSON.stringify(optionTypography)
        );

        console.log("PASS Reminder hints removed and labels readable");


        console.log("PASS Inactive icon-only reminder button");


        expect(before[episodeKey]).toBeTruthy();
        expect(before[episodeKey].settings).toBeUndefined();

        // Date-only releases cannot invent premiere time.
        await expect(clock).toHaveValue("");
        await expect(reminder.locator(
            'button[type="submit"]'
        )).toBeDisabled();

        expect(await reminder.locator(
            'input[name="reminder-option"]'
        ).evaluateAll(nodes=>nodes.map(n=>n.value)))
            .toEqual(["release-day","previous-day"]);

        await expect(reminder).not.toContainText("09:00");
        if (locale === "en") await assertEnglishUI(reminder);

        await reminder.getByRole("button", {
            name: text.close, exact: true
        }).click();
        await expect(reminder).toHaveCount(0);

        expect((await state())[episodeKey].settings).toBeUndefined();

        // Save through the actual reminder interface.
        await opener.click();
        await chooseClock("release-day","18:45");
        await reminder.locator('button[type="submit"]').click();
        await expect(reminder).toHaveCount(0);
        await expect(calendar.locator('.kg-rm-confirm-overlay')).toContainText(
            locale==='ru'?'Напоминание установлено':'Reminder set'
        );
        await expect(calendar.locator('.kg-rm-confirm-overlay .kg-rm-summary')).toBeVisible();
        await expect(page.locator('dialog.kg-cal-reminder-confirmation[open]')).toHaveCount(0);
        await calendar.locator('[data-rm-done]').click();
        await expect(calendar.locator('.kg-rm-confirm-overlay')).toHaveCount(0);
        const activeReminderPaint =
            await reminderButtonState(true);

        expect(activeReminderPaint.color)
            .not.toBe(inactiveReminderPaint.color);

        expect(activeReminderPaint.background)
            .toBe(inactiveReminderPaint.background);

        console.log("PASS Active bell without frame or background");

        console.log("PASS Immediate active reminder button");
        console.log("REMINDER_BUTTON_PAINT:",JSON.stringify({
            inactive:inactiveReminderPaint,
            active:activeReminderPaint
        }));


        const saved = (await state())[episodeKey];

        expect(saved.settings).toMatchObject({
            releases:true, includeCalendar:true, lead:0,
            reminder:datePreference("18:45")
        });
        expect(saved.followedAt).toBe(before[episodeKey].followedAt);
        expect(Object.keys(await state()).sort())
            .toEqual(Object.keys(before).sort());

        await expect.poll(async () =>
            (await probe()).calls.at(-1)?.filter(
                event => event.id.startsWith(episodeKey + ":")
            )
        ).toMatchObject([{
            id:reminderId(TOMORROW,"18:45"),
            date:TOMORROW, lead:0, timeContract:2,
            reminder:datePreference("18:45"),
            at:Date.parse(TOMORROW + "T18:45:00+01:00")
        }]);

        expect((await probe()).exports).toEqual([]);

        // Reopening restores the actual saved reminder.
        await opener.click();
        await expect(leadInput("release-day")).toBeChecked();
        await expect(clock).toHaveValue("18:45");

        // Edit the reminder without creating another subscription.
        await chooseClock("release-day","22:30");
        await reminder.locator('button[type="submit"]').click();
        await expect(reminder).toHaveCount(0);
        await expect(calendar.locator('.kg-rm-confirm-overlay')).toContainText(
            locale==='ru'?'Напоминание установлено':'Reminder set'
        );
        await expect(calendar.locator('.kg-rm-confirm-overlay .kg-rm-summary')).toBeVisible();
        await expect(page.locator('dialog.kg-cal-reminder-confirmation[open]')).toHaveCount(0);
        await calendar.locator('[data-rm-done]').click();
        await expect(calendar.locator('.kg-rm-confirm-overlay')).toHaveCount(0);

        expect((await state())[episodeKey].settings.reminder)
            .toEqual(datePreference("22:30"));
        expect((await state())[episodeKey].followedAt)
            .toBe(saved.followedAt);
        expect(Object.keys(await state()).sort())
            .toEqual(Object.keys(before).sort());

        await expect.poll(async () =>
            (await probe()).calls.at(-1)?.filter(
                event => event.id.startsWith(episodeKey + ":")
            )
        ).toMatchObject([{
            id:reminderId(TOMORROW,"22:30"),
            date:TOMORROW, lead:0, timeContract:2,
            reminder:datePreference("22:30"),
            at:Date.parse(TOMORROW + "T22:30:00+01:00")
        }]);

        expect((await probe()).requests).toBe(2);
        expect((await probe()).exports).toEqual([]);

        // External export remains an explicit separate action.
        for (const value of ["18:45","22:30"]) {
            await opener.click();
            await expect(leadInput("release-day")).toBeChecked();
            await expect(clock).toHaveValue("22:30");
            await chooseClock("release-day",value);
            await reminder.locator("[data-cal-export]").click();
            await expect(reminder).toHaveCount(0);
        }

        const exported = (await probe()).exports;

        expect(exported).toHaveLength(2);
        expect(exported[0]).toContain("BEGIN:VCALENDAR\r\n");
        expect(exported[0]).toContain("DTSTART:20261208T174500Z\r\n");
        expect(exported[0]).toContain("TRIGGER:PT0S\r\n");
        expect(exported[1]).toContain("DTSTART:20261208T213000Z\r\n");
        expect(exported[1]).toContain("TRIGGER:PT0S\r\n");
        expect(exported[0]).not.toBe(exported[1]);

        // External export must not alter internal settings.
        expect((await state())[episodeKey].settings.reminder)
            .toEqual(datePreference("22:30"));
        expect((await probe()).requests).toBe(2);

        console.log("PASS Internal reminder save and edit");
        console.log("PASS Saved reminder time restored");
        console.log("PASS No automatic external export");
        console.log("PASS Two independent explicit ICS exports");

        await opener.click();
        await chooseClock("release-day","08:30");

        // A date-relative option remains selectable because
        // the user can choose another local reminder clock.
        await expect(leadInput("previous-day")).toBeEnabled();

        await chooseClock("previous-day","08:30");

        // The selected elapsed timestamp must not be saved.
        await expect(reminder.locator(
            'button[type="submit"]'
        )).toBeDisabled();

        console.log("PASS Previous-day option remains editable but elapsed time cannot be saved");
        await reminder.locator('[data-cal-dismiss]').click();

        // Before the one-day reminder expires it is available.
        await page.clock.setFixedTime(
            new Date(TODAY+"T08:00:00+01:00")
        );
        await opener.click();
        await chooseClock("release-day","08:30");

        await expect(leadInput("previous-day")).toBeEnabled();
        await chooseClock("previous-day","08:30");
        await reminder.locator('button[type="submit"]').click();
        await expect(reminder).toHaveCount(0);
        expect((await state())[episodeKey].settings.reminder)
            .toEqual(datePreference("08:30",1));
        const dayCall=(await probe()).calls.at(-1);
        expect((Array.isArray(dayCall)?dayCall:dayCall.events).some(
            e=>e.id===`${episodeKey}:${TOMORROW}:0:v2:${Date.parse(TODAY+"T08:30:00Z")}`
                && e.at===Date.parse(TODAY+"T08:30:00+01:00")
        )).toBe(true);
        await expect(calendar.locator('.kg-rm-confirm-overlay')).toBeVisible();
        await calendar.locator('[data-rm-done]').click();
        console.log("PASS One-day reminder available before cutoff");

        await page.clock.setFixedTime(
            new Date(TODAY+"T12:00:00+01:00")
        );
        await opener.click();
        await chooseClock("release-day","20:15");

        const paint=input=>input.evaluate(e=>{
            const c=getComputedStyle(e.closest('label'));
            return [c.backgroundColor,c.backgroundImage,c.color];
        });

        await expect.poll(async()=>JSON.stringify(
            await paint(leadInput("release-day"))
        )!==JSON.stringify(
            await paint(leadInput("previous-day"))
        )).toBe(true);

        console.log("PASS Selected interval has distinct theme appearance");
        await reminder.locator('button[type="submit"]').click();
        const savedMessage=calendar.locator('.kg-rm-confirm-overlay');
        await expect(savedMessage.locator('.kg-rm-success-icon')).toBeVisible();
        await expect(savedMessage.locator('.kg-rm-summary')).toBeVisible();
        await expect(savedMessage.locator('[data-rm-done]')).toBeVisible();
        await expect(savedMessage.locator('[data-rm-edit]')).toBeVisible();
        expect(await savedMessage.evaluate(e=>
            e.parentElement.id==='kg-personal-calendar'
        )).toBe(true);
        await expect(savedMessage).toBeVisible();
        await expect(savedMessage).toContainText("20:15");

        for (const selector of ["[data-rm-done]","[data-rm-edit]"]) {
            const button=savedMessage.locator(selector);
            const rect=await button.boundingBox();

            expect(rect).not.toBeNull();
            expect(rect.height).toBeGreaterThanOrEqual(44);
            expect(rect.width).toBeGreaterThan(180);

            await expect(button).toBeInViewport({ratio:0.95});
        }

        if(locale==="en") await assertEnglishUI(savedMessage);
        await expect(page.locator('dialog.kg-cal-reminder-confirmation[open]')).toHaveCount(0);
        expect((await state())[episodeKey].settings.reminder)
            .toEqual(datePreference("20:15"));
        const designLatest = (await probe()).calls.at(-1);
        const designEvents = Array.isArray(designLatest)?designLatest:designLatest.events;
        expect(designEvents.filter(e=>e.id===reminderId(TOMORROW,"20:15")
            && e.at===Date.parse(TOMORROW+"T20:15:00+01:00"))).toHaveLength(1);
        await savedMessage.locator('[data-rm-edit]').click();
        await expect(savedMessage).toHaveCount(0);
        await expect(leadInput("release-day")).toBeChecked();
        await expect(clock).toHaveValue("20:15");
        await reminder.locator('[data-cal-disable]').click();
        await expect(reminder).toHaveCount(0);
        expect((await state())[episodeKey].settings.releases).toBe(false);
        expect((await state())[episodeKey].settings.includeCalendar).toBe(true);
        const lastCancel=(await probe()).calls.at(-1);
        expect((Array.isArray(lastCancel)?lastCancel:lastCancel.events).filter(e=>e.id.startsWith("episode:993081:1:3:"))).toHaveLength(0);
        expect(await page.evaluate(key=>
            window.KGReleaseFollow.calendarItems().some(item=>item.key===key),
            episodeKey
        )).toBe(true);

        await expect(card(EPISODES[2].name)).toBeVisible();


        const disabledReminderPaint =
            await reminderButtonState(false);

        expect(disabledReminderPaint.background)
            .toBe(inactiveReminderPaint.background);

        expect(disabledReminderPaint.color)
            .toBe(inactiveReminderPaint.color);

        console.log("PASS Disabled reminder restores inactive button");

        console.log("PASS Disabled reminder retains calendar episode");
        console.log("PASS Explicit clock, confirmation, edit and cancellation");


        await day(TODAY).click();
        await expect(day(TODAY))
            .toHaveAttribute("aria-pressed","true");

        await card(EPISODES[1].name).click();
        await expect(details.getByRole("heading", {name: "2. The Lighthouse", exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-title > p")).toHaveText(`${text.released} ${fullDate(TODAY)}`);
        await details.locator("[data-ep-back]").click();
        await expect(details).toHaveCount(0);

        await card(EPISODES[2].name).click();
        await expect(details.getByRole("heading", {name: "3. The Crossing", exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(text.notWatched);
        await expect.soft(details.locator(".kg-ep-title > p")).toHaveText(`${text.upcoming} ${fullDate(TOMORROW)}`);
        await expect.soft(details.getByRole("button", {name: `Dana Shore ${text.actor}`, exact: true})).toBeVisible();
        if (locale === "en") await assertEnglishUI(details);
        await details.locator("[data-ep-back]").click();
        await expect(details).toHaveCount(0);
        await expect(day(TODAY)).toHaveAttribute("aria-pressed", "true");
        await calendar.getByRole("button", {name: text.showMonth, exact: true}).click();
        await expect(calendar.getByRole("button", {name: text.nextMonth, exact: true})).toBeVisible();
        await day(PAST).click();
        await card(EPISODES[0].name).click();
        await expect(details.getByRole("heading", {name: "1. The Arrival", exact: true})).toBeVisible();
        await expect(details.locator(".kg-ep-title > p")).toHaveText(`${text.released} ${fullDate(PAST)}`);
        await expect(details.locator(".kg-ep-frame-foot")).toContainText(text.watched);
        if (locale === "en") await assertEnglishUI(details);
        expect(errors).toEqual([]);
    });
}

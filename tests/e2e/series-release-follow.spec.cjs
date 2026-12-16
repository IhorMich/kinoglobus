"use strict";

const {test, expect} = require("../helpers/playwright-fixture.cjs");
const {installHttpMock, LOCAL_ORIGIN} = require("../helpers/playwright-http-mock.cjs");
const {createCatalogHttpMock} = require("../helpers/tmdb-http-routes.cjs");

const ID = 993041;
const TV_ID = 1000000000000 + ID;
const TITLE = "Залив фонарей";
const NAME = "Первая серия";
const STORAGE = "kg.releaseFollows.v1";
const SERIES = `series:${ID}`;
const EPISODE = `episode:${ID}:1:1`;
const ROOT = `/3/tv/${ID}`;
const DATE = "2026-12-10";
const MOVED = "2026-12-14";
const NOW = new Date("2026-12-07T12:00:00+01:00");

function json(body, status = 200) {
    return {status, headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
}

test("FT-07.03 Series and episode subscriptions retain settings across refresh errors", async ({page, context}) => {
    test.setTimeout(90000);
    const episode = date => ({
        id: 993042, episode_number: 1, season_number: 1, name: NAME,
        runtime: 46, air_date: date, overview: "История о старом маяке."
    });
    const show = {
        id: ID, name: TITLE, original_name: TITLE, adult: false, first_air_date: "2026-12-01",
        overview: "История о жителях залива.", number_of_episodes: 1, status: "Returning Series",
        seasons: [{season_number: 1, air_date: "2026-12-01", episode_count: 1}]
    };
    const base = createCatalogHttpMock();
    let phase = "initial";
    const failedRequests = [], errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await installHttpMock(context, {mock: {dispatch(input) {
        const url = new URL(input.url);
        if (url.pathname === "/3/search/tv" && url.searchParams.get("query") === TITLE) {
            return json({page: 1, total_pages: 1, total_results: 1, results: [show]});
        }
        if ([ROOT, ROOT + "/season/1", ROOT + "/season/1/episode/1"].includes(url.pathname)) {
            if (phase === "unavailable") {
                failedRequests.push(url.pathname);
                return json({status_message: "Test schedule unavailable"}, 503);
            }
            const entry = episode(phase === "moved" ? MOVED : DATE);
            if (url.pathname === ROOT) return json({...show, next_episode_to_air: entry});
            if (url.pathname === ROOT + "/season/1") return json({season_number: 1, episodes: [entry]});
            return json(entry);
        }
        if (url.pathname === ROOT + "/videos") return json({results: []});
        return base.dispatch(input);
    }}});
    await page.clock.setFixedTime(NOW);
    await page.addInitScript(origin => {
        if (location.origin !== origin) return;
        localStorage.setItem("tmdbKey", JSON.stringify("moven-test-key"));
        localStorage.setItem("kgGlobeQuality", "economy");
    }, LOCAL_ORIGIN);

    const card = page.locator(`[data-selected-film="${TV_ID}"]:visible`);
    const details = page.locator("dialog.kg-episode-page[open]");
    const settings = page.locator("dialog.kg-release-settings[open]");
    const confirm = page.locator("dialog.kg-confirm-dialog[open]");
    const seriesButton = card.locator(`[data-kg-follow="${SERIES}"]`);
    const episodeButton = details.locator(`[data-kg-follow="${EPISODE}"]`);
    const records = () => page.evaluate(storage => JSON.parse(localStorage.getItem(storage)) ?? {}, STORAGE);

    async function openSeries() {
        await expect(page.locator("#kg-launch-splash")).toHaveCount(0, {timeout: 15000});
        await expect(page.locator("html")).not.toHaveClass(
            /(?:^|\s)kg-launch-pending(?:\s|$)/,
            {timeout:15000}
        );
        await page.locator("[data-kg-search-open]:visible").first().click();
        const search = page.locator("#kg-global-search");
        await search.locator('input[type="search"]').fill(TITLE);
        await search.locator("[data-kgs-item]").and(
            search.getByRole("button", {name: "Открыть сериал " + TITLE, exact: true})
        ).click({timeout: 15000});
        await expect(card.locator('[data-series-episode="1:1"]')).toBeVisible();
    }

    async function saveFollow(button, option, time) {
        await expect(button).toHaveAttribute("aria-pressed", "false");
        await button.click();

        await expect(settings).toBeVisible();

        await expect(
            settings.locator(".kg-rs-state")
        ).toHaveCount(0);

        await expect(settings).not.toContainText(
            "Премьеры и трейлеры этого проекта"
        );

        await expect(
            settings.locator(".kg-rs-leads")
        ).not.toContainText(
            "Выберите время напоминания"
        );

        const radios = settings.locator(
            'input[name="reminder-option"]'
        );

        const ids = await radios.evaluateAll(
            nodes=>nodes.map(node=>node.value)
        );

        expect(ids).toContain("release-day");
        expect(ids).toContain("previous-day");

        expect(ids).not.toContain("before-15");
        expect(ids).not.toContain("before-60");
        expect(ids).not.toContain("before-120");
        expect(ids).not.toContain("at-release");

        const selected = settings.locator(
            `input[name="reminder-option"][value="${option}"]`
        );

        await selected.locator("..").click();
        await expect(selected).toBeChecked();

        const clock = settings.locator(
            'input[name="reminder-clock"]'
        );

        await expect(clock).toBeVisible();
        await clock.fill(time);

        await expect(clock).toHaveValue(time);

        const labels = await settings.locator(
            ".kg-rs-leads strong"
        ).evaluateAll(nodes=>nodes.map(node=>({
            text:node.textContent,
            size:parseFloat(
                getComputedStyle(node).fontSize
            )
        })));

        expect(labels.length).toBeGreaterThanOrEqual(2);

        for (const label of labels) {
            expect(label.size).toBeGreaterThanOrEqual(15);
        }

        console.log("FOLLOW_TYPOGRAPHY:",JSON.stringify(labels));

        await settings.locator(
            'button[type="submit"]'
        ).click();

        const saved = settings.locator(
            ".kg-rs-saved-reminder"
        );

        await expect(saved).toBeVisible();

        await expect(saved).toContainText(
            "Напоминание установлено"
        );

        await expect(saved).toContainText(time);

        const done = saved.locator("[data-rs-done]");
        const edit = saved.locator("[data-rs-change-time]");

        for (const control of [done,edit]) {
            await expect(control).toBeVisible();

            const dimensions = await control.evaluate(node=>{
                const rect=node.getBoundingClientRect();
                return {
                    width:rect.width,
                    height:rect.height
                };
            });

            expect(dimensions.height).toBeGreaterThanOrEqual(44);
            expect(dimensions.width).toBeGreaterThanOrEqual(200);
        }

        console.log("PASS: Unified confirmation and readable controls");

        const beforeEdit = await records();

        await edit.click();

        await expect(settings).toBeVisible();

        await expect(
            settings.locator(
                'input[name="reminder-clock"]'
            )
        ).toHaveValue(time);

        await expect(
            settings.locator(
                `input[name="reminder-option"][value="${option}"]`
            )
        ).toBeChecked();

        expect(await records()).toEqual(beforeEdit);

        await settings.locator("[data-rs-close]").click();

        await expect(settings).toHaveCount(0);

        await expect(button).toHaveAttribute(
            "aria-pressed","true"
        );

        console.log("PASS: Edit restores saved reminder without duplicate subscription");
    }

    expect((await page.goto("/", {waitUntil: "domcontentloaded"})).status()).toBe(200);
    await openSeries();
    await saveFollow(seriesButton, "previous-day", "18:45");
    await card.locator('[data-series-episode="1:1"]').click();
    await saveFollow(episodeButton, "release-day", "20:35");
    const initial = await records();
    expect(Object.keys(initial).sort()).toEqual([EPISODE, SERIES].sort());
    expect(initial[SERIES]).toMatchObject({kind: "series", dates: [{season: 1, number: 1, date: DATE}],
        settings: {releases: true, includeCalendar: true, lead: 1440, reminder:{mode:"date-relative",daysBefore:1,time:"18:45"}}});
    expect(initial[EPISODE]).toMatchObject({kind: "episode", date: DATE, settings: {releases: true, includeCalendar: true, lead: 0, reminder:{mode:"date-relative",daysBefore:0,time:"20:35"}}});
    console.log("PASS: Real follow buttons save independent series and episode subscriptions with different settings");

    phase = "unavailable";
    await page.reload({waitUntil: "domcontentloaded"});
    await expect.poll(() => [...new Set(failedRequests)].sort()).toEqual([ROOT, ROOT + "/season/1/episode/1"]);
    expect(await records()).toEqual(initial);
    phase = "moved";
    await page.clock.setFixedTime(new Date(NOW.getTime() + 2 * 3600000));
    await page.evaluate(() => window.KGReleaseFollow.refresh());
    const moved = await records();
    expect(moved[SERIES].dates).toMatchObject([{season: 1, number: 1, date: MOVED}]);
    expect(moved[EPISODE].date).toBe(MOVED);
    for (const key of [SERIES, EPISODE]) {
        expect(moved[key].settings).toEqual(initial[key].settings);
        expect(moved[key].followedAt).toBe(initial[key].followedAt);
    }
    console.log("PASS: Failed metadata refresh preserves the subscriptions and retry updates both dates without replacing settings");

    await openSeries();
    await seriesButton.click();

    await expect(settings).toBeVisible();
    await expect(confirm).toHaveCount(0);

    await expect(settings.locator(
        'input[name="reminder-clock"]'
    )).toHaveValue("18:45");

    await settings.locator("[data-rs-close]").click();

    await expect(seriesButton).toHaveAttribute(
        "aria-pressed","true"
    );

    expect(await records()).toEqual(moved);

    console.log("PASS: Active bell opens settings directly");

    await seriesButton.click();
    await expect(settings).toBeVisible();

    await settings.locator("[data-rs-remove]").click();
    await expect(settings).toHaveCount(0);
    await expect(seriesButton).toHaveAttribute("aria-pressed", "false");
    expect(await records()).toEqual({[EPISODE]: moved[EPISODE]});
    await page.reload({waitUntil: "domcontentloaded"});
    await openSeries();
    await expect(seriesButton).toHaveAttribute("aria-pressed", "false");
    await card.locator('[data-series-episode="1:1"]').click();
    await expect(episodeButton).toHaveAttribute("aria-pressed", "true");
    const finalRecords = await records();

    // Explicit null and an absent field both represent
    // unavailable exact release metadata.
    // All remaining subscription fields must match.

    expect(Object.keys(finalRecords)).toEqual([EPISODE]);

    expect(
        moved[EPISODE].releaseMetadata ?? null
    ).toBeNull();

    expect(
        finalRecords[EPISODE].releaseMetadata ?? null
    ).toBeNull();

    expect(await page.evaluate(key=>{
        const records=JSON.parse(
            localStorage.getItem("kg.releaseFollows.v1")
        );

        return window.KGReminderOptions.hasExactTime(
            records[key].releaseMetadata
        );
    },EPISODE)).toBe(false);

    const normalized = record => ({
        ...record,
        releaseMetadata:record.releaseMetadata ?? null
    });

    expect(
        normalized(finalRecords[EPISODE])
    ).toEqual(
        normalized(moved[EPISODE])
    );

    expect(finalRecords[EPISODE].settings)
        .toEqual(moved[EPISODE].settings);

    expect(finalRecords[EPISODE].followedAt)
        .toBe(moved[EPISODE].followedAt);

    expect(finalRecords[EPISODE].date)
        .toBe(MOVED);

    console.log("PASS: Missing and null metadata represent unknown exact time");
    console.log("PASS: All remaining episode fields preserved after reload");

    expect(errors).toEqual([]);
    console.log("PASS: Confirmed series removal leaves the episode subscription active after reload");
});

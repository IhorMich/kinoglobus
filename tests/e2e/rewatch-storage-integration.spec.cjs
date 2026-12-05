const {test, expect} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.10.5 Rewatch storage integration", async ({
    page,
    context
}) => {
    const errors = [];
    let checks = 0;

    page.on("pageerror", error => errors.push(error.message));

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    await installHttpMock(context);

    await page.addInitScript(origin => {
        if (location.origin !== origin) return;

        if (localStorage.getItem("ftRewatchInitialized")) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem("ftRewatchInitialized", "1");

    }, LOCAL_ORIGIN);

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    await page.waitForFunction(() =>
        typeof window.KGRewatchStorage?.append === "function" &&
        typeof window.KGRewatchStorage?.list === "function" &&
        typeof window.KGSeries?.isSeriesId === "function"
    );

    pass("Rewatch storage loaded in real application");

    const id = 990021;

    const before = await page.evaluate(() => {
        const keys = [
            "watched",
            "seen",
            "visited",
            "lastCC",
            "kgBookmarks",
            "kgBookmarkFilms",
            "kgCinemaDiaryNotes"
        ];

        return Object.fromEntries(
            keys.map(key => [key, localStorage.getItem(key)])
        );
    });

    const list = () => page.evaluate(
        id => window.KGRewatchStorage.list(id),
        id
    );

    expect(await list()).toEqual([]);

    pass("Initial session storage is empty");

    const saved = await page.evaluate(id =>
        window.KGRewatchStorage.append(
            id,
            "browser-session-1",
            {
                date: "2025-01-12",
                rating: 4.5,
                text: "First repeat session"
            }
        ),
        id
    );

    expect(saved).toBe(true);
    expect(await list()).toHaveLength(1);

    pass("First session persisted");

    const second = await page.evaluate(id =>
        window.KGRewatchStorage.append(
            id,
            "browser-session-2",
            {
                date: "2026-01-12",
                rating: 5,
                text: "Second repeat session"
            }
        ),
        id
    );

    expect(second).toBe(true);

    const sessions = await list();

    expect(sessions).toHaveLength(2);
    expect(sessions[0].note.rating).toBe(4.5);
    expect(sessions[1].note.rating).toBe(5);

    pass("Independent sessions preserve previous records");

    const duplicate = await page.evaluate(id =>
        window.KGRewatchStorage.append(
            id,
            "browser-session-2",
            {rating: 1}
        ),
        id
    );

    expect(duplicate).toBe(false);
    expect(await list()).toEqual(sessions);

    pass("Duplicate session rejected");

    const series = await page.evaluate(() =>
        window.KGRewatchStorage.append(
            1000000000994,
            "series-session",
            {rating: 5}
        )
    );

    expect(series).toBe(false);

    pass("Actual application series namespace excluded");

    const after = await page.evaluate(keys =>
        Object.fromEntries(
            keys.map(key => [key, localStorage.getItem(key)])
        ),
        Object.keys(before)
    );

    expect(after).toEqual(before);

    pass("Existing application storage unchanged");

    await page.reload({
        waitUntil: "domcontentloaded"
    });

    await page.waitForFunction(() =>
        typeof window.KGRewatchStorage?.list === "function"
    );

    expect(await list()).toEqual(sessions);

    pass("Sessions survive application reload");

    expect(errors).toEqual([]);

    pass("No JavaScript errors");

    console.log("REWATCH_INTEGRATION_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);

    expect(checks).toBe(9);

    console.log("FT01105415: PASS");
});

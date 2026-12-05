const { test, expect } =
    require("../helpers/playwright-fixture.cjs");

const { installHttpMock } =
    require("../helpers/playwright-http-mock.cjs");

const { API_KEY } =
    require("../helpers/tmdb-http-mock.cjs");

for (const type of ["movie", "tv"]) {

    test(`FT-02.08 ${type} network recovery and cache fallback`,
        async ({ page, context }) => {

        test.setTimeout(90000);

        const errors = [];

        page.on("pageerror", error => {
            errors.push(error.message);
        });

        await installHttpMock(context);

        let failure = false;
        let blocked = 0;

        await context.route(
            new RegExp(
                `https://api\\.themoviedb\\.org/3/discover/${type}\\?`
            ),
            async route => {
                if (failure) {
                    blocked++;
                    await route.abort("failed");
                    return;
                }

                await route.fallback();
            }
        );

        await context.addInitScript(key => {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );

            localStorage.removeItem(
                "kgHomePersonalMovieCache"
            );

            localStorage.removeItem(
                "kgHomePersonalTvCache"
            );
        }, API_KEY);

        await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        await expect.poll(() =>
            page.evaluate(() => Boolean(
                window.KGPersonalPreferences &&
                window.KGHomeRecommendationsController
            ))
        ).toBe(true);

        await expect(
            page.locator("#kg-launch-splash")
        ).toHaveCount(0, { timeout: 15000 });

        if (type === "tv") {
            await page.locator(
                "#kg-mode-series"
            ).click();

            await expect(
                page.locator("#view-series")
            ).toBeVisible();

            await expect.poll(() =>
                page.evaluate(() => window.KGSeries.active)
            ).toBe(true);
        }

        const section = page.locator(
            `#kg-home-personal-${type}`
        );

        const cards = section.locator(
            '[data-recommendation-action="film"]'
        );

        const cacheKey = type === "tv"
            ? "kgHomePersonalTvCache"
            : "kgHomePersonalMovieCache";

        const readCache = () =>
            page.evaluate(key =>
                localStorage.getItem(key), cacheKey
            );

        const refresh = () =>
            page.evaluate(media => {
                const controller =
                    window.KGHomeRecommendationsController;

                return media === "tv"
                    ? controller.series.refresh(true)
                    : controller.refresh(true);
            }, type);

        const readIds = () =>
            cards.evaluateAll(buttons =>
                buttons.map(button => button.dataset.id)
            );

        await expect(section).toBeHidden();
        expect(await readCache()).toBeNull();

        console.log("PASS: Initial empty recommendation state");

        failure = true;

        const unavailable = await page.evaluate(
            async media => {
                const p = window.KGPersonalPreferences;
                const c =
                    window.KGHomeRecommendationsController;

                p.setGenres([18]);
                p.setCountries([]);
                p.setDecades([]);
                p.setEnabled(true);

                return media === "tv"
                    ? c.series.refresh(true)
                    : c.refresh(true);
            }, type
        );

        expect(blocked).toBeGreaterThan(0);

        console.log("PASS: Network failure actually injected");
        console.log("BLOCKED_REQUESTS:", blocked);
        console.log("FAILURE_STATUS:", unavailable?.status);

        expect(unavailable?.status).toBe("unavailable");

        await expect(section).toBeHidden();
        await expect(cards).toHaveCount(0);

        console.log("PASS: Failed initial load hides recommendations");

        expect(await readCache()).toBeNull();

        console.log("PASS: Failed response does not populate cache");

        failure = false;

        const recovered = await refresh();

        expect(recovered?.source).toBe("network");
        expect(recovered?.items?.length).toBeGreaterThan(0);

        await expect(section).toBeVisible({
            timeout: 30000
        });

        await expect.poll(
            () => cards.count()
        ).toBeGreaterThan(0);

        console.log("PASS: Network recovery restores recommendations");

        const originalIds = await readIds();
        const originalCache = await readCache();

        expect(originalIds.length).toBeGreaterThan(0);
        expect(originalCache).not.toBeNull();

        const parsed = JSON.parse(originalCache);

        expect(parsed.items.length).toBeGreaterThan(0);

        console.log("PASS: Successful response creates cache");

        const blockedBefore = blocked;

        failure = true;

        const fallback = await refresh();

        expect(blocked).toBeGreaterThan(blockedBefore);
        expect(fallback?.fallback).toBe(true);
        expect(fallback?.source).toBe("cache");

        console.log("PASS: Repeated network failure uses cache fallback");

        await expect(section).toBeVisible();

        expect(await readIds()).toEqual(originalIds);

        console.log("PASS: Cached recommendation identities preserved");

        expect(await readCache()).toBe(originalCache);

        console.log("PASS: Valid cache preserved without overwrite");

        failure = false;

        const final = await refresh();

        expect(final?.source).toBe("network");
        expect(final?.items?.length).toBeGreaterThan(0);

        await expect(section).toBeVisible();

        expect(await readIds()).toEqual(originalIds);

        console.log("PASS: Final network recovery succeeds");

        expect(errors).toEqual([]);

        console.log("PASS: No JavaScript errors");
        console.log(
            "RESULT: RECOMMENDATIONS_NETWORK_ACCEPTED",
            type
        );
    });
}

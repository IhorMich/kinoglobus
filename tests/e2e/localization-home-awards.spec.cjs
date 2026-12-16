
"use strict";

const {test,expect} =
    require("../helpers/playwright-fixture.cjs");

const {installHttpMock,LOCAL_ORIGIN} =
    require("../helpers/playwright-http-mock.cjs");

const contracts = {
    ru:{
        movies:"Новинки в качестве",
        movieCollections:"Тематические коллекции",
        tvCollections:"Тематические коллекции сериалов",
        seriesTop:"Топ лучших сериалов",
        originalSeries:"Оригинальные сериалы",
        noResults:"Нет результатов",
        popularity:"Популярность",
        awardCount:"3 Оскара",
        awards2007:"Оскар 2007",
        awards2020:"Оскар 2020"
    },
    en:{
        movies:"New digital releases",
        movieCollections:"Themed collections",
        tvCollections:"Themed series collections",
        seriesTop:"Top TV series",
        originalSeries:"Original series",
        noResults:"No results",
        popularity:"Popularity",
        awardCount:"3 Oscars",
        awards2007:"Oscars 2007",
        awards2020:"Oscars 2020"
    }
};

for (const {locale,film} of [
    {locale:"ru",film:"auto"},
    {locale:"en",film:"auto"},
    {locale:"en",film:"ru"}
]) {
    test(`Home and awards localization ${locale}${film==="ru"?"/ru":""}`,
        async ({page,context}) => {

        test.setTimeout(120000);

        const labels = contracts[locale];
        const errors = [];
        const requests = [];

        page.on("pageerror",error =>
            errors.push(error.message)
        );

        page.on("request",request => {
            const url = new URL(request.url());

            if (
                !url.pathname.startsWith("/3/") ||
                !/(^|\.)themoviedb\.org$/.test(url.hostname)
            ) return;

            requests.push({
                path:url.pathname,
                language:url.searchParams.get("language")
            });
        });

        await installHttpMock(context);

        await page.emulateMedia({
            reducedMotion:"reduce"
        });

        await page.addInitScript(
            ({origin,locale,film}) => {
                if (location.origin !== origin) return;

                localStorage.setItem(
                    "tmdbKey",
                    JSON.stringify("moven-test-key")
                );

                localStorage.setItem(
                    "kgInterfaceLanguage",
                    JSON.stringify(locale)
                );

                localStorage.setItem(
                    "kgFilmLanguage",
                    JSON.stringify(film)
                );

                localStorage.setItem(
                    "kgGlobeQuality","economy"
                );
            },
            {origin:LOCAL_ORIGIN,locale,film}
        );

        async function start() {
            const response = await page.goto("/",{
                waitUntil:"domcontentloaded"
            });

            expect(response.status()).toBe(200);

            await expect(page.locator("#kg-launch-splash"))
                .toHaveCount(0,{timeout:15000});

            await expect(page.locator("html"))
                .toHaveAttribute("lang",locale);
        }

        async function clickCollections() {
            await page.locator(
                '[data-view="collections"]:visible'
            ).first().click();
        }

        const mediaLanguage = film==="auto"?locale:film;
        const language =
            mediaLanguage === "en" ? "en-US" : "ru-RU";

        async function checkRequests(path,offset) {
            await expect.poll(() =>
                requests.slice(offset).some(item =>
                    item.path === path &&
                    item.language === language
                ),{timeout:15000}
            ).toBe(true);
        }

        await start();

        await expect(page.getByRole("heading",{
            name:labels.movies,
            exact:true
        }).filter({visible:true}).first()).toBeVisible();

        await checkRequests("/3/discover/movie",0);

        console.log("PASS: Movie home heading and language");

        await clickCollections();

        const filmCollections =
            page.locator("#view-collections");

        await expect(filmCollections).toBeVisible();

        await expect(filmCollections.getByRole("heading",{
            name:labels.movieCollections,
            exact:true
        })).toBeVisible();

        console.log("PASS: Movie collection heading");

        const curatedTitles = [["12 разгневанных мужчин", "12 Angry Men"], ["Лок", "Locke"], ["Виновный", "The Guilty"], ["Медвежатник", "The Score"], ["Сексуальная тварь", "Sexy Beast"], ["Последний вальс", "The Last Waltz"]];

        for (const [ru,en] of curatedTitles) {
            const expected = mediaLanguage==="en"?en:ru;

            await expect(
                filmCollections.getByText(expected,{
                    exact:true
                }).filter({visible:true}).first()
            ).toBeVisible();

            if (mediaLanguage==="en") {
                await expect(filmCollections.locator("li")
                    .and(filmCollections.getByText(ru,{
                        exact:true
                    })).filter({visible:true}))
                    .toHaveCount(0);
            }
        }

        console.log("PASS: Six localized curated movie titles");

        const curatedFallback = await page.evaluate(() =>
            localizeFilmListItem({
                id:486947,
                title:"Виновный",
                original_title:"Den skyldige",
                _kgEnglishTitle:"The Guilty",
                _kgRussianTitle:"Виновный"
            })
        );

        expect(curatedFallback.id).toBe(486947);

        expect(curatedFallback.original_title)
            .toBe("Den skyldige");

        expect(curatedFallback.title).toBe(
            mediaLanguage==="en"?"The Guilty":"Виновный"
        );

        const apiResult = await page.evaluate(() =>
            localizeFilmListItem({
                id:486947,
                title:"API localized title",
                original_title:"Den skyldige",
                _kgEnglishTitle:"The Guilty",
                _kgRussianTitle:"Виновный"
            })
        );

        expect(apiResult.title).toBe("API localized title");

        console.log("PASS: Original title and API title preserved");

        await page.locator(
            '[data-collection-route="oscar"]:visible'
        ).click();

        const oscar = page.locator("#view-oscar");

        await expect(oscar).toBeVisible();

        const awards = oscar.getByText(
            labels.awardCount,{exact:true}
        ).filter({visible:true});

        await expect(awards).toHaveCount(2);

        for (const year of [
            labels.awards2007,
            labels.awards2020
        ]) {
            await expect(oscar.getByText(
                year,{exact:true}
            ).filter({visible:true}).first()).toBeVisible();
        }

        if (locale === "en") {
            for (const value of [
                "3 Оскара",
                "Оскар 2007",
                "Оскар 2020"
            ]) {
                await expect(oscar.getByText(
                    value,{exact:true}
                ).filter({visible:true})).toHaveCount(0);
            }
        }

        console.log("PASS: Two award counts and two award years");

        const directorTitles = {"cuaron": ["Гравитация, Рома", "Gravity, Roma"], "inarritu": ["Бёрдмэн, Выживший", "Birdman, The Revenant"], "nolan": ["Оппенгеймер", "Oppenheimer"], "pta": ["One Battle After Another", "One Battle After Another"], "ford": ["Осведомитель, Гроздья гнева", "The Informer, The Grapes of Wrath"], "wyler": ["Бен-Гур, Лучшие годы нашей жизни", "Ben-Hur, The Best Years of Our Lives"], "capra": ["Это случилось однажды ночью", "It Happened One Night"], "spielberg": ["Список Шиндлера, Спасти рядового Райана", "Schindler's List, Saving Private Ryan"], "eastwood": ["Непрощённый, Малышка на миллион", "Unforgiven, Million Dollar Baby"], "lean": ["Мост через реку Квай, Лоуренс Аравийский", "The Bridge on the River Kwai, Lawrence of Arabia"], "scorsese": ["Отступники", "The Departed"], "bong": ["Паразиты", "Parasite"]};

        for (const [key,[ru,en]] of Object.entries(directorTitles)) {
            const card = oscar.locator("[data-kgo-person-card]")
                .filter({
                    has:page.locator(`[data-kgo-person="${key}"]`)
                });

            await expect(card).toHaveCount(1);

            await expect(card.getByText(
                mediaLanguage==="en"?en:ru,
                {exact:true}
            )).toBeVisible();
        }

        console.log("PASS: Twelve director film captions");

        await checkRequests("/3/list/101353",0);

        console.log("PASS: Oscar list request language");

        await start();

        const offset = requests.length;

        await page.locator(
            '[data-media-view="series"]:visible'
        ).first().click();

        const hub = page.locator("#kg-series-hub");

        await expect(hub).toBeVisible();

        await expect(hub.getByRole("heading",{
            name:labels.seriesTop,
            exact:true
        })).toBeVisible();

        await expect(hub.locator("[data-sh-mode]"))
            .toContainText(labels.originalSeries);

        await expect(hub.locator("[data-sh-sort]"))
            .toContainText(labels.popularity);

        // The schedule is fetched only when its section enters the viewport.
        const schedule = hub.locator("[data-sh-schedule]");
        await schedule.scrollIntoViewIfNeeded();
        await expect(schedule.locator(".kg-sh-message"))
            .toHaveText(labels.noResults,{timeout:15000});

        console.log("PASS: All four series interface labels");

        await checkRequests("/3/discover/tv",offset);

        const discovery = requests.slice(offset)
            .filter(item=>item.path === "/3/discover/tv");

        expect(discovery.length).toBeGreaterThan(0);

        expect(discovery.every(
            item=>item.language === language
        )).toBe(true);

        console.log("PASS: Series discovery language");



        await clickCollections();

        const tvCollections =
            page.locator("#view-series-collections");

        await expect(tvCollections).toBeVisible();

        await expect(tvCollections.getByRole("heading",{
            name:labels.tvCollections,
            exact:true
        })).toBeVisible();

        console.log("PASS: TV collection heading");

        await expect(tvCollections.getByText(
            mediaLanguage==="en"?"The Sniffer":"Нюхач",
            {exact:true}
        ).filter({visible:true}).first()).toBeVisible();

        console.log("PASS: Localized TV collection example");

        // A separate browser page without a TMDB key.
        // The normal API-backed checks above are unchanged.
        const referencePage = await context.newPage();

        const referenceErrors = [];
        const referenceRequests = [];

        referencePage.on("pageerror",error =>
            referenceErrors.push(error.message)
        );

        referencePage.on("request",request => {
            const url = new URL(request.url());

            if (
                /(^|\.)themoviedb\.org$/.test(url.hostname)
                && /^\/3\/(?:discover\/tv|tv\/|trending\/tv)/
                    .test(url.pathname)
            ) {
                referenceRequests.push(url.pathname);
            }
        });

        try {
            await referencePage.emulateMedia({
                reducedMotion:"reduce"
            });

            await referencePage.addInitScript(
                ({origin,locale,film}) => {
                    if (location.origin !== origin) return;

                    localStorage.setItem(
                        "tmdbKey",
                        JSON.stringify("")
                    );

                    localStorage.setItem(
                        "kgInterfaceLanguage",
                        JSON.stringify(locale)
                    );

                    localStorage.setItem(
                        "kgFilmLanguage",
                        JSON.stringify(film)
                    );

                    localStorage.setItem(
                        "kgGlobeQuality","economy"
                    );
                },
                {origin:LOCAL_ORIGIN,locale,film}
            );

            const response = await referencePage.goto(
                "/",{waitUntil:"domcontentloaded"}
            );

            expect(response.status()).toBe(200);

            await expect(referencePage.locator(
                "#kg-launch-splash"
            )).toHaveCount(0,{timeout:15000});

            await expect(referencePage.locator("html"))
                .toHaveAttribute("lang",locale);

            const offlineContract =
                await referencePage.evaluate(() => ({
                    hasKey:Boolean(apiKey),
                    interfaceLanguage,
                    filmLanguage,
                    filmLocale
                }));

            console.log(
                "LOCAL_REFERENCE_CONTRACT:",
                JSON.stringify(offlineContract)
            );

            expect(offlineContract.hasKey).toBe(false);
            expect(offlineContract.interfaceLanguage)
                .toBe(locale);

            expect(offlineContract.filmLanguage)
                .toBe(mediaLanguage);

            await referencePage.locator(
                '[data-media-view="series"]:visible'
            ).first().click();

            const referenceHub = referencePage.locator(
                "#kg-series-hub"
            );

            await expect(referenceHub).toBeVisible();

            console.log(
                "LOCAL_REFERENCE_STATUS:",
                await referenceHub.locator(
                    "[data-sh-status]"
                ).textContent()
            );

            const referenceTitles = [
                [126308,"Сёгун","Shōgun"],
                [94605,"Аркейн","Arcane"],
                [76479,"Пацаны","The Boys"],
                [70523,"Тьма","Dark"],
                [95480,"Медленные лошади","Slow Horses"],
                [46648,"Настоящий детектив","True Detective"],
                [136315,"Медведь","The Bear"],
                [94997,"Дом Дракона","House of the Dragon"]
            ];

            // Match actual series identities instead of
            // intersecting two independent text locators.
            async function renderedReferences() {
                return referenceHub.locator(
                    'article[data-sh-id]:visible:has(.kg-sh-title)'
                ).evaluateAll(cards => cards.map(card => ({
                    id: card.getAttribute("data-sh-id"),
                    title: card.querySelector(".kg-sh-title")
                        ?.textContent.trim() || "",
                    aria: card.querySelector(".kg-sh-art-button")
                        ?.getAttribute("aria-label") || ""
                })));
            }

            function referenceProblems(cards) {
                const problems = [];

                for (const [id,ru,en] of referenceTitles) {
                    const expectedTitle =
                        mediaLanguage==="en"?en:ru;

                    const expectedAria =
                        (locale==="en"
                            ?"Open TV series "
                            :"Открыть сериал ")
                        +expectedTitle;

                    const matches = cards.filter(card =>
                        Number(card.id)===id ||
                        Number(card.id)===1000000000000+id
                    );

                    if (!matches.length) {
                        problems.push({
                            id,
                            expectedTitle,
                            reason:"SERIES_NOT_RENDERED"
                        });

                        continue;
                    }

                    for (const card of matches) {
                        if (
                            card.title!==expectedTitle ||
                            card.aria!==expectedAria
                        ) {
                            problems.push({
                                id,
                                expectedTitle,
                                expectedAria,
                                actual:card
                            });
                        }
                    }
                }

                return problems;
            }

            try {
                await referencePage.waitForLoadState("networkidle",{
                    timeout:5000
                });
            } catch (_) {
                console.log("NETWORK_QUIESCENCE_TIMEOUT");
            }

            try {
                await expect.poll(
                    async () => referenceProblems(
                        await renderedReferences()
                    ),
                    {
                        timeout:15000,
                        message:"Exact series identities and translations"
                    }
                ).toEqual([]);
            } finally {
                const cards=await renderedReferences();

                console.log(
                    "RENDERED_SERIES:",
                    JSON.stringify(cards)
                );

                console.log(
                    "REFERENCE_PROBLEMS:",
                    JSON.stringify(referenceProblems(cards))
                );

                console.log(
                    "HERO_TITLES:",
                    JSON.stringify(
                        await referenceHub.locator(".kg-sh-hero h2")
                            .allTextContents()
                    )
                );

                await test.info().attach("reference-series",{
                    body:JSON.stringify(cards,null,2),
                    contentType:"application/json"
                });
            }

            console.log("PASS: Eight reference series titles and accessible names");

            // Ensure the local reference inventory was
            // not replaced by API-backed series.
            expect(referenceRequests).toEqual([]);

            expect(referenceErrors).toEqual([]);

            console.log(
                "PASS: Local reference mode without TV API requests"
            );
        } finally {
            console.log(
                "LOCAL_REFERENCE_REQUESTS:",
                JSON.stringify(referenceRequests)
            );

            console.log(
                "LOCAL_REFERENCE_PAGE_ERRORS:",
                JSON.stringify(referenceErrors)
            );

            await referencePage.close();
        }


        expect(errors).toEqual([]);

        console.log("PASS: No JavaScript page errors");
    });
}

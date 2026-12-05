const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock,
    LOCAL_ORIGIN
} = require("../helpers/playwright-http-mock.cjs");

test("FT-01.04.3 watched country globe tap", async ({
    page,
    context
}) => {
    test.setTimeout(180000);

    const errors = [];
    let checks = 0;

    page.on("pageerror", error => {
        errors.push(error.message);
    });

    function pass(message) {
        checks++;
        console.log("PASS:", message);
    }

    const fixture = {
        id: 990001,
        adult: false,
        title: "FT01 Spain watched fixture",
        original_title: "FT01 Spain watched fixture",
        cc: "ES",
        countries: ["ES"],
        productionCountries: ["ES"],
        year: 2020,
        release_date: "2020-01-01",
        overview: "Dedicated country tap test fixture",
        score: 7.5,
        watchedAt: "2026-01-01T12:00:00.000Z"
    };

    await installHttpMock(context);

    await page.addInitScript(({origin, fixture}) => {
        if (location.origin !== origin) return;

        localStorage.setItem(
            "tmdbKey",
            JSON.stringify("moven-test-key")
        );

        localStorage.setItem(
            "watched",
            JSON.stringify([fixture])
        );

        localStorage.setItem(
            "visited",
            JSON.stringify({ES: 1})
        );

        localStorage.setItem(
            "lastCC",
            JSON.stringify("ES")
        );
    }, {
        origin: LOCAL_ORIGIN,
        fixture
    });

    const response = await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    expect(response.status()).toBe(200);

    const canvas = page.locator("#earth-webgl-canvas");
    const journey = page.locator("#journey");

    await expect(canvas).toBeVisible({
        timeout: 30000
    });

    await canvas.scrollIntoViewIfNeeded();

    await expect.poll(
        () => page.evaluate(() => Boolean(
            window.MovenGlobe &&
            window.KGWatchedCountryCounts &&
            window.KGSelectWatchedCountry
        )),
        {timeout: 30000}
    ).toBe(true);

    pass("Globe and country interfaces initialized");

    const counts = await page.evaluate(
        () => window.KGWatchedCountryCounts()
    );

    console.log("WATCHED_COUNTRIES:", counts);

    expect(counts.ES).toBe(1);
    expect(counts.FR || 0).toBe(0);

    pass("Watched and unwatched country fixture verified");

    await expect(journey).not.toBeVisible();


    let framedCountry = null;

    await page.evaluate(() => {
        const THREE = window.THREE;

        if (!THREE) {
            throw new Error("Three.js unavailable");
        }

        const original =
            THREE.WebGLRenderer.prototype;

        // Capture real rendering objects through scene updates.
        // Do not replace the application renderer or its output.
        const state = {
            camera: null,
            earth: null,
            group: null
        };

        const update =
            THREE.Object3D.prototype.updateMatrixWorld;

        THREE.Object3D.prototype.updateMatrixWorld =
            function () {
                const result = update.apply(
                    this, arguments
                );

                if (this.isPerspectiveCamera) {
                    state.camera = this;
                }

                if (
                    this.isMesh &&
                    this.geometry?.type === "SphereGeometry" &&
                    this.material?.map &&
                    this.parent?.children.some(
                        child =>
                            child.name ===
                            "watched-country-outlines"
                    )
                ) {
                    state.earth = this;
                    state.group = this.parent;
                }

                return result;
            };

        window.__countryTapProjection = state;
    });

    async function frame(code) {
        const result = await page.evaluate(code => {
            const globe = window.MovenGlobe;
            const catalog = globe.catalog;

            const entries = Array.isArray(catalog)
                ? catalog
                : catalog instanceof Map
                    ? [...catalog.values()]
                    : Object.values(catalog || {});

            const country =
                catalog?.[code] ||
                entries.find(item =>
                    item &&
                    typeof item === "object" &&
                    [
                        item.code,
                        item.cc,
                        item.id,
                        item.iso,
                        item.iso2,
                        item.iso_a2
                    ].includes(code)
                );

            if (!country ||
                !Number.isFinite(country.lat) ||
                !Number.isFinite(country.lon)) {
                throw new Error(
                    "Country catalog entry unavailable: " +
                    code +
                    "; sample=" +
                    JSON.stringify(entries.slice(0, 2))
                );
            }

            globe.isSpinning = false;
            globe.frameCountry(country);

            return {
                code,
                lat: country.lat,
                lon: country.lon
            };
        }, code);

        framedCountry = result;
        console.log("FRAME_COUNTRY:", result);

        await page.waitForTimeout(2500);
        await canvas.scrollIntoViewIfNeeded();
    }


    async function tapCenter() {
        expect(framedCountry).not.toBeNull();

        await expect.poll(
            () => page.evaluate(() => {
                const s = window.__countryTapProjection;

                return Boolean(
                    s?.camera &&
                    s?.earth &&
                    s?.group
                );
            }),
            {timeout: 15000}
        ).toBe(true);

        const point = await page.evaluate(country => {
            const THREE = window.THREE;

            const {
                camera,
                earth,
                group
            } = window.__countryTapProjection;

            const canvas = document.getElementById(
                "earth-webgl-canvas"
            );

            const rect = canvas.getBoundingClientRect();

            const radius =
                earth.geometry.parameters.radius;

            const phi =
                (90 - country.lat) * Math.PI / 180;

            const theta =
                (country.lon + 180) * Math.PI / 180;

            const local = new THREE.Vector3(
                -radius * Math.sin(phi) * Math.cos(theta),
                radius * Math.cos(phi),
                radius * Math.sin(phi) * Math.sin(theta)
            );

            group.updateWorldMatrix(true, false);
            earth.updateWorldMatrix(true, false);
            camera.updateMatrixWorld(true);

            const world = group.localToWorld(
                local.clone()
            );

            const projected = world.clone().project(
                camera
            );

            const x = Math.round(
                rect.left +
                (projected.x + 1) * rect.width / 2
            );

            const y = Math.round(
                rect.top +
                (1 - projected.y) * rect.height / 2
            );

            // Verify the exact rounded screen coordinates
            // using a separate real Three.js raycaster.
            const pointer = new THREE.Vector2(
                (x - rect.left) / rect.width * 2 - 1,
                -(y - rect.top) / rect.height * 2 + 1
            );

            const raycaster = new THREE.Raycaster();

            raycaster.setFromCamera(pointer, camera);

            const hit = raycaster.intersectObject(
                earth, false
            )[0];

            if (!hit) {
                throw new Error(
                    "Projected country does not hit Earth"
                );
            }

            const actual = group.worldToLocal(
                hit.point.clone()
            ).normalize();

            const lat = Math.asin(
                Math.max(-1, Math.min(1, actual.y))
            ) * 180 / Math.PI;

            let lon = Math.atan2(
                actual.z, -actual.x
            ) * 180 / Math.PI - 180;

            lon = ((lon + 540) % 360) - 180;

            return {
                code: country.code,
                x,
                y,
                targetLat: country.lat,
                targetLon: country.lon,
                actualLat: lat,
                actualLon: lon,
                latitudeError:
                    Math.abs(lat - country.lat),
                longitudeError:
                    Math.abs(
                        ((lon-country.lon+540)%360)-180
                    ),
                onCanvas:
                    document.elementFromPoint(x,y) === canvas,
                inViewport:
                    x >= 0 &&
                    y >= 0 &&
                    x < innerWidth &&
                    y < innerHeight,
                radius
            };
        }, framedCountry);

        console.log(
            "GEOGRAPHIC_PROJECTION:",
            JSON.stringify(point)
        );

        expect(point.latitudeError).toBeLessThan(1);
        expect(point.longitudeError).toBeLessThan(1);
        expect(point.onCanvas).toBe(true);
        expect(point.inViewport).toBe(true);

        console.log(
            "PASS: Geographic target verified",
            point.code
        );

        const touch = await page.evaluate(
            () => navigator.maxTouchPoints > 0
        );

        if (touch) {
            await page.touchscreen.tap(
                point.x, point.y
            );
        } else {
            await page.mouse.click(
                point.x, point.y
            );
        }
    }

    async function verifySpainPassport() {
        await expect(journey).toBeVisible({
            timeout: 10000
        });

        const passport = journey.locator(
            '[data-page="country"][data-code="ES"]'
        );

        await expect(passport).toBeVisible();

        const savedFilm = passport.locator(
            '.kgc-watched-film[data-open-saved="990001"]'
        );

        const savedPill = passport.locator(
            '.kgc-country-pill[data-open-saved="990001"]'
        );

        await expect(savedFilm).toHaveCount(1);
        await expect(savedFilm).toBeVisible();
        await expect(savedPill).toHaveCount(1);

        console.log("PASSPORT_FILM_HTML:",
            await savedFilm.evaluate(el => el.outerHTML)
        );

        console.log("PASSPORT_PILL_HTML:",
            await savedPill.evaluate(el => el.outerHTML)
        );

        console.log("STORED_WATCHED:",
            await page.evaluate(() =>
                localStorage.getItem("watched")
            )
        );

        console.log("PASSPORT_FILM_TITLE:",
            await savedFilm.locator("b").innerText()
        );

        await expect(savedFilm.locator("b")).toHaveText(
            fixture.title
        );
    }

    async function closeJourney() {
        await journey.evaluate(dialog => dialog.close());

        await expect(journey).not.toBeVisible();
        await canvas.scrollIntoViewIfNeeded();
    }

    await frame("FR");

    await tapCenter();
    await page.waitForTimeout(500);

    await expect(journey).not.toBeVisible();

    pass("Unwatched country does not open passport");

    await frame("ES");

    await tapCenter();
    await verifySpainPassport();

    pass("Watched country tap opens correct passport");
    pass("Passport contains expected watched film");

    await closeJourney();

    await frame("ES");

    await tapCenter();
    await verifySpainPassport();

    pass("Repeated country tap opens correct passport");

    await closeJourney();

    await frame("ES");

    await page.evaluate(() => {
        window.MovenGlobe.isSpinning = true;
    });

    await tapCenter();
    await page.waitForTimeout(500);

    await expect(journey).not.toBeVisible();

    await page.evaluate(() => {
        window.MovenGlobe.isSpinning = false;
    });

    pass("Country tap blocked during search state");

    expect(errors).toEqual([]);

    pass("No page errors");

    expect(checks).toBe(8);

    console.log("COUNTRY_TAP_CHECKS:", checks);
    console.log("PAGE_ERRORS:", errors.length);
    console.log("FT-01.04.3 COUNTRY TAP: PASS");
});

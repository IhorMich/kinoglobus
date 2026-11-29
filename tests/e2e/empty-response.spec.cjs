"use strict";

const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

const {
    createNetworkFaultController
} = require("../helpers/tmdb-network-faults.cjs");

const {
    ORIGIN,
    API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

const path = "/3/discover/movie";
const url = `${ORIGIN}${path}?api_key=${API_KEY}`;

test("EMPTY-01: HTTP 200 with zero-byte body", async ({
    page,
    context
}) => {
    const controller = createNetworkFaultController();

    controller.setFault(path, {
        type: "empty-body"
    });

    await installHttpMock(context, {
        mock: controller
    });

    await page.goto("/__health");

    const result = await page.evaluate(async url => {
        const response = await fetch(url);
        const body = await response.arrayBuffer();

        return {
            status: response.status,
            ok: response.ok,
            bytes: body.byteLength
        };
    }, url);

    expect(result).toEqual({
        status: 200,
        ok: true,
        bytes: 0
    });
});

test("EMPTY-02: JSON parse failure and recovery", async ({
    page,
    context
}) => {
    const controller = createNetworkFaultController();

    controller.setFault(path, {
        type: "empty-body",
        times: 1
    });

    await installHttpMock(context, {
        mock: controller
    });

    await page.goto("/__health");

    const result = await page.evaluate(async url => {
        const first = await fetch(url);

        let errorName = null;

        try {
            await first.json();
        } catch (error) {
            errorName = error.name;
        }

        const second = await fetch(url);
        const data = await second.json();

        return {
            firstStatus: first.status,
            errorName,
            secondStatus: second.status,
            recovered: Array.isArray(data.results)
        };
    }, url);

    expect(result).toEqual({
        firstStatus: 200,
        errorName: "SyntaxError",
        secondStatus: 200,
        recovered: true
    });
});

test("EMPTY-03: unaffected endpoint remains available", async ({
    page,
    context
}) => {
    const controller = createNetworkFaultController();

    controller.setFault(path, {
        type: "empty-body"
    });

    await installHttpMock(context, {
        mock: controller
    });

    await page.goto("/__health");

    const result = await page.evaluate(async url => {
        const first = await fetch(url);

        const second = await fetch(
            url.replace("/discover/movie", "/discover/tv")
        );

        return {
            firstStatus: first.status,
            firstBody: await first.text(),
            secondStatus: second.status,
            validTv: Array.isArray(
                (await second.json()).results
            )
        };
    }, url);

    expect(result).toEqual({
        firstStatus: 200,
        firstBody: "",
        secondStatus: 200,
        validTv: true
    });
});

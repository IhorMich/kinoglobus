"use strict";

const {
    test,
    expect
} = require("../helpers/playwright-fixture.cjs");

const {
    installHttpMock
} = require("../helpers/playwright-http-mock.cjs");

const {
    API_KEY
} = require("../helpers/tmdb-http-mock.cjs");

const { AxeBuilder } = require("@axe-core/playwright");

test("QA-03 HOME accessibility WCAG A/AA", async ({
    page,
    context
}, testInfo) => {
    test.setTimeout(60000);

    await installHttpMock(context);

    await context.addInitScript(key => {
        if (location.origin === "http://127.0.0.1:4173") {
            localStorage.setItem(
                "tmdbKey",
                JSON.stringify(key)
            );
        }
    }, API_KEY);

    await page.goto("/", {
        waitUntil: "domcontentloaded"
    });

    await expect(
        page.locator("#kg-launch-splash")
    ).toHaveCount(0, {
        timeout: 15000
    });

    await expect(
        page.locator(".kg-main-content")
    ).toBeVisible();

    await page.evaluate(async () => {
        if (document.fonts) {
            await document.fonts.ready;
        }
    });

    const results = await new AxeBuilder({ page })
        .withTags([
            "wcag2a",
            "wcag2aa",
            "wcag21a",
            "wcag21aa",
            "wcag22a",
            "wcag22aa"
        ])
        .analyze();

    await testInfo.attach("axe-accessibility", {
        body: Buffer.from(
            JSON.stringify(results, null, 2)
        ),
        contentType: "application/json"
    });

    console.log("ACCESSIBILITY:", JSON.stringify({
        project: testInfo.project.name,
        passedRules: results.passes.length,
        violations: results.violations.length,
        incomplete: results.incomplete.length
    }));

    for (const violation of results.violations) {
        console.log("VIOLATION:", JSON.stringify({
            id: violation.id,
            impact: violation.impact,
            description: violation.description,
            help: violation.help,
            helpUrl: violation.helpUrl,
            nodes: violation.nodes.map(node => ({
                target: node.target,
                failureSummary: node.failureSummary
            }))
        }));
    }

    expect(
        results.violations,
        "Automated WCAG accessibility violations"
    ).toEqual([]);
});

'use strict';

const {expect} = require('@playwright/test');

function usesTestClock(page) {
    return page.context().browser().browserType().name() === 'webkit';
}

// Install before navigation so the page never mixes native and virtual timers.
async function prepareReelClock(page) {
    if (usesTestClock(page)) await page.clock.install();
}

async function spinAndSkip(page, startSpin, button) {
    const controlled = usesTestClock(page);
    if (controlled) {
        const now = await page.evaluate(() => Date.now());
        await page.clock.pauseAt(new Date(now + 1000));
    }
    try {
        await startSpin();
        // Keep the 4.6 s reel active while WebKit performs pointer hit testing.
        if (controlled) await page.clock.runFor(64);
        // Gold starts a smooth scroll. Vibe already places the button between
        // the fixed bars, so a second scroll there can move it under the pointer.
        await button.evaluate(node => {
            if (node.hasAttribute('data-gold-spin-skip')) {
                node.scrollIntoView({block: 'center', inline: 'nearest', behavior: 'instant'});
            }
        });
        await expect(button).toBeInViewport({ratio: 0.99});
        await button.click();
        if (controlled) {
            // A working skip must finish well before a natural spin can end.
            await page.clock.runFor(160);
            await expect(button).toBeHidden();
        }
    } finally {
        if (controlled) await page.clock.resume();
    }
}

module.exports = {prepareReelClock, spinAndSkip};

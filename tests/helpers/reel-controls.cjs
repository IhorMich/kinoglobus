'use strict';

// The page scrolls to the reel as it starts. On WebKit a stability wait
// during that scroll can outlast the skip button. Stop only the page scroll.
// Keep the animation, hit testing and the trusted pointer click intact.
async function skipActiveReel(button) {
    await button.evaluate(node => node.scrollIntoView({
        block: 'center', inline: 'nearest', behavior: 'instant'
    }));
    await button.click();
}

module.exports = {skipActiveReel};

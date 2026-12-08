"use strict";
const {test, expect} = require('../helpers/playwright-fixture.cjs');
const {installHttpMock, LOCAL_ORIGIN} = require('../helpers/playwright-http-mock.cjs');

test('FT-01.11 Country statistics and eras', async ({page, context}) => {
    test.setTimeout(180000);
    const errors = [];
    let checks = 0, fail = true, attempts = 0;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const pass = label => { checks++; console.log('PASS:', label); };
    page.on('pageerror', e => errors.push(e.message));
    const films = Array.from({length: 25}, (_, i) => ({
        id: 996001+i, title: 'Statistics fixture '+i,
        original_title: 'Statistics fixture '+i, adult:false,
        vote_average: i < 21 ? 7 : [6.49, 7.5, 0, 10][i-21],
        vote_count: 100, popularity: 100-i,
        release_date: i < 21 ? '1989-12-31' : ['1969-12-31','1990-01-01','2000-01-01',''][i-21],
        origin_country:['IT'], genre_ids:[], poster_path:null, overview:''
    }));
    await installHttpMock(context);
    await page.route('https://api.themoviedb.org/3/**', async route => {
        const u = new URL(route.request().url());
        if (u.pathname !== '/3/discover/movie' || u.searchParams.get('with_origin_country') !== 'IT') return route.fallback();
        const statistics = u.searchParams.get('sort_by') === 'vote_count.desc';
        if (statistics) { attempts++; await gate; }
        const n = Number(u.searchParams.get('page') || 1);
        const bad = statistics && fail;
        await route.fulfill({status:bad?503:200, contentType:'application/json', headers:{'access-control-allow-origin':'*'}, body:JSON.stringify(bad?{status_message:'Synthetic unavailable'}:{page:n,total_pages:2,total_results:25,results:films.slice((n-1)*20,n*20)})});
    });
    await page.addInitScript(origin => {
        if(location.origin !== origin) return;
        localStorage.setItem('tmdbKey', JSON.stringify('moven-test-key'));
        localStorage.setItem('watched', '[]');
        localStorage.setItem('visited', '{}');
        localStorage.setItem('kgBookmarks', '[]');
    }, LOCAL_ORIGIN);
    const response = await page.goto('/', {waitUntil:'domcontentloaded'});
    expect(response.status()).toBe(200);
    const journey = page.locator('#journey');
    const root = journey.locator('#kg-country-app');
    const detail = journey.locator('#kgc-passport-detail');
    const tile = section => root.locator(`[data-passport-section="${section}"]`);
    const bucket = key => detail.locator(`[data-passport-bucket="${key}"]`);
    const list = detail.locator('.kgc-stat-film');
    const grid = root.locator('#kg-country-films');
    const cards = grid.locator('article.kgc-filmcard');
    const ids = locator => locator.evaluateAll(nodes => nodes.map(n => Number(n.dataset.filmId)));
    await page.locator('body > nav.kg-bottom-nav [data-view="journey"]').click();
    await root.locator('.kgc-catalog-link[data-open-catalog="all"]').click();
    await root.locator('#kgc-catalog-search').fill('Италия');
    await root.locator('[data-catalog-country="IT"] [data-open-country="IT"]').click();
    await expect(root).toHaveAttribute('data-code','IT');
    await expect(root).toHaveAttribute('data-page','country');
    pass('Correct country passport');
    await tile('rating').click();
    await expect(detail.locator('[role="status"]')).toHaveText('Считаем весь каталог…');
    pass('Loading state');
    release();
    await expect(detail.locator('[data-statistics-retry]')).toBeVisible({timeout:30000});
    await expect(detail.locator('[role="status"]')).toHaveText('Не удалось рассчитать весь каталог. Повторите загрузку.');
    expect(attempts).toBeGreaterThan(0);
    pass('Statistics error and retry control');
    fail = false;
    await detail.locator('[data-statistics-retry]').click();
    await expect(detail.locator('.kgc-stat-number')).toHaveText('7,1',{timeout:30000});
    pass('Retry recovers complete average');
    await expect(detail.locator('.kgc-stat-summary .kgc-kicker')).toHaveText('Весь каталог страны · 25 фильмов');
    await expect(detail.locator('.kgc-stat-bar')).toHaveCount(10);
    for (const [key,count] of [[10,1],[9,0],[8,1],[7,21],[6,1],[5,0],[4,0],[3,0],[2,0],[1,0]]) await expect(bucket(key).locator('small')).toHaveText(String(count));
    pass('Exact rating distribution');
    await expect(detail.locator('.kgc-stat-summary')).toContainText('Без оценки: 1.');
    pass('Unrated film excluded from rating');
    await expect(list).toHaveCount(20);
    await detail.locator('[data-statistics-more]').click();
    await expect(list).toHaveCount(24);
    await expect(detail.locator('[data-statistics-more]')).toHaveCount(0);
    expect((await ids(list)).sort((a,b)=>a-b)).toEqual(films.filter(f=>f.vote_average>0).map(f=>f.id));
    pass('Statistics pagination and exact identities');
    await bucket(7).click();
    await expect(root).toBeVisible();
    await expect(grid.locator('.kgc-chip')).toHaveText('Рейтинг: 7 ★');
    await expect(cards).toHaveCount(20);
    expect(await ids(cards)).toEqual(films.slice(0,20).map(f=>f.id));
    await grid.locator('[data-load-more]').click();
    await expect(cards).toHaveCount(21);
    expect(await ids(cards)).toEqual(films.slice(0,21).map(f=>f.id));
    await expect(grid.locator('[data-load-more]')).toHaveCount(0);
    pass('Rating bucket opens exact paginated collection');
    await grid.locator('.kgc-collection-selection [data-country-filter="all"]').click();
    await expect(grid.locator('.kgc-chip')).toHaveCount(0);
    await expect(grid.locator('[data-catalog-page-note]')).toHaveText('Показано 20 из 25');
    pass('Reset rating filter');
    await grid.locator('[data-return-statistics]').click();
    await expect(detail.locator('.kgc-stat-number')).toHaveText('7,1');
    pass('Return to rating');
    await detail.locator('[data-passport-back]').click();
    await expect(tile('rating').locator('.kgc-passport-value')).toHaveText('7,1');
    await expect(tile('rating')).toBeFocused();
    pass('Rating passport value and focus');
    await tile('epochs').click();
    await expect(detail.locator('.kgc-stat-number')).toHaveText('1969 — 2000');
    pass('Complete release year range');
    expect(await detail.locator('.kgc-stat-bar').evaluateAll(nodes=>nodes.map(n=>n.dataset.passportBucket))).toEqual(['2000','1990','1980','1960']);
    for(const [key,count] of [[2000,1],[1990,1],[1980,21],[1960,1]]) await expect(bucket(key).locator('small')).toHaveText(String(count));
    pass('Exact decade distribution');
    await expect(detail.locator('.kgc-stat-summary')).toContainText('Без даты: 1.');
    pass('Undated film excluded from eras');
    await bucket(1980).click();
    await expect(grid.locator('.kgc-chip')).toHaveText('Эпоха: 1980–1989');
    await expect(cards).toHaveCount(20);
    await grid.locator('[data-load-more]').click();
    await expect(cards).toHaveCount(21);
    expect(await ids(cards)).toEqual(films.slice(0,21).map(f=>f.id));
    pass('Decade bucket opens exact collection');
    await grid.locator('[data-return-statistics]').click();
    await expect(detail.locator('.kgc-stat-number')).toHaveText('1969 — 2000');
    await detail.locator('[data-passport-back]').click();
    await expect(tile('epochs')).toBeFocused();
    await expect(tile('epochs').locator('.kgc-passport-value')).toHaveText('1969 — 2000');
    pass('Return to eras and passport');
    expect(errors).toEqual([]);
    pass('No JavaScript errors');
    console.log('CHECKS_PASSED:',checks);
    console.log('PAGE_ERRORS:',errors.length);
    console.log('FT_01_11_STATISTICS_PASS');
});

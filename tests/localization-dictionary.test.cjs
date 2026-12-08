
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
    defaultLocale, registeredLanguages, smokeCopy, loadLocale, expectedCopy
} = require("./helpers/interface-locale-contract.cjs");

// Independent expected text, not derived from
// the application dictionary under test.
const english = {
    "-е": "s",
    "{count} стран": "{count} countries",
    "{count} ч": "{count} h",
    "Вернуть стандартные настройки": "Restore default settings",
    "Вернуться к предыдущему фильму": "Back to the previous film",
    "Включено в настройках профиля": "Enabled in profile settings",
    "Возможны спойлеры": "Spoilers ahead",
    "Все": "All",
    "Все фильмы выбранной эпохи уже просмотрены. Выберите другую эпоху.": "You have already watched all films from this era. Choose another era.",
    "Вчера": "Yesterday",
    "Выбранные жанры, страны и десятилетия будут удалены. Персонализация будет выключена.": "Selected genres, countries, and decades will be cleared. Personalization will be turned off.",
    "Выбрано:": "Selected:",
    "Где смотреть": "Where to watch",
    "Данные сохранены на устройстве": "Data saved on this device",
    "Данные хранятся на устройстве": "Data is stored on this device",
    "До 1950": "Before 1950",
    "Дополнительно": "Additional options",
    "Жанры": "Genres",
    "Завтра": "Tomorrow",
    "Заметка содержит спойлеры": "This note contains spoilers",
    "Записей: {count}": "Entries: {count}",
    "Исследовать": "Explore",
    "История просмотров, избранное и остальные настройки не изменятся.": "Viewing history, favorites, and other settings will remain unchanged.",
    "На основе ваших предпочтений": "Based on your preferences",
    "Нажмите, чтобы раскрыть": "Tap to reveal",
    "Не выбраны": "None selected",
    "Не указана": "Not specified",
    "Ничего не найдено": "No results found",
    "Описание скрыто — возможны спойлеры": "Description hidden — spoilers ahead",
    "Отменить": "Undo",
    "Персонализация": "Personalization",
    "Персональные предпочтения": "Personal preferences",
    "Плитки": "Grid",
    "По популярности": "By popularity",
    "Поиск страны": "Search for a country",
    "Поиск страны...": "Search for a country...",
    "Поиск фильма": "Finding a film",
    "Проекты": "Projects",
    "Рекомендации для вас": "Recommendations for you",
    "Рецензии, заметки и описания эпизодов": "Reviews, notes, and episode descriptions",
    "США": "United States",
    "Сбросить предпочтения": "Reset preferences",
    "Сериалы для вас": "TV series for you",
    "Скрывать спойлеры": "Hide spoilers",
    "Скрыть описание": "Hide description",
    "Сначала введите ключ TMDB.": "Enter your TMDB key first.",
    "Сортировка": "Sort",
    "Список": "List",
    "Статистика": "Statistics",
    "Страна": "Country",
    "Также может понравиться": "You may also like",
    "Учитывать мои предпочтения": "Use my preferences"
};

const contracts = {
    ru: Object.fromEntries(
        Object.keys(english).map(key => [key, key])
    ),
    en: english
};

test("Russian remains the source language and each exact-copy contract is registered", () => {
    assert.equal(defaultLocale, "ru");
    for (const locale of Object.keys(contracts)) {
        assert.ok(Object.hasOwn(registeredLanguages, locale), `Missing registered language: ${locale}`);
    }
});

for (const [locale, nativeName] of Object.entries(registeredLanguages)) {
    test(`${locale}: registered locale boots and renders the shared interface sample`, () => {
        assert.equal(typeof nativeName, "string");
        assert.ok(nativeName.trim(), `Empty native name: ${locale}`);
        const runtime = loadLocale(JSON.stringify(locale));
        assert.equal(runtime.locale, locale);

        const region = new Intl.DisplayNames(locale, {type: "region"}).of("PL");
        for (const source of Object.values(smokeCopy)) {
            const values = {region};
            assert.equal(runtime.render(source, values), expectedCopy(locale, source, values), source);
        }

        assert.equal(runtime.render("Контрольная фраза {count} без перевода", {count: 7}),
            "Контрольная фраза 7 без перевода");
    });
}

for (const [locale, expected] of Object.entries(contracts)) {
    const runtime = loadLocale(JSON.stringify(locale));

    for (const [source, translated] of Object.entries(expected)) {
        test(`${locale}: ${source}`, () => {
            const values = {count: 7};

            assert.equal(
                runtime.locale,
                locale
            );

            if (locale !== "ru") {
                assert.equal(
                    Object.hasOwn(
                        runtime.dictionaries[locale],
                        source
                    ),
                    true
                );
            }

            const expectedText = translated.replace(
                /\{(\w+)\}/g,
                (match, key) =>
                    Object.hasOwn(values, key)
                        ? String(values[key]) : match
            );

            assert.equal(
                runtime.render(source, values),
                expectedText
            );
        });
    }
}

test("Unknown, malformed and absent preferences safely fall back to Russian", () => {
    for (const value of [JSON.stringify("unsupported-test-locale"), "{", null]) {
        const runtime = loadLocale(value);
        assert.equal(runtime.locale, "ru");
        assert.equal(runtime.render("Исследовать", {}), "Исследовать");
    }
});

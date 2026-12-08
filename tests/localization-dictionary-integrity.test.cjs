"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {interfaceScriptFiles} = require("../scripts/interface-script-files.cjs");
const {defaultLocale, registeredLanguages, loadLocale} = require("./helpers/interface-locale-contract.cjs");
const {readDictionary, collectSourceKeys, auditTranslations} = require("./helpers/interface-dictionary-audit.cjs");

const root = path.resolve(__dirname, "..");

test("FT-09.04.11 Registered dictionaries cover source keys and preserve all named placeholders", () => {
    const dictionaries = new Map();
    for (const filename of interfaceScriptFiles(root)) {
        if (filename === "interface-i18n.js") continue;
        const dictionary = readDictionary(fs.readFileSync(path.join(root, filename), "utf8"), filename);
        assert.ok(!dictionaries.has(dictionary.locale), `Dictionary registered more than once: ${dictionary.locale}`);
        dictionaries.set(dictionary.locale, dictionary);
    }

    const required = collectSourceKeys(root);
    const sourceCount = required.size;
    const reference = dictionaries.get("en");
    assert.ok(reference, "The English reference dictionary must be loaded");
    for (const [key, {location}] of reference.entries) {
        if (!required.has(key)) required.set(key, location);
    }
    const translatedLocales = Object.keys(registeredLanguages).filter(locale => locale !== defaultLocale);
    const issues = auditTranslations(dictionaries, required, translatedLocales);
    assert.deepEqual(issues, [], `\n${issues.join("\n")}`);
    const loaded = loadLocale().dictionaries;
    for (const [locale, {entries}] of dictionaries) {
        const expected = Object.fromEntries([...entries].map(([key, {value}]) => [key, value]));
        assert.deepEqual({...loaded[locale]}, expected, `Loaded dictionary differs from source: ${locale}`);
    }
    console.log(`FT-09.04.11 source keys: ${sourceCount}; required keys: ${required.size}; dictionaries: ${translatedLocales.join(", ")}`);
});

test("FT-09.04.11 Duplicate, missing and malformed translations are reported", () => {
    const dictionary = readDictionary(`window.KGInterfaceDictionaries["pl-PL"] = Object.freeze({
        "Рейтинг: {rating} из {total}": "Ocena: {rating} z {total}",
        "Рейтинг: {rating} из {total}": "Ocena: {count}",
        "Просмотрено": "",
        "Статус": null
    });`, "fixture.js");
    const required = new Map([["Настройки", "index.html:1"]]);
    const issues = auditTranslations(new Map([[dictionary.locale, dictionary]]), required, ["pl-PL", "fr"]);
    assert.deepEqual(issues, [
        'fixture.js:3: duplicate key "Рейтинг: {rating} из {total}" (first at fixture.js:2)',
        'fixture.js:3: placeholders for "Рейтинг: {rating} из {total}": expected [rating,total], got [count]',
        'fixture.js:4: empty or invalid entry "Просмотрено"',
        'fixture.js:5: empty or invalid entry "Статус"',
        'pl-PL: missing "Настройки" (required at index.html:1)',
        'Missing dictionary: fr'
    ]);
});

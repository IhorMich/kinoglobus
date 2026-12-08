"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const {interfaceScriptFiles} = require("../../scripts/interface-script-files.cjs");

const root = path.resolve(__dirname, "../..");
const scriptNames = interfaceScriptFiles(root);
assert.ok(scriptNames.includes("interface-i18n.js"), "index.html must load the interface engine");

const scripts = scriptNames.map(filename => new vm.Script(
    fs.readFileSync(path.join(root, filename), "utf8"), {filename}
));

const smokeCopy = Object.freeze({
    settings: "Настройки",
    back: "Назад",
    language: "Язык и региональные стандарты",
    regionNote: "Регион для блока «Где смотреть»: {region}.",
    home: "Новинки в качестве",
    collections: "Подборки",
    movieCollections: "Тематические коллекции",
    tvTab: "Сериалы",
    tvHome: "Топ лучших сериалов",
    tvCollections: "Тематические коллекции сериалов",
    search: "Поиск",
    closeSearch: "Закрыть поиск"
});

function loadLocale(storedValue = null) {
    const context = vm.createContext({
        window: {},
        document: {documentElement: {}},
        localStorage: {
            getItem(key) {
                return key === "kgInterfaceLanguage" ? storedValue : null;
            }
        }
    });
    for (const script of scripts) script.runInContext(context, {timeout: 5000});

    return {
        locale: context.document.documentElement.lang,
        languages: vm.runInContext("({...interfaceLanguages})", context),
        dictionaries: context.window.KGInterfaceDictionaries ?? {},
        render: vm.runInContext("uiText", context)
    };
}

const defaultInterface = loadLocale();
const registeredLanguages = Object.freeze({...defaultInterface.languages});
assert.ok(Object.hasOwn(registeredLanguages, defaultInterface.locale), "The fallback locale must be registered");

function expectedCopy(locale, source, values = {}) {
    let template = source;
    if (locale !== defaultInterface.locale) {
        const dictionary = defaultInterface.dictionaries[locale];
        assert.ok(dictionary && Object.hasOwn(dictionary, source),
            `Missing smoke-test translation for ${locale}: ${source}`);
        template = dictionary[source];
        assert.ok(typeof template === "string" && template.trim(),
            `Empty or invalid smoke-test translation for ${locale}: ${source}`);
    }

    return template.replace(/\{(\w+)\}/g, (token, key) =>
        Object.hasOwn(values, key) ? String(values[key]) : token);
}

module.exports = {
    defaultLocale: defaultInterface.locale,
    registeredLanguages,
    smokeCopy,
    loadLocale,
    expectedCopy
};

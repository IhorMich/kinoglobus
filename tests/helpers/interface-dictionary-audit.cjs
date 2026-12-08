"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {parse: parseJavaScript} = require("@babel/parser");
const {parse: parseHtml} = require("angular-html-parser");
const {interfaceScriptFiles} = require("../../scripts/interface-script-files.cjs");

const localizedAttributes = new Set(["aria-label", "title", "placeholder", "alt", "label"]);
const russianText = /[А-Яа-яЁё]/u;
const interpolation = "__MOVEN_DYNAMIC_HTML__";

function walkJavaScript(node, visit) {
    visit(node);
    for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
            if (child?.type) walkJavaScript(child, visit);
        }
    }
}

function namedProperty(member) {
    if (member?.type !== "MemberExpression") return undefined;
    return member.computed ? member.property.value : member.property.name;
}

function readDictionary(content, filename) {
    const statements = parseJavaScript(content, {sourceFilename: filename}).program.body;
    const assignments = statements.map(statement => statement.expression).filter(expression =>
        expression?.type === "AssignmentExpression" &&
        expression.operator === "=" &&
        namedProperty(expression.left.object) === "KGInterfaceDictionaries" &&
        expression.left.object.object.name === "window"
    );
    assert.equal(assignments.length, 1, `${filename}: expected one interface dictionary assignment`);
    const [assignment] = assignments;
    const locale = namedProperty(assignment.left);
    const call = assignment.right;
    const object = call.arguments?.[0];
    assert.ok(typeof locale === "string" && call.type === "CallExpression" &&
        call.callee.object?.name === "Object" && namedProperty(call.callee) === "freeze" &&
        call.arguments.length === 1 && object.type === "ObjectExpression",
    `${filename}: expected a named, frozen object literal`);

    const entries = new Map();
    const issues = [];
    for (const property of object.properties) {
        const location = `${filename}:${property.loc.start.line}`;
        assert.ok(property.type === "ObjectProperty" && !property.computed && !property.shorthand &&
            property.key.type === "StringLiteral", `${location}: expected a quoted dictionary key`);
        const key = property.key.value;
        const previous = entries.get(key);
        if (previous) issues.push(`${location}: duplicate key ${JSON.stringify(key)} (first at ${previous.location})`);
        entries.set(key, {value: property.value.type === "StringLiteral" ? property.value.value : undefined, location});
    }
    return {locale, entries, issues};
}

function possibleStrings(node) {
    if (node?.type === "StringLiteral") return [node.value];
    if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return [node.quasis[0].value.cooked];
    if (node?.type === "ConditionalExpression") return [
        ...possibleStrings(node.consequent), ...possibleStrings(node.alternate)
    ];
    if (node?.type === "LogicalExpression") return [...possibleStrings(node.left), ...possibleStrings(node.right)];
    return [];
}

function noteSource(sources, text, location) {
    if (text && russianText.test(text) && !text.includes(interpolation) && !sources.has(text)) {
        sources.set(text, location);
    }
}

function noteMarkup(node, filename, startLine, sources) {
    const location = `${filename}:${startLine + node.sourceSpan.start.line}`;
    if (node.kind === "text") {
        noteSource(sources, node.value.trim().replace(/\s+/g, " "), location);
        return;
    }
    if (node.kind !== "element" || ["script", "style", "template"].includes(node.name)) return;

    for (const {name, value} of node.attrs) {
        if (localizedAttributes.has(name)) noteSource(sources, value, location);
    }
    if (!node.attrs.some(attribute => attribute.name === "data-interface-native-name")) {
        for (const child of node.children) noteMarkup(child, filename, startLine, sources);
    }
}

function noteJavaScript(content, filename, startLine, sources) {
    const ast = parseJavaScript(content, {sourceFilename: filename, startLine});
    const translators = new Set(["uiText"]);
    const localizedRoots = new Set();

    walkJavaScript(ast, node => {
        const declared = node.type === "FunctionDeclaration" ? node : node.init;
        if (["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(declared?.type)) {
            const name = node.id?.name;
            const keyParam = declared.params[0]?.name;
            if (name && keyParam) {
                walkJavaScript(declared.body, call => {
                    if (call.type === "CallExpression" && call.callee.name === "uiText" &&
                        call.arguments[0]?.name === keyParam) translators.add(name);
                });
            }
        }
        if (node.type === "CallExpression" && node.callee.name === "localizeInterfaceMarkup" &&
            node.arguments[0]?.type === "Identifier") localizedRoots.add(node.arguments[0].name);
    });

    walkJavaScript(ast, node => {
        if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
            const name = node.callee.name;
            const args = translators.has(name) ? node.arguments.slice(0, 1) :
                name === "uiCountText" ? node.arguments.slice(1, 4) : [];
            for (const arg of args) {
                for (const text of possibleStrings(arg)) noteSource(sources, text, `${filename}:${arg.loc.start.line}`);
            }
        }
        if (node.type === "AssignmentExpression" && node.operator === "=" &&
            namedProperty(node.left) === "innerHTML" && localizedRoots.has(node.left.object.name)) {
            const value = node.right;
            const markup = value.type === "TemplateLiteral" ?
                value.quasis.map(part => part.value.cooked).join(interpolation) :
                value.type === "StringLiteral" ? value.value : null;
            if (markup) {
                const {rootNodes} = parseHtml(markup);
                for (const child of rootNodes) noteMarkup(child, filename, value.loc.start.line, sources);
            }
        }
    });
}

function collectSourceKeys(root) {
    const sources = new Map();
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const {rootNodes} = parseHtml(html);
    const dictionaries = new Set(interfaceScriptFiles(root));
    const loadedScripts = new Set();
    function visit(node) {
        if (node.kind !== "element") return;
        if (node.name === "body") {
            for (const child of node.children) {
                if (["header", "main"].includes(child.name)) noteMarkup(child, "index.html", 1, sources);
            }
        }
        if (node.name === "script") {
            const src = node.attrs.find(attribute => attribute.name === "src")?.value;
            const type = node.attrs.find(attribute => attribute.name === "type")?.value;
            if (type && !["module", "text/javascript", "application/javascript"].includes(type)) return;
            if (src) {
                const filename = src.split("?")[0].replace(/^\.\//, "");
                if (/^[\w-]+\.js$/.test(filename) && !dictionaries.has(filename) && !loadedScripts.has(filename)) {
                    loadedScripts.add(filename);
                    noteJavaScript(fs.readFileSync(path.join(root, filename), "utf8"), filename, 1, sources);
                }
            } else {
                for (const child of node.children) {
                    if (child.kind === "text") noteJavaScript(child.value, "index.html", child.sourceSpan.start.line + 1, sources);
                }
            }
        }
        for (const child of node.children) visit(child);
    }
    for (const node of rootNodes) visit(node);
    return sources;
}

function placeholderNames(text) {
    return Array.from(text.matchAll(/\{(\w+)\}/g), ([, name]) => name).sort();
}

function auditTranslations(dictionaries, requiredKeys, locales) {
    const issues = [];
    for (const dictionary of dictionaries.values()) {
        const {locale, entries} = dictionary;
        issues.push(...dictionary.issues);
        if (!locales.includes(locale)) issues.push(`Unregistered dictionary: ${locale}`);
        for (const [key, {value, location}] of entries) {
            if (!key.trim() || typeof value !== "string" || !value.trim()) {
                issues.push(`${location}: empty or invalid entry ${JSON.stringify(key)}`);
                continue;
            }
            const expected = placeholderNames(key);
            const actual = placeholderNames(value);
            if (expected.join(",") !== actual.join(",")) {
                issues.push(`${location}: placeholders for ${JSON.stringify(key)}: expected [${expected}], got [${actual}]`);
            }
        }
    }
    for (const locale of locales) {
        const dictionary = dictionaries.get(locale);
        if (!dictionary) {
            issues.push(`Missing dictionary: ${locale}`);
            continue;
        }
        for (const [key, source] of requiredKeys) {
            if (!dictionary.entries.has(key)) issues.push(`${locale}: missing ${JSON.stringify(key)} (required at ${source})`);
        }
    }
    return issues;
}

module.exports = {readDictionary, collectSourceKeys, auditTranslations};

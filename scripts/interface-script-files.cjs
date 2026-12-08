"use strict";

const fs = require("node:fs");
const path = require("node:path");

function interfaceScriptFiles(root) {
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8")
        .replace(/<!--[\s\S]*?-->/g, "");
    // Only top-level interface scripts declared in the application entry point.
    const scripts = /<script\b[^>]*?\ssrc\s*=\s*(["'])(?:\.\/)?(interface-(?:i18n|[a-z]{2,3}(?:-[a-z0-9]{2,8})*)\.js)(?:\?[^"']*)?\1[^>]*>/gi;
    return Array.from(html.matchAll(scripts), ([, , filename]) => filename);
}

module.exports = {interfaceScriptFiles};

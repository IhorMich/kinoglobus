"use strict";

const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const source = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "..",
    "home-recommendations-controller.js"
  ),
  "utf8"
);

const startMarker =
  "const recommendationCacheV2 = (() => {";

const endMarker =
  "const recommendationAccumulation = (() => {";

const start = source.indexOf(startMarker);
const end = source.indexOf(endMarker);

assert.ok(start >= 0);
assert.ok(end > start);

assert.equal(
  source.indexOf(startMarker, start + startMarker.length),
  -1
);

assert.equal(
  source.indexOf(endMarker, end + endMarker.length),
  -1
);

const block = source.slice(start, end).trim();

assert.ok(block.endsWith("})();"));

const cache = new Function(
  '"use strict";\n' +
  block +
  "\nreturn recommendationCacheV2;"
)();

assert.ok(Object.isFrozen(cache));

assert.deepEqual(
  Object.keys(cache).sort(),
  [
    "VERSION",
    "TTL",
    "cacheKey",
    "validate",
    "validPagination",
    "read",
    "write"
  ].sort()
);

module.exports = cache;

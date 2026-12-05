const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const project = path.join(__dirname, "..");
const lab = path.join(__dirname, "fixtures", "recommendations");

const original = fs.readFileSync(
  path.join(lab, "controller-before-availability.js"), "utf8"
);

const candidate = fs.readFileSync(
  path.join(project, "home-recommendations-controller.js"), "utf8"
);

const engineSource = fs.readFileSync(
  path.join(project, "personal-recommendations.js"), "utf8"
);

const options = {
  genres: [28, 12, 35, 18, 37],
  countries: ["IT", "US", "FR"],
  decades: [1960, 1970, 1980]
};

const window = {
  KGPersonalPreferences: {
    getOptions: () => options
  }
};

const sandbox = vm.createContext({window});
vm.runInContext(engineSource, sandbox);

function extract(source, name) {
  const start = source.indexOf(`    function ${name}(`);

  assert.ok(start >= 0, `Missing ${name}`);

  const end = source.indexOf("\n    }", start);

  assert.ok(end >= 0, `Missing end of ${name}`);

  return source.slice(start, end + 6);
}

function load(source, mediaType, patched) {
  const functions = [
    ...(patched
      ? [extract(source, "canSearchPartial")]
      : []),
    extract(source, "buildUIState"),
    extract(source, "continuationPlan")
  ].join("\n");

  return vm.runInContext(`
    (() => {
      const mediaType = ${JSON.stringify(mediaType)};

      function exactComplete(entry) {
        return entry.exactPagination?.exhausted === true &&
          entry.exactPagination.failed === 0 &&
          entry.exactPendingItems.length === 0;
      }

      ${functions}

      return {buildUIState, continuationPlan};
    })()
  `, sandbox);
}

const complete = {
  key: "test-context",
  items: [],
  partialItems: [],
  exactPagination: {
    exhausted: true,
    failed: 0,
    state: []
  },
  partialPagination: null,
  exactPendingItems: [],
  partialPendingItems: []
};

const preferences = (
  genres = [],
  countries = [],
  decades = [],
  enabled = true
) => ({enabled, genres, countries, decades});

const cases = [
  ["One genre", preferences([37]), false],
  ["Several genres", preferences([37, 35]), false],
  ["One country", preferences([], ["IT"]), false],
  ["Several countries", preferences([], ["IT", "US"]), false],
  ["One decade", preferences([], [], [1960]), false],
  ["Genre and country", preferences([37], ["IT"]), true],
  ["Genre and decade", preferences([37], [], [1960]), true],
  ["Country and decade", preferences([], ["IT"], [1960]), true],
  ["Three groups", preferences([37], ["IT"], [1960]), true],
  ["All genres and country", preferences(options.genres, ["IT"]), false],
  ["All countries and genre", preferences([37], options.countries), false],
  ["Disabled", preferences([37], ["IT"], [], false), false],
  ["Empty preferences", preferences(), false]
];

let passed = 0;

function check(label, fn) {
  fn();
  passed++;
  console.log("PASS:", label);
}

for (const type of ["movie", "tv"]) {
  const old = load(original, type, false);
  const api = load(candidate, type, true);

  const single = preferences([37]);

  check(`${type}: original incorrect button reproduced`, () => {
    assert.equal(
      old.buildUIState(complete, [], single).nextAction,
      "start-partial"
    );
  });

  check(`${type}: original incorrect continuation reproduced`, () => {
    assert.ok(old.continuationPlan(complete, "partial", single));
  });

  for (const [label, prefs, expected] of cases) {
    check(`${type}: ${label} / button`, () => {
      assert.equal(
        api.buildUIState(complete, [], prefs).nextAction,
        expected ? "start-partial" : null
      );
    });

    check(`${type}: ${label} / continuation`, () => {
      assert.equal(
        Boolean(api.continuationPlan(complete, "partial", prefs)),
        expected
      );
    });
  }

  const unfinished = {
    ...complete,
    exactPagination: {
      exhausted: false,
      failed: 0,
      state: []
    }
  };

  check(`${type}: exact continuation preserved`, () => {
    assert.equal(
      api.buildUIState(unfinished, [], single).nextAction,
      "exact"
    );

    assert.ok(api.continuationPlan(unfinished, "exact", single));
  });

  check(`${type}: premature partial blocked`, () => {
    assert.equal(
      api.continuationPlan(
        unfinished, "partial", preferences([37], ["IT"])
      ),
      null
    );
  });

  const started = {
    ...complete,
    partialPagination: {
      exhausted: false,
      failed: 0,
      state: []
    }
  };

  check(`${type}: valid partial continuation preserved`, () => {
    const prefs = preferences([37], ["IT"]);

    assert.equal(
      api.buildUIState(started, [], prefs).nextAction,
      "partial"
    );

    assert.ok(api.continuationPlan(started, "partial", prefs));
  });

  check(`${type}: completed partial search has no action`, () => {
    const finished = {
      ...started,
      partialPagination: {
        exhausted: true,
        failed: 0,
        state: []
      }
    };

    const prefs = preferences([37], ["IT"]);

    assert.equal(
      api.buildUIState(finished, [], prefs).nextAction,
      null
    );

    assert.equal(
      api.continuationPlan(finished, "partial", prefs),
      null
    );
  });
}

assert.equal(passed, 64);

console.log("CHECKS:", `${passed}/64`);
console.log("FAIL: 0");

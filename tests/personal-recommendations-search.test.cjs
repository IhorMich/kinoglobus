"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const availableOptions = {
  genres: [
    28,12,16,35,80,99,18,10751,14,36,
    27,10402,9648,10749,878,10770,
    53,10752,37
  ],
  countries: [
    "IT","US","FR","ES","DE","GB",
    "JP","CA","SU","YU","DD"
  ],
  decades: [
    0,1950,1960,1970,1980,
    1990,2000,2010,2020
  ]
};

const window = {
  KGPersonalPreferences: {
    getOptions: () => availableOptions
  }
};

vm.runInNewContext(
  fs.readFileSync(
    path.join(
      __dirname,
      "..",
      "personal-recommendations.js"
    ),
    "utf8"
  ),
  {window, DOMException}
);

const engine = window.KGPersonalRecommendations;

assert.ok(engine);
assert.ok(Object.isFrozen(engine));

const today = "2026-12-03";

const plain = value =>
  JSON.parse(JSON.stringify(value));

let passed = 0;

function check(label, fn) {
  fn();
  passed++;
  console.log("PASS:", label);
}

function prefs(overrides = {}) {
  return {
    enabled: true,
    genres: [37,18],
    countries: ["IT","ES"],
    decades: [1960,2020],
    ...overrides
  };
}

function item(id, overrides = {}) {
  return {
    id,
    genre_ids: [37],
    origin_country: ["IT"],
    production_countries: [
      {iso_3166_1:"IT"}
    ],
    release_date: "1965-01-01",
    first_air_date: "1965-01-01",
    vote_average: 8,
    vote_count: 500,
    popularity: 50,
    adult: false,
    ...overrides
  };
}

function ids(items) {
  return plain(items.map(x => x.id));
}

function queries(preferences,type,mode) {
  return plain(engine.buildQueries(
    preferences,type,today,undefined,mode
  ));
}

function groups(query,dateField) {
  const p = query.params;

  return [
    Boolean(p.with_genres),
    Boolean(p.with_origin_country),
    Boolean(p[dateField+".gte"])
  ].filter(Boolean).length;
}

async function main() {

  console.log("=== TV GENRE NORMALIZATION ===");

  check("Action and adventure share TV genre", () =>
    assert.deepEqual(
      plain(engine.selectedGenres([28,12],"tv")),
      [10759]
    )
  );

  check("Fantasy and science fiction share TV genre", () =>
    assert.deepEqual(
      plain(engine.selectedGenres([14,878],"tv")),
      [10765]
    )
  );

  check("War maps to TV war and politics", () =>
    assert.deepEqual(
      plain(engine.selectedGenres([10752],"tv")),
      [10768]
    )
  );

  check("Western remains unchanged for TV", () =>
    assert.deepEqual(
      plain(engine.selectedGenres([37],"tv")),
      [37]
    )
  );

  check("Unsupported movie genres excluded for TV", () =>
    assert.deepEqual(
      plain(engine.selectedGenres([27,36],"tv")),
      []
    )
  );

  check("Movie genres remain unchanged", () =>
    assert.deepEqual(
      plain(engine.selectedGenres([28,12,878],"movie")),
      [28,12,878]
    )
  );

  for (const type of ["movie","tv"]) {

    console.log("=== MEDIA:", type, "===");

    const p = prefs();

    const dateField = type === "tv"
      ? "first_air_date"
      : "primary_release_date";

    const itemDate = type === "tv"
      ? "first_air_date"
      : "release_date";

    const minVotes = type === "tv" ? 20 : 30;

    const match = candidate =>
      engine.evaluatePreferences(
        candidate,p,type
      ).matchType;

    check(type+": All three groups match", () =>
      assert.equal(match(item(1)),"exact")
    );

    check(type+": OR within genre group", () =>
      assert.equal(
        match(item(2,{genre_ids:[18]})),
        "exact"
      )
    );

    check(type+": OR within country group", () =>
      assert.equal(
        match(item(3,{
          production_countries:[
            {iso_3166_1:"ES"}
          ]
        })),
        "exact"
      )
    );

    check(type+": OR within decade group", () =>
      assert.equal(
        match(item(4,{
          [itemDate]:"2024-01-01"
        })),
        "exact"
      )
    );

    check(type+": Wrong country is partial", () =>
      assert.equal(
        match(item(5,{
          production_countries:[
            {iso_3166_1:"US"}
          ]
        })),
        "partial"
      )
    );

    check(type+": Wrong genre is partial", () =>
      assert.equal(
        match(item(6,{genre_ids:[35]})),
        "partial"
      )
    );

    check(type+": Wrong decade is partial", () =>
      assert.equal(
        match(item(7,{
          [itemDate]:"1985-01-01"
        })),
        "partial"
      )
    );

    check(type+": No matching groups rejected", () =>
      assert.equal(
        match(item(8,{
          genre_ids:[35],
          production_countries:[
            {iso_3166_1:"US"}
          ],
          [itemDate]:"1985-01-01"
        })),
        "none"
      )
    );

    check(type+": Production country has priority", () =>
      assert.equal(
        match(item(9,{
          origin_country:["IT"],
          production_countries:[
            {iso_3166_1:"US"}
          ]
        })),
        "partial"
      )
    );

    check(type+": Missing group is unrestricted", () =>
      assert.equal(
        engine.evaluatePreferences(
          item(10,{
            production_countries:[
              {iso_3166_1:"US"}
            ]
          }),
          prefs({countries:[]}),
          type
        ).matchType,
        "exact"
      )
    );

    check(type+": All countries selected are neutral", () =>
      assert.deepEqual(
        plain(engine.buildPreferenceProfile(
          prefs({
            countries:availableOptions.countries
          }),
          type
        ).effective.countries),
        []
      )
    );

    check(type+": Disabled personalization inactive", () =>
      assert.equal(
        engine.evaluatePreferences(
          item(11),
          prefs({enabled:false}),
          type
        ).active,
        false
      )
    );

    const exact = queries(p,type,"exact");
    const partial = queries(p,type,"partial");
    const legacy = queries(p,type,"legacy");

    check(type+": Two exact decade queries", () =>
      assert.equal(exact.length,2)
    );

    check(type+": All exact queries contain three groups", () =>
      assert.ok(exact.every(
        q => groups(q,dateField) === 3
      ))
    );

    check(type+": Exact genre OR parameter", () =>
      assert.ok(exact.every(
        q => q.params.with_genres === "37|18"
      ))
    );

    check(type+": Exact country OR parameter", () =>
      assert.ok(exact.every(
        q => q.params.with_origin_country === "IT|ES"
      ))
    );

    check(type+": Separate decade boundaries", () =>
      assert.deepEqual(
        exact.map(q => [
          q.params[dateField+".gte"],
          q.params[dateField+".lte"]
        ]),
        [
          ["1960-01-01","1969-12-31"],
          ["2020-01-01",today]
        ]
      )
    );

    check(type+": Correct endpoint and base parameters", () =>
      assert.ok(exact.every(q =>
        q.endpoint === "discover/"+type &&
        q.params.page === 1 &&
        q.params.include_adult === "false" &&
        q.params.sort_by === "popularity.desc" &&
        q.params["vote_average.gte"] === 6.5 &&
        q.params["vote_count.gte"] === minVotes
      ))
    );

    check(type+": Media-specific date fields", () => {
      const wrong = type === "tv"
        ? "primary_release_date"
        : "first_air_date";

      assert.ok(exact.every(q =>
        !Object.hasOwn(q.params,wrong+".gte") &&
        !Object.hasOwn(q.params,wrong+".lte")
      ));
    });

    check(type+": Nine proper-subset partial queries", () =>
      assert.equal(partial.length,9)
    );

    check(type+": No exact or unrestricted partial query", () =>
      assert.ok(partial.every(q =>
        groups(q,dateField) >= 1 &&
        groups(q,dateField) <= 2
      ))
    );

    check(type+": Legacy contains exact and partial queries", () =>
      assert.deepEqual(
        legacy.map(q => JSON.stringify(q)).sort(),
        [...exact,...partial]
          .map(q => JSON.stringify(q)).sort()
      )
    );

    check(type+": Single group has no partial query", () =>
      assert.deepEqual(
        queries(
          prefs({countries:[],decades:[]}),
          type,"partial"
        ),
        []
      )
    );

    check(type+": Disabled profile generates no queries", () =>
      assert.deepEqual(
        queries(
          prefs({enabled:false}),
          type,"exact"
        ),
        []
      )
    );

    check(type+": Unknown match mode rejected", () =>
      assert.throws(
        () => queries(p,type,"invalid"),
        /Unknown recommendation match mode/
      )
    );

    check(type+": Historical decade boundary", () => {
      const result = queries(
        prefs({
          genres:[],
          countries:[],
          decades:[0]
        }),
        type,"exact"
      );

      assert.equal(result.length,1);
      assert.equal(
        result[0].params[dateField+".gte"],
        "0001-01-01"
      );
      assert.equal(
        result[0].params[dateField+".lte"],
        "1949-12-31"
      );
    });

    const broad = prefs({
      decades:[1950,1960,1970,1980,1990]
    });

    const limited = queries(
      broad,type,"partial"
    );

    check(type+": Search query budget is twelve", () =>
      assert.equal(limited.length,12)
    );

    check(type+": Search queries contain no duplicates", () =>
      assert.equal(
        new Set(
          limited.map(q => JSON.stringify(q))
        ).size,
        limited.length
      )
    );

    check(type+": Rating and vote minimum accepted", () =>
      assert.equal(
        engine.filterCandidates([
          item(20,{
            vote_average:6.5,
            vote_count:minVotes
          })
        ],type,{today}).accepted,
        1
      )
    );

    check(type+": Rating below minimum rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(21,{vote_average:6.49})
        ],type,{today}).rejected.lowRating,
        1
      )
    );

    check(type+": Rating above ten rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(22,{vote_average:10.01})
        ],type,{today}).rejected.lowRating,
        1
      )
    );

    check(type+": Votes below minimum rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(23,{vote_count:minVotes-1})
        ],type,{today}).rejected.lowVotes,
        1
      )
    );

    check(type+": Fractional vote count rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(24,{vote_count:minVotes+0.5})
        ],type,{today}).rejected.lowVotes,
        1
      )
    );

    check(type+": Current release date accepted", () =>
      assert.equal(
        engine.filterCandidates([
          item(25,{[itemDate]:today})
        ],type,{today}).accepted,
        1
      )
    );

    check(type+": Future release rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(26,{[itemDate]:"2026-12-04"})
        ],type,{today}).rejected.future,
        1
      )
    );

    check(type+": Invalid calendar date rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(27,{[itemDate]:"2025-02-29"})
        ],type,{today}).rejected.invalidDate,
        1
      )
    );

    check(type+": Adult candidate rejected", () =>
      assert.equal(
        engine.filterCandidates([
          item(28,{adult:true})
        ],type,{today}).rejected.restricted,
        1
      )
    );

    const candidates = [
      item(101),
      item(102,{
        [itemDate]:"1985-01-01"
      }),
      item(103,{
        production_countries:[
          {iso_3166_1:"US"}
        ],
        [itemDate]:"1985-01-01",
        vote_average:10,
        vote_count:100000,
        popularity:500
      }),
      item(104,{
        genre_ids:[35],
        production_countries:[
          {iso_3166_1:"US"}
        ],
        [itemDate]:"1985-01-01"
      })
    ];

    const request = async (endpoint,params) => ({
      page:params.page,
      total_pages:1,
      results:candidates
    });

    const common = {
      today,
      availableOptions,
      request,
      pagination:true,
      diversity:false
    };

    const exactResult =
      await engine.getRecommendations(
        p,type,{
          ...common,
          matchMode:"exact"
        }
      );

    check(type+": Exact loader excludes all partial candidates", () =>
      assert.deepEqual(
        ids(exactResult.items),
        [101]
      )
    );

    const partialResult =
      await engine.getRecommendations(
        p,type,{
          ...common,
          matchMode:"partial",
          diversity:true
        }
      );

    check(type+": Partial loader excludes exact and unmatched", () =>
      assert.deepEqual(
        ids(partialResult.items).sort((a,b)=>a-b),
        [102,103]
      )
    );

    check(type+": Partial similarity outranks popularity", () =>
      assert.deepEqual(
        ids(partialResult.items),
        [102,103]
      )
    );

    check(type+": Partial diversity cannot disrupt similarity order", () =>
      assert.equal(
        partialResult.stats.diversity.enabled,
        false
      )
    );

    console.log("=== DISCOVERY CONCURRENCY:",type,"===");

    let active = 0;
    let peak = 0;
    let requests = 0;

    const concurrent =
      await engine.fetchCandidates(
        broad,type,{
          today,
          matchMode:"partial",
          pagination:true,
          request:async(endpoint,params)=>{
            active++;
            requests++;
            peak = Math.max(peak,active);

            await new Promise(
              resolve => setTimeout(resolve,2)
            );

            active--;

            return {
              page:params.page,
              total_pages:1,
              results:[item(201)]
            };
          }
        }
      );

    check(type+": Actual discovery requests limited to twelve", () =>
      assert.equal(requests,12)
    );

    check(type+": Discovery concurrency limited to four", () =>
      assert.equal(peak,4)
    );

    check(type+": Duplicate discovery identities removed", () =>
      assert.deepEqual(ids(concurrent.items),[201])
    );

    check(type+": Duplicate discovery statistics correct", () =>
      assert.equal(concurrent.duplicates,11)
    );

    console.log("=== PAGE LIMIT:",type,"===");

    const single = prefs({
      countries:[],
      decades:[]
    });

    const first = await engine.fetchCandidates(
      single,type,{
        today,
        matchMode:"exact",
        pagination:true,
        request:async(endpoint,params)=>({
          page:params.page,
          total_pages:900,
          results:[item(301)]
        })
      }
    );

    check(type+": Accessible network page limit capped at 500", () =>
      assert.equal(
        first.pagination.state[0].totalPages,
        500
      )
    );

    check(type+": Page one advances cursor", () =>
      assert.equal(
        first.pagination.state[0].nextPage,
        2
      )
    );

    const boundary = plain(first.pagination.state);

    boundary[0].nextPage = 500;

    let requestedPage = null;

    const final = await engine.fetchCandidates(
      single,type,{
        today,
        matchMode:"exact",
        pagination:true,
        pageState:boundary,
        request:async(endpoint,params)=>{
          requestedPage=params.page;

          return {
            page:params.page,
            total_pages:900,
            results:[item(302)]
          };
        }
      }
    );

    check(type+": Final accessible page requested", () =>
      assert.equal(requestedPage,500)
    );

    check(type+": Page 500 exhausts accessible search", () =>
      assert.equal(final.pagination.exhausted,true)
    );

    const exhausted = await engine.fetchCandidates(
      single,type,{
        today,
        matchMode:"exact",
        pagination:true,
        pageState:final.pagination.state,
        request:async()=>{
          throw new Error(
            "Exhausted search must not request page 501"
          );
        }
      }
    );

    check(type+": Exhausted search makes no further request", () =>
      assert.equal(exhausted.requested,0)
    );

    const invalid = plain(boundary);

    invalid[0].nextPage = 501;

    await assert.rejects(
      engine.fetchCandidates(
        single,type,{
          today,
          matchMode:"exact",
          pagination:true,
          pageState:invalid
        }
      ),
      /Invalid pagination entry/
    );

    passed++;
    console.log("PASS:",type+": Page 501 cursor rejected");

    const broken = await engine.fetchCandidates(
      single,type,{
        today,
        matchMode:"exact",
        pagination:true,
        request:async()=>({
          page:2,
          total_pages:5,
          results:[item(303)]
        })
      }
    );

    check(type+": Wrong response page does not add candidates", () =>
      assert.deepEqual(ids(broken.items),[])
    );

    check(type+": Wrong response page remains retryable", () => {
      assert.equal(broken.pagination.failed,1);
      assert.equal(broken.pagination.exhausted,false);
      assert.equal(
        broken.pagination.state[0].nextPage,
        1
      );
    });

  }

  console.log("CHECKS_PASSED:",passed);
  console.log("CHECKS_FAILED: 0");
  console.log("RESULT: SEARCH_ENGINE_CONTRACT_PASS");
}

main().catch(error=>{
  console.error(error);
  console.log("CHECKS_PASSED:",passed);
  console.log("CHECKS_FAILED: 1");
  process.exitCode=1;
});

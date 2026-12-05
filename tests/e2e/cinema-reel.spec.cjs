const { test, expect } = require("@playwright/test");
const path = require("node:path");

test("Cinema Reel shared animation contract", async ({ page }) => {
  test.setTimeout(90000);

  const errors = [];
  page.on("pageerror", error => errors.push(error.message));

  await page.setContent('<main id="reel-host"></main>');
  await page.evaluate(() => {
    window.uiText = value => value;
  });

  await page.addScriptTag({
    path: path.resolve(__dirname, "../../cinema-reel.js")
  });

  const check = (condition, name) => {
    expect(condition, name).toBe(true);
    console.log("PASS: " + name);
  };

  const contract = await page.evaluate(() => {
    const reel = window.KGCinemaReel;
    return {
      duration: reel.SEARCH_REEL_DURATION,
      steps: reel.SEARCH_REEL_STEPS,
      ticket: reel.isTicketMode()
    };
  });

  check(contract.duration === 4600, "Shared duration");
  check(contract.steps === 26, "Shared frame count");
  check(contract.ticket === false, "Inactive ticket mode");

  for (const mode of ["35mm", "cassette", "projection"]) {
    for (const action of ["natural", "skip", "cancel", "reduced", "repeat"]) {
      const result = await page.evaluate(async ({ mode, action }) => {
        const reel = window.KGCinemaReel;
        const host = document.querySelector("#reel-host");

        const films = Array.from({ length: 5 }, (_, i) => ({
          id: 990001 + i,
          title: "Cinema fixture " + (i + 1),
          release_date: "2025-01-01",
          vote_average: 7.5
        }));

        const winner = films[3];
        let stopped = false;
        let skip = false;
        let frames = 0;
        let finished = 0;
        let motion = [];

        const listener = e => motion.push(e.detail.level);
        document.addEventListener("kg:reel-motion", listener);

        const options = {
          reducedMotion: action === "reduced",
          cancelled: () => stopped,
          shouldSkip: () => skip,
          onFrame: () => frames++,
          onFinish: () => finished++
        };

        let landed;
        let correct;
        let idle;

        try {
          if (mode === "35mm") {
            host.innerHTML = reel.render({
              mode,
              content: films.map(f =>
                `<div class="kgr-cell" data-id="${f.id}">${f.title}</div>`
              ).join("")
            });

            const run = host.querySelector(".kg-reel-run");
            const frame = host.querySelector(".kg-reel-frame");

            landed = await new Promise(resolve => {
              const cancel = reel.spin({
                ...options,
                run,
                frame,
                root: host,
                startX: 0,
                endX: 270,
                stepWidth: 90,
                chosenIndex: 3,
                onStep: () => frames++,
                onFinish: () => {
                  finished++;
                  resolve(true);
                },
                onCancel: () => resolve(false)
              });

              if (action === "cancel") setTimeout(cancel, 200);
              if (action === "skip" || action === "repeat")
                setTimeout(() => { skip = true; }, 200);
            });

            const chosen = run.querySelectorAll(".chosen");

            correct = landed
              ? chosen.length === 1 &&
                Number(chosen[0].dataset.id) === winner.id &&
                run.style.transform === "translateX(-270px)"
              : chosen.length === 0;

            idle = !run.classList.contains("fast") &&
              !host.classList.contains("is-spinning") &&
              !run.querySelector(".spinning");

          } else {
            host.innerHTML = reel.render({ mode });

            if (action === "cancel")
              setTimeout(() => { stopped = true; }, 200);

            if (action === "skip" || action === "repeat")
              setTimeout(() => { skip = true; }, 200);

            if (mode === "cassette") {
              landed = await reel.spinCassetteDeck(
                host, films, films, winner, options
              );

              const active = host.querySelectorAll(
                "[data-cassette-index].active"
              );

              correct = !landed || (
                active.length === 1 &&
                active[0].textContent.includes(winner.title) &&
                host.querySelector("[data-kg-cassette-counter]")
                  .textContent === "04 / 05"
              );

              idle = !host.querySelector(".is-rolling");

            } else {
              landed = await reel.spinProjectionTrack(
                host, films, winner, options
              );

              correct = !landed || (
                host.querySelector("[data-kg-projection-title]")
                  .textContent === winner.title &&
                host.querySelector("[data-kg-projection-counter]")
                  .textContent === "27 / 27"
              );

              idle = !host.querySelector(".is-running");
            }
          }

          return {
            landed,
            correct,
            idle,
            frames,
            finished,
            motionStopped: motion.at(-1) === 0,
            moving: motion.some(level => level > 0)
          };

        } finally {
          document.removeEventListener("kg:reel-motion", listener);
        }
      }, { mode, action });

      console.log("RESULT", mode, action, JSON.stringify(result));

      check(
        result.landed === (action !== "cancel"),
        `${mode} ${action}: completion`
      );

      check(result.correct, `${mode} ${action}: correct film`);
      check(result.idle, `${mode} ${action}: idle state`);
      check(result.motionStopped, `${mode} ${action}: motion stopped`);

      if (action === "natural") {
        check(result.moving, `${mode}: actual animation`);
        check(result.frames > 1, `${mode}: frame progression`);
      }

      if (mode !== "projection") {
        check(
          result.finished === (action === "cancel" ? 0 : 1),
          `${mode} ${action}: finish callback`
        );
      }
    }
  }

  expect(errors).toEqual([]);
  console.log("PASS: No JavaScript errors");
  console.log("RESULT: CINEMA_REEL_FUNCTIONAL_PASS");
});

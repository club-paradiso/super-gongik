// Offline and update gate for the installed-PWA contract (Operation
// LIBERATION, DIRECTIVE 02-C). Unlike the layout gates, every scenario here
// really cuts the network: the browser context is put offline and, for the
// cold-start case, the browser itself is closed and relaunched on the same
// profile directory before the app is opened again.
//
// What it proves (per browser engine):
//   1. first online visit installs the service worker and precaches the app;
//   2. after the browser is closed, the app cold-starts with no network and
//      shows the profile saved online;
//   3. a record can be created offline, survives an offline reload and a
//      second offline cold start, and is still there once back online;
//   4. a new deployment is offered, not forced: the waiting worker does not
//      take over while an editor is open, and an accepted update reloads into
//      the new version with every record intact.
//
// What it does NOT prove: physical iPhone Safari / Home Screen behaviour.
// Playwright WebKit on Linux is not iOS Safari. See
// docs/operations/liberation/PHYSICAL_DEVICE_CHECKLIST.md.
//
// RELEASE_GATE_PROXY_URL points at scripts/sw-version-proxy.cjs in front of a
// production build (`next start`); the service worker is only registered in
// production. "Offline" below means both: the browser context is offline AND
// the proxy drops every connection (Playwright's offline flag alone does not
// stop a service worker's own requests in Chromium).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const playwright = require("playwright");

const engines = (process.env.RELEASE_GATE_BROWSERS || "chromium,webkit")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
// Every scenario goes through scripts/sw-version-proxy.cjs: it is the only
// way to cut the network for the service worker as well as the page.
const proxyUrl = process.env.RELEASE_GATE_PROXY_URL || "http://127.0.0.1:3001";
const artifactDir =
  process.env.RELEASE_GATE_ARTIFACT_DIR ||
  path.join(process.cwd(), "artifacts", "offline");
const NOTE = "오프라인 게이트 기록";

fs.mkdirSync(artifactDir, { recursive: true });

const results = [];

function contextOptions(offline) {
  return {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    reducedMotion: "reduce",
    offline,
    serviceWorkers: "allow",
  };
}

// Nothing in this gate may wait forever (a 35-minute CI job was once spent
// in one unbounded page.evaluate). Every browser call is bounded.
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label}: no answer within ${ms} ms`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

const openContexts = new Set();

async function closeAll() {
  await Promise.all(
    [...openContexts].map((context) =>
      withTimeout(context.close(), 15_000, "context.close").catch(() => {}),
    ),
  );
  openContexts.clear();
}

async function network(up) {
  const response = await fetch(`${proxyUrl}/__sg_proxy/${up ? "up" : "down"}`, {
    method: "POST",
  });
  assert.ok(response.ok, "proxy control failed");
}

async function launch(browserType, userDataDir, offline) {
  const context = await browserType.launchPersistentContext(
    userDataDir,
    contextOptions(offline),
  );
  openContexts.add(context);
  context.on("close", () => openContexts.delete(context));
  const page = context.pages()[0] || (await context.newPage());
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return { context, page, errors };
}

async function waitForController(page) {
  await page.waitForFunction(
    async () => {
      if (!("serviceWorker" in navigator)) return false;
      const registration = await navigator.serviceWorker.getRegistration();
      return Boolean(
        registration &&
        registration.active &&
        registration.active.state === "activated" &&
        navigator.serviceWorker.controller,
      );
    },
    null,
    { timeout: 60_000, polling: 250 },
  );
}

async function precacheReady(page) {
  // The app shell is ready for offline use once the worker reports it.
  return withTimeout(
    page.evaluate(async () => {
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 10_000)),
      ]);
      if (!registration || !registration.active) return null;
      const channel = new MessageChannel();
      const reply = new Promise((resolve) => {
        channel.port1.onmessage = (event) => resolve(event.data);
        setTimeout(() => resolve(null), 5_000);
      });
      registration.active.postMessage({ type: "SG_STATUS" }, [channel.port2]);
      return reply;
    }),
    20_000,
    "SG_STATUS",
  );
}

/**
 * What Cache Storage looks like from the page, every step bounded. Also a
 * round trip unrelated to the app: put a tiny response, read it back. If
 * that fails, this browser build cannot keep anything offline at all.
 */
const CACHE_REPORT = async () => {
  const within = (promise, ms, label) =>
    Promise.race([
      promise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${label} timed out`)), ms),
      ),
    ]);
  const report = { caches: {}, roundTrip: null, registration: null };
  try {
    for (const name of await within(caches.keys(), 5000, "caches.keys")) {
      const cache = await within(caches.open(name), 5000, `open ${name}`);
      report.caches[name] = (
        await within(cache.keys(), 5000, `keys ${name}`)
      ).length;
    }
  } catch (error) {
    report.caches = `error: ${error}`;
  }
  try {
    const probe = await within(caches.open("sg-gate-probe"), 5000, "open");
    await within(probe.put("/__sg/probe", new Response("ok")), 5000, "put");
    const back = await within(probe.match("/__sg/probe"), 5000, "match");
    report.roundTrip = back ? await back.text() : "missing";
    await within(caches.delete("sg-gate-probe"), 5000, "delete");
  } catch (error) {
    report.roundTrip = `error: ${error}`;
  }
  try {
    const registration = await within(
      navigator.serviceWorker.getRegistration(),
      5000,
      "getRegistration",
    );
    report.registration = registration && {
      active: registration.active && registration.active.state,
      waiting: registration.waiting && registration.waiting.state,
      installing: registration.installing && registration.installing.state,
      controlled: Boolean(navigator.serviceWorker.controller),
    };
  } catch (error) {
    report.registration = `error: ${error}`;
  }
  return report;
};

async function cacheReport(page) {
  return withTimeout(page.evaluate(CACHE_REPORT), 60_000, "cache report").catch(
    (error) => ({ error: String(error) }),
  );
}

async function onboard(page) {
  await page.locator("#onboarding-title").waitFor({ state: "visible" });
  const dateInputs = page.locator('input[type="date"]');
  await dateInputs.nth(0).fill("2026-03-16");
  await page.waitForFunction(() => {
    const fields = document.querySelectorAll('input[type="date"]');
    return Boolean(fields[1] && fields[1].value);
  });
  await page.getByRole("button", { name: "복무 현황 보기" }).click();
  await page.locator(".hero").waitFor({ state: "visible" });
}

async function openCalendar(page) {
  await page
    .locator(".tab-bar")
    .getByRole("button", { name: "캘린더", exact: true })
    .click();
  await page.locator(".calendar-page").waitFor({ state: "visible" });
}

async function addRecord(page) {
  await openCalendar(page);
  await page.getByRole("button", { name: /기록 추가/ }).click();
  const sheet = page.locator("dialog.sheet");
  await sheet.waitFor({ state: "visible" });
  await sheet.getByPlaceholder("사유나 기관 결재 번호 등").fill(NOTE);
  // A warning (e.g. weekend) asks for a second, explicit confirmation.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await sheet.locator('.sheet__actions button[type="submit"]').click();
    if (await sheet.isHidden().catch(() => true)) break;
    await page.waitForTimeout(300);
  }
  await sheet.waitFor({ state: "hidden", timeout: 10_000 });
}

async function countRecordsWithNote(page) {
  // Only the live document (STORAGE_KEYS.current); the previous-version and
  // restore-point copies may legitimately hold older states.
  return page.evaluate((note) => {
    const value = localStorage.getItem("super-gongik:data:v2") || "";
    return value.split(note).length - 1;
  }, NOTE);
}

async function visibleNote(page) {
  await openCalendar(page);
  const agenda = page
    .locator(".calendar-page")
    .getByRole("button", { name: /목록/ });
  if (await agenda.count()) await agenda.first().click();
  return page.getByText(NOTE).first().isVisible();
}

async function shot(page, engine, name) {
  await page.screenshot({
    path: path.join(artifactDir, `${engine}-${name}.png`),
  });
}

async function runColdStart(engine) {
  const browserType = playwright[engine];
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `sg-${engine}-`));
  const steps = [];
  const step = (name, detail = "") => steps.push({ name, detail });

  // 1. First online visit.
  await proxyControl("reset");
  let session = await launch(browserType, userDataDir, false);
  await session.page.goto(proxyUrl, { waitUntil: "domcontentloaded" });
  const probe = await cacheReport(session.page);
  step(
    "Cache Storage round trip in this browser",
    JSON.stringify(probe.roundTrip),
  );
  await onboard(session.page);
  try {
    await waitForController(session.page);
  } catch (error) {
    throw new Error(
      `${engine}: no active controlling worker: ${JSON.stringify(await cacheReport(session.page))}`,
    );
  }
  const status = await precacheReady(session.page);
  if (!status || !status.ready) {
    throw new Error(
      `${engine}: precache not ready: ${JSON.stringify(status)} page view: ${JSON.stringify(await cacheReport(session.page))}`,
    );
  }
  step(
    "online first visit",
    `worker ${status.version}, ${status.assets} assets`,
  );
  await session.context.close();

  // 2. Browser closed; relaunch with no network at all.
  await network(false);
  session = await launch(browserType, userDataDir, true);
  await session.page.goto(proxyUrl, { waitUntil: "domcontentloaded" });
  await session.page.locator(".hero").waitFor({ state: "visible" });
  assert.equal(
    await session.page.evaluate(() => navigator.onLine),
    false,
    `${engine}: context should be offline`,
  );
  await shot(session.page, engine, "offline-cold-start");
  step("offline cold start shows the saved profile");

  // 3. Offline record creation, offline reload.
  await addRecord(session.page);
  assert.equal(await countRecordsWithNote(session.page), 1);
  await session.page.reload({ waitUntil: "domcontentloaded" });
  await session.page.locator(".hero").waitFor({ state: "visible" });
  assert.equal(
    await countRecordsWithNote(session.page),
    1,
    `${engine}: offline record lost on offline reload`,
  );
  assert.ok(await visibleNote(session.page), `${engine}: record not shown`);
  step("record created offline survives an offline reload");
  assert.deepEqual(session.errors, [], `${engine}: ${session.errors}`);
  await session.context.close();

  // 4. Second offline cold start.
  session = await launch(browserType, userDataDir, true);
  await session.page.goto(proxyUrl, { waitUntil: "domcontentloaded" });
  await session.page.locator(".hero").waitFor({ state: "visible" });
  assert.equal(await countRecordsWithNote(session.page), 1);
  step("record survives a second offline cold start");
  // 5. Back online.
  await network(true);
  await session.context.setOffline(false);
  await session.page.reload({ waitUntil: "domcontentloaded" });
  await session.page.locator(".hero").waitFor({ state: "visible" });
  assert.equal(await countRecordsWithNote(session.page), 1);
  assert.ok(await visibleNote(session.page));
  step("record still present after the network returns");
  assert.deepEqual(session.errors, [], `${engine}: ${session.errors}`);
  await session.context.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  return steps;
}

async function proxyControl(command) {
  const response = await fetch(`${proxyUrl}/__sg_proxy/${command}`, {
    method: "POST",
  });
  assert.ok(response.ok, `proxy ${command} failed: ${response.status}`);
  return response.json();
}

async function runUpdate(engine) {
  const browserType = playwright[engine];
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `sg-up-${engine}-`),
  );
  const steps = [];
  const step = (name, detail = "") => steps.push({ name, detail });
  await proxyControl("reset");

  const session = await launch(browserType, userDataDir, false);
  const { page } = session;
  await page.goto(proxyUrl, { waitUntil: "domcontentloaded" });
  await onboard(page);
  await waitForController(page);
  const before = await precacheReady(page);
  await addRecord(page);

  // An editor is open with unsaved text when the new version arrives.
  await page.getByRole("button", { name: /기록 추가/ }).click();
  const sheet = page.locator("dialog.sheet");
  await sheet.waitFor({ state: "visible" });
  await sheet.getByPlaceholder("사유나 기관 결재 번호 등").fill("작성 중");

  await proxyControl("bump");
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
  });
  const banner = page.getByRole("status").filter({ hasText: "새 버전" });
  await banner.waitFor({ state: "visible", timeout: 60_000 });
  // Nothing reloads on its own, and the update cannot be applied mid-edit.
  assert.equal(await sheet.isVisible(), true, "editor closed by the update");
  assert.equal(
    await sheet.getByPlaceholder("사유나 기관 결재 번호 등").inputValue(),
    "작성 중",
  );
  const apply = page.getByRole("button", { name: "업데이트", exact: true });
  assert.equal(
    await apply.isDisabled(),
    true,
    `${engine}: update must wait while an editor has unsaved input`,
  );
  step("new version waits while an editor is open");
  await shot(page, engine, "update-waiting");

  await sheet.getByRole("button", { name: "닫기" }).click();
  await sheet.waitFor({ state: "hidden" });
  await apply.waitFor({ state: "visible" });
  // The editor reports "no unsaved input" when it unmounts; give the
  // re-render a moment instead of sampling the button once.
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".update-banner__apply")].some(
        (button) => !button.disabled,
      ),
    null,
    { timeout: 10_000 },
  );
  await shot(page, engine, "update-ready");
  await Promise.all([
    page.waitForEvent("load", { timeout: 60_000 }),
    apply.click(),
  ]);
  await page.locator(".hero").waitFor({ state: "visible" });
  await waitForController(page);
  const after = await precacheReady(page);
  assert.notEqual(after.version, before.version, "version did not change");
  assert.equal(await countRecordsWithNote(page), 1, "record lost in update");
  step(
    "accepted update reloads into the new version",
    `${before.version} → ${after.version}`,
  );
  assert.deepEqual(session.errors, [], `${engine}: ${session.errors}`);
  await session.context.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  return steps;
}

async function main() {
  let failed = false;
  for (const engine of engines) {
    if (!playwright[engine]) throw new Error(`unknown engine ${engine}`);
    for (const [name, run, enabled] of [
      ["offline-cold-start", runColdStart, true],
      ["update", runUpdate, true],
    ]) {
      if (!enabled) {
        results.push({ engine, scenario: name, verdict: "NOT_RUN" });
        continue;
      }
      try {
        const steps = await withTimeout(run(engine), 6 * 60_000, name);
        results.push({ engine, scenario: name, verdict: "PASS", steps });
      } catch (error) {
        failed = true;
        results.push({
          engine,
          scenario: name,
          verdict: "FAIL",
          error: String(error && error.stack ? error.stack : error),
        });
      } finally {
        await closeAll();
      }
    }
  }
  fs.writeFileSync(
    path.join(artifactDir, "offline-gate.json"),
    `${JSON.stringify(results, null, 2)}\n`,
  );
  for (const result of results) {
    console.log(
      `${result.verdict.padEnd(7)} ${result.engine} ${result.scenario}`,
    );
    for (const item of result.steps || []) {
      console.log(
        `          - ${item.name}${item.detail ? ` (${item.detail})` : ""}`,
      );
    }
    if (result.error) console.log(result.error);
  }
  const executed = results.filter((result) => result.verdict !== "NOT_RUN");
  if (!executed.length) {
    console.error("No offline scenario executed: not a pass.");
    process.exit(1);
  }
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

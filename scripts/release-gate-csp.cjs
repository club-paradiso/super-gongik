// Content-Security-Policy gate (LIB-SEC-01): walk the main journeys of a
// production build and fail on any CSP violation. Covers the app shell, all
// four tabs, the privacy page and the file parsers (CSV, XLSX, HWPX, HWP and
// text PDF, loaded lazily) with real public documents from docs/sources.
// OCR is not exercised: it needs cdn.jsdelivr.net, which this gate does not
// assume to be reachable (the host is allowed by the policy; see
// src/security-headers.ts).
//
// RELEASE_GATE_BASE_URL (default http://127.0.0.1:3000),
// RELEASE_GATE_BROWSER (default chromium).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const playwright = require("playwright");

const baseUrl = process.env.RELEASE_GATE_BASE_URL || "http://127.0.0.1:3000";
const browserType = playwright[process.env.RELEASE_GATE_BROWSER || "chromium"];
const root = path.join(__dirname, "..");

const FILES = [
  "docs/sources/institutions/seongdong-2026-plan/original.hwpx",
  "docs/sources/institutions/gnuh-sbjm-2021/original.hwp",
  "docs/sources/institutions/jjs-sbw-pay-2025-10/original.pdf",
];

async function main() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "sg-csp-"));
  const csv = path.join(workDir, "records.csv");
  fs.writeFileSync(
    csv,
    "날짜,구분,일수\n2026-04-01,연가,1\n2026-04-02,병가,1\n",
  );
  // A minimal XLSX built by the same library the app uses.
  const ExcelJS = require(
    require.resolve("exceljs", {
      paths: [path.join(root, "apps", "web")],
    }),
  );
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("복무");
  sheet.addRow(["날짜", "구분", "일수"]);
  sheet.addRow(["2026-04-01", "연가", 1]);
  const xlsx = path.join(workDir, "records.xlsx");
  await workbook.xlsx.writeFile(xlsx);

  const browser = await browserType.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  const page = await context.newPage();
  const violations = [];
  await page.exposeFunction("__sgViolation", (value) => violations.push(value));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__sgViolation(
        `${event.effectiveDirective} blocked ${event.blockedURI || "(inline)"} at ${event.sourceFile}:${event.lineNumber}`,
      );
    });
  });
  const response = await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const csp = response.headers()["content-security-policy"] || "";
  assert.match(csp, /default-src 'self'/, "CSP header missing");

  await page.locator("#onboarding-title").waitFor();
  await page.locator('input[type="date"]').nth(0).fill("2026-03-16");
  await page.waitForFunction(
    () => document.querySelectorAll('input[type="date"]')[1]?.value,
  );
  await page.getByRole("button", { name: "복무 현황 보기" }).click();
  await page.locator(".hero").waitFor();
  const tabs = page.locator(".tab-bar");
  for (const [name, selector] of [
    ["캘린더", ".calendar-page"],
    ["급여", ".money-page"],
    ["내 정보", ".profile-page"],
  ]) {
    await tabs.getByRole("button", { name, exact: true }).click();
    await page.locator(selector).waitFor();
  }

  const input = page
    .locator("#record-import-title")
    .locator("xpath=ancestor::section[1]")
    .locator('input[type="file"]');
  assert.ok((await input.count()) > 0, "import file input not found");
  const panel = page
    .locator("#record-import-title")
    .locator("xpath=ancestor::section[1]");
  const parsed = [];
  for (const file of [
    csv,
    xlsx,
    ...FILES.map((item) => path.join(root, item)),
  ]) {
    // Each parser is a lazily loaded chunk (and pdf.js a module worker).
    // Watch the panel for any change, then wait for an outcome: a preview,
    // or an explanation that the file holds no service records. Two files
    // can end with the same sentence, so "the text changed" is not enough.
    await page.evaluate(() => {
      const section = document
        .getElementById("record-import-title")
        .closest("section");
      window.__sgImportChanged = false;
      new MutationObserver(() => {
        window.__sgImportChanged = true;
      }).observe(section, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    await input.first().setInputFiles(file);
    await page.waitForFunction(
      () => {
        const section = document
          .getElementById("record-import-title")
          ?.closest("section");
        return (
          window.__sgImportChanged &&
          !section?.querySelector('[aria-busy="true"]') &&
          Boolean(
            section?.querySelector(
              '.import-preview, [role="alert"], .save-message',
            ),
          )
        );
      },
      null,
      { timeout: 30_000 },
    );
    const outcome = (
      await panel
        .locator('.import-preview__summary, [role="alert"], .save-message')
        .first()
        .innerText()
    )
      .replace(/\s+/g, " ")
      .slice(0, 80);
    parsed.push(`${path.basename(file)} → ${outcome}`);
    const reset = panel.getByRole("button", { name: /취소|다시 선택|닫기/ });
    if (await reset.count()) await reset.first().click();
  }

  await page.goto(`${baseUrl}/privacy`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(500);
  await browser.close();

  console.log(`CSP: ${csp}`);
  console.log(`Parsed under CSP:\n  ${parsed.join("\n  ")}`);
  if (violations.length) {
    console.error(
      `CSP violations (${violations.length}):\n${violations.join("\n")}`,
    );
    process.exit(1);
  }
  console.log("CSP gate passed: no violations.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

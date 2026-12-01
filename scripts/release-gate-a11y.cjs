// Automated accessibility gate (DIRECTIVE 03 §22): runs axe-core with the
// WCAG 2.0/2.1/2.2 A and AA rule sets on onboarding, 홈, 캘린더, the record
// editor, 급여, 내 정보 and /privacy, in light and dark appearance, and fails
// on any violation.
//
// An automated pass is not WCAG conformance: axe covers a subset of the
// success criteria and cannot judge reading order, meaningful labels,
// screen-reader flow or cognitive load. Manual review stays required.
//
// RELEASE_GATE_BASE_URL (default http://127.0.0.1:3000),
// RELEASE_GATE_BROWSER (default chromium).
const fs = require("node:fs");
const path = require("node:path");
const playwright = require("playwright");

const baseUrl = process.env.RELEASE_GATE_BASE_URL || "http://127.0.0.1:3000";
const engine = process.env.RELEASE_GATE_BROWSER || "chromium";
const axeSource = fs.readFileSync(
  require.resolve("axe-core/axe.min.js", {
    paths: [path.join(__dirname, "..", "apps", "web")],
  }),
  "utf8",
);
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function audit(page, label, results) {
  // Let entrance transitions finish: axe measures colours as painted.
  await page.waitForTimeout(800);
  await page.addScriptTag({ content: axeSource });
  const violations = await page.evaluate(async (tags) => {
    // eslint-disable-next-line no-undef
    const result = await axe.run(document, {
      runOnly: { type: "tag", values: tags },
    });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes
        .slice(0, 3)
        .map((node) => `${node.target.join(" ")}: ${node.failureSummary}`),
      count: violation.nodes.length,
    }));
  }, TAGS);
  results.push({ label, violations });
}

async function run(colorScheme, theme = "standard") {
  const browser = await playwright[engine].launch();
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    colorScheme,
    reducedMotion: "reduce",
    // The audit script is injected inline; the app's own CSP is checked by
    // scripts/release-gate-csp.cjs.
    bypassCSP: true,
  });
  const results = [];
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  if (theme !== "standard") {
    // The theme is read before paint (src/lib/theme.ts); set it, then reload.
    await page.evaluate(
      (value) => localStorage.setItem("super-gongik:theme", value),
      theme,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
  }
  await page.locator("#onboarding-title").waitFor();
  await audit(page, "onboarding", results);
  await page.locator('input[type="date"]').nth(0).fill("2026-03-16");
  await page.waitForFunction(
    () => document.querySelectorAll('input[type="date"]')[1]?.value,
  );
  await page.getByRole("button", { name: "복무 현황 보기" }).click();
  await page.locator(".hero").waitFor();
  await audit(page, "home", results);
  const tabs = page.locator(".tab-bar");
  await tabs.getByRole("button", { name: "캘린더", exact: true }).click();
  await page.locator(".calendar-page").waitFor();
  await audit(page, "calendar", results);
  await page.getByRole("button", { name: /기록 추가/ }).click();
  const sheet = page.locator("dialog.sheet");
  await sheet.waitFor();
  await audit(page, "record editor", results);
  await sheet.getByRole("button", { name: "닫기" }).click();
  await tabs.getByRole("button", { name: "급여", exact: true }).click();
  await page.locator(".money-page").waitFor();
  await audit(page, "money", results);
  await tabs.getByRole("button", { name: "내 정보", exact: true }).click();
  await page.locator(".profile-page").waitFor();
  await audit(page, "profile", results);
  await page.goto(`${baseUrl}/privacy`, { waitUntil: "domcontentloaded" });
  await audit(page, "privacy", results);
  await browser.close();
  return results.map((result) => ({
    ...result,
    colorScheme: theme === "standard" ? colorScheme : `${theme}-${colorScheme}`,
  }));
}

async function main() {
  const all = [
    ...(await run("light")),
    ...(await run("dark")),
    ...(await run("light", "warrior")),
    ...(await run("dark", "warrior")),
  ];
  let failed = 0;
  for (const result of all) {
    const count = result.violations.length;
    console.log(
      `${count ? "FAIL" : "PASS"} ${engine} ${result.colorScheme} ${result.label}: ${count} rule(s) violated`,
    );
    for (const violation of result.violations) {
      failed += 1;
      console.log(`  ${violation.impact} ${violation.id} (${violation.count})`);
      for (const node of violation.nodes) console.log(`    ${node}`);
    }
  }
  if (all.length !== 28) {
    console.error(`Expected 28 audits, ran ${all.length}: not a pass.`);
    process.exit(1);
  }
  if (failed) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

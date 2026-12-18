// With Playwright and Chromium installed, run against the local app with
// DESK_PORT=3000 node --test tests/desk-scroll.browser.cjs
const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");

test("the desk overview releases both side panels before business details", async t => {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.goto(`http://127.0.0.1:${Number(process.env.DESK_PORT || 3000)}/desk`, { waitUntil: "networkidle" });
  await page.locator("#desk-top button[type=submit]").click();
  const details = page.locator('section[aria-label="业务明细"]');
  await details.locator("#desk-fields").waitFor();
  for (const [width, height] of [[1918, 906], [1280, 720], [1041, 800], [1040, 800], [390, 844]]) {
    await page.setViewportSize({ width, height });
    const failures = await details.evaluate(section => {
      const panels = [document.querySelector("#inquiry-text").closest(".panel"), document.querySelector("#desk-top aside")];
      const nav = section.firstElementChild;
      const bottom = document.documentElement.scrollHeight - innerHeight;
      const issues = new Set();
      for (let y = 0; y < bottom + 32; y += 32) {
        window.scrollTo(0, y);
        const bounds = section.getBoundingClientRect();
        if (bounds.top >= innerHeight) continue;
        for (const panel of panels) {
          const rect = panel.getBoundingClientRect();
          if (Math.min(rect.bottom, bounds.bottom, innerHeight) > Math.max(0, bounds.top, rect.top)) {
            issues.add(panel.tagName + " overlaps business details");
          }
        }
        for (const control of nav.querySelectorAll("a, button")) {
          const rect = control.getBoundingClientRect();
          if (rect.top < 0 || rect.bottom > innerHeight) continue;
          if (!control.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) {
            issues.add(control.textContent + " is blocked");
          }
        }
      }
      return [...issues];
    });
    assert.deepEqual(failures, [], `${width}×${height}: ${failures.join(", ")}`);
    await details.locator('a[href="#desk-routes"]').click();
    await details.locator('a[href="#topics"]').click();
    const topics = page.locator("#topics");
    const topicIndex = topics.getByText("更多话题和关联知识卡", { exact: true });
    await topicIndex.click();
    await topics.getByRole("searchbox", { name: "搜索话题" }).click();
    await topicIndex.click();
    await details.locator('a[href="#desk-top"]').click();
    await page.waitForFunction(() => document.querySelector("#desk-top").getBoundingClientRect().top >= 0);
  }
});

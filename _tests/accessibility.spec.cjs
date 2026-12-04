const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

const routes = [
  { path: "/", ready: "이용하실 공간을 선택해 주세요" },
  { path: "/admin.html", ready: "담당자 로그인" },
  { path: "/trainee.html", ready: "실습생 로그인" },
  { path: "/admin.html?mode=observer", ready: "검증 기관 둘", readyRole: "heading" },
  { path: "/trainee.html?mode=observer", ready: "역할별 가상 체험" }
];

for (const route of routes) {
  test(`${route.path} has no serious accessibility regression`, async ({ page }) => {
    await page.goto(route.path, { waitUntil: "domcontentloaded" });
    // Observer institution names also occur in native select options, which are hidden until opened.
    const ready = route.readyRole
      ? page.getByRole(route.readyRole, { name: route.ready, exact: true })
      : page.getByText(route.ready, { exact: false }).first();
    await expect(ready).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = results.violations.filter(row => ["serious", "critical"].includes(row.impact));
    expect(blocking, blocking.map(row => `${row.id}: ${row.help}`).join("\n")).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBe(false);
  });
}

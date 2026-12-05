const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

test("synthetic TOTP enrollment completes at AAL2 without persisting the secret", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await expect(page.getByText("가상 MFA 시범 화면")).toBeVisible();
  await expect(page.getByText("추가 인증(AAL1)이 필요합니다.")).toBeVisible();
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByText("SYNTHETIC-TEST-ONLY")).toBeVisible();
  await page.getByLabel("인증 앱의 6자리 코드").fill("123456");
  await page.getByRole("button", { name: "등록 확인" }).click();
  await expect(page.getByText("이 세션은 추가 인증(AAL2)이 완료되었습니다.")).toBeVisible();
  await expect(page.getByText("SYNTHETIC-TEST-ONLY")).toHaveCount(0);
  await expect(page.getByText("BRIDGE 추가 인증")).toBeVisible();
  const leaking = await page.evaluate(() => {
    for(const store of [localStorage, sessionStorage])
      for(const key of Object.keys(store))
        if(String(store.getItem(key)).includes("SYNTHETIC-TEST-ONLY"))return true;
    return false;
  });
  expect(leaking).toBe(false);
});

test("synthetic MFA rejects invalid code, supports cancellation and clears on sign-out", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await page.getByLabel("인증 앱의 6자리 코드").fill("000000");
  await page.getByRole("button", { name: "등록 확인" }).click();
  await expect(page.getByRole("alert")).toContainText("추가 인증");
  await expect(page.getByLabel("인증 앱의 6자리 코드")).toHaveValue("");
  await page.getByRole("button", { name: "미완료 등록 취소" }).click();
  await expect(page.getByText("등록된 인증 앱이 없습니다.")).toBeVisible();
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(0);
  await page.evaluate(() => window.__mfaFixture.signOut());
  await expect(page.locator("#pilot-root")).toBeEmpty();
});

test("synthetic MFA preview meets serious accessibility and overflow standards", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await expect(page.getByRole("heading", { name: "최고관리자 추가 인증 시범운영" })).toBeVisible();
  const results=await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  expect(results.violations.filter(v=>["serious","critical"].includes(v.impact)),
    results.violations.map(v=>v.id+": "+v.help).join("\n")).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
});

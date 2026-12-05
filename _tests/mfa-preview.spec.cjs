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


test("interrupted enrollment can be reconciled after the pilot is reopened", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByText("SYNTHETIC-TEST-ONLY")).toBeVisible();
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(1);
  await page.evaluate(() => window.__mfaFixture.reopen());
  await expect(page.getByText("SYNTHETIC-TEST-ONLY")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "미완료 등록" })).toBeVisible();
  await page.getByRole("button", { name: "미완료 등록 정리" }).click();
  await expect(page.getByRole("heading", { name: "미완료 등록" })).toHaveCount(0);
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(0);
});

test("verified factor removal requires AAL2, two devices, and confirmation", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
    await page.getByLabel("인증 앱의 6자리 코드").fill("123456");
    await page.getByRole("button", { name: "등록 확인" }).click();
  }
  await expect(page.getByRole("button", { name: "인증 앱 해제" })).toHaveCount(2);
  await page.getByRole("button", { name: "인증 앱 해제" }).first().click();
  await expect(page.getByRole("button", { name: "해제 확정" })).toBeVisible();
  // The explicit confirmation step prevents accidental removal.
  await page.getByRole("button", { name: "해제 취소" }).click();
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(2);
  await page.getByRole("button", { name: "인증 앱 해제" }).first().click();
  await page.getByRole("button", { name: "해제 확정" }).click();
  await expect(page.getByText("마지막 인증 앱은 직접 해제할 수 없습니다.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "인증 앱 해제" })).toHaveCount(0);
  expect(await page.evaluate(() => window.__mfaFixture.state.refreshCount)).toBe(1);
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.filter(f => f.status === "verified").length)).toBe(1);
});

test("inactive or non-admin accounts cannot start enrollment", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await expect(page.getByRole("button", { name: "인증 앱 등록 시작" })).toBeVisible();
  await page.evaluate(() => window.__mfaFixture.state.role = "viewer");
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByRole("alert")).toContainText("최고관리자 활성 계정");
  await page.evaluate(() => {
    window.__mfaFixture.state.role = "super_admin";
    window.__mfaFixture.state.status = "rejected";
  });
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByRole("alert")).toContainText("최고관리자 활성 계정");
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(0);
});

test("duplicate device names receive a unique enrollment suggestion", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await page.evaluate(() => {
    window.__mfaFixture.state.level = "aal2";
    window.__mfaFixture.state.factors.push({
      id: "existing-factor", factor_type: "totp", status: "verified",
      friendly_name: "BRIDGE 추가 인증"
    });
  });
  await page.evaluate(() => window.__mfaFixture.reopen());
  await expect(page.getByLabel("인증 앱 이름")).toHaveValue("BRIDGE 추가 인증 2");
  await page.getByLabel("인증 앱 이름").fill("예비 인증 앱");
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByText("SYNTHETIC-TEST-ONLY")).toBeVisible();
});

test("an existing verified device must be challenged before enrolling another", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await page.evaluate(() => {
    window.__mfaFixture.state.factors.push({
      id: "existing-factor", factor_type: "totp", status: "verified", friendly_name: "기존 인증 앱"
    });
    window.__mfaFixture.state.level = "aal1";
  });
  await page.evaluate(() => window.__mfaFixture.reopen());
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByRole("alert")).toContainText("기존 인증 앱으로 추가 인증을 완료한 뒤");
  await expect(page.getByText("SYNTHETIC-TEST-ONLY")).toHaveCount(0);
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(1);
});

test("account switch invalidates a previously authenticated pilot session", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  await expect(page.getByText("추가 인증(AAL1)이 필요합니다.")).toBeVisible();
  await page.evaluate(() => window.__mfaFixture.state.userId = "synthetic-switched-user");
  await page.getByRole("button", { name: "인증 앱 등록 시작" }).click();
  await expect(page.getByRole("alert")).toContainText("계정이 변경되었습니다.");
  expect(await page.evaluate(() => window.__mfaFixture.state.factors.length)).toBe(0);
});


test("MFA module directly rejects removal of the final verified factor", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  const result = await page.evaluate(async () => {
    const { createMfaPilot } = await import("/pilot/admin-mfa.mjs");
    const fixture = window.__mfaFixture;
    fixture.state.level = "aal2";
    fixture.state.factors.push({
      id: "only-verified-factor", factor_type: "totp",
      friendly_name: "유일한 인증 앱", status: "verified"
    });
    const api = createMfaPilot(fixture.client);
    let message = "";
    try { await api.removeVerified("only-verified-factor"); }
    catch (error) { message = error.message; }
    return { message, remaining: fixture.state.factors.length, refreshes: fixture.state.refreshCount };
  });
  expect(result.message).toContain("마지막 인증 앱은 이 화면에서 해제할 수 없습니다.");
  expect(result.remaining).toBe(1);
  expect(result.refreshes).toBe(0);
});

test("MFA module directly refuses verified device removal without AAL2", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  const result = await page.evaluate(async () => {
    const { createMfaPilot } = await import("/pilot/admin-mfa.mjs");
    const fixture = window.__mfaFixture;
    fixture.state.level = "aal1";
    fixture.state.factors.push(
      { id: "factor-one", factor_type: "totp", status: "verified" },
      { id: "factor-two", factor_type: "totp", status: "verified" }
    );
    const api = createMfaPilot(fixture.client);
    let message = "";
    try { await api.removeVerified("factor-one"); }
    catch (error) { message = error.message; }
    return { message, remaining: fixture.state.factors.length };
  });
  expect(result.message).toContain("추가 인증(AAL2)을 완료");
  expect(result.remaining).toBe(2);
});

test("MFA module refuses cleanup of a verified factor mislabeled as pending", async ({ page }) => {
  await page.goto("/pilot/admin-mfa-preview.html");
  const result = await page.evaluate(async () => {
    const { createMfaPilot } = await import("/pilot/admin-mfa.mjs");
    const fixture = window.__mfaFixture;
    fixture.state.factors.push({
      id: "verified-factor", factor_type: "totp", status: "verified"
    });
    const api = createMfaPilot(fixture.client);
    let message = "";
    try { await api.discardUnverified("verified-factor"); }
    catch (error) { message = error.message; }
    return { message, remaining: fixture.state.factors.length };
  });
  expect(result.message).toContain("미완료 등록만 정리할 수 있습니다.");
  expect(result.remaining).toBe(1);
});

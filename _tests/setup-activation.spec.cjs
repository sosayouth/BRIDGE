const { test, expect } = require("@playwright/test");

const sdk = `
window.supabase = { createClient() {
  let active = false;
  let demo;
  async function model() {
    if (!demo) {
      const {createDemo} = await import("/practicum-demo.js");
      demo = createDemo("2026-12-05", () => 480);
    }
    return demo;
  }
  return {
    auth: {
      onAuthStateChange() { return {data:{subscription:{unsubscribe(){}}}}; },
      getUser: async()=>({data:{user:active?{id:"synthetic-user"}:null},error:null}),
      setSession: async()=>{active=true;return {data:{session:{}},error:null};},
      updateUser: async()=>({data:{user:{}},error:null})
    },
    functions: {
      invoke: async (name, {body}) => {
        if(name!=="practicum-invite" || body.action!=="activate")
          return {error:{message:"unsupported fixture invocation"}};
        const simulatedStatus=Number(localStorage.getItem("fixture-activation-error-status") || 0);
        if(simulatedStatus) {
          window.__activationFailureCount=(window.__activationFailureCount||0)+1;
          return {data:null,error:{context:{status:simulatedStatus,json:async()=>({
            error:simulatedStatus===429
              ? "인증 요청이 많습니다. 잠시 후 다시 시도해 주세요."
              : "이 링크에 연결된 실습 차수가 없습니다. 담당자에게 확인해 주세요."
          })}}};
        }
        window.__activation = {
          keys: Object.keys(body).sort(),
          token: body.tokenHash,
          type: body.type,
          passwordLength: body.password.length
        };
        return {data:{access_token:"synthetic-access",refresh_token:"synthetic-refresh"},error:null};
      }
    },
    async rpc(name,args) {
      const demo=await model();
      if(name==="practicum_home")return {data:[demo.person],error:null};
      return demo.db.rpc(name,args||{});
    }
  };
}};`;

test.beforeEach(async ({ context }) => {
  await context.route("**/fixture-sdk.js", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: sdk
  }));
  await context.route("https://bridge-fixture.supabase.co/**", route => route.abort());
});

for (const scenario of [
  { kind:"invite", param:"setup_token", heading:"실습생 회원 등록" },
  { kind:"recovery", param:"reset_token", heading:"실습생 비밀번호 재설정" }
]) {
  test("individual " + scenario.kind + " link sets password without shared code", async ({ page }) => {
    await page.goto("/trainee.html#" + scenario.param + "=synthetic-link&type=" + scenario.kind);
    await expect(page.getByRole("heading",{name:scenario.heading})).toBeVisible();
    await expect(page.getByText("공통 초기 비밀번호는 필요하지 않습니다.",{exact:false})).toBeVisible();
    await expect(page.getByText("임시 비밀번호",{exact:false})).toHaveCount(0);
    const fields=page.locator('input[type="password"]');
    await expect(fields).toHaveCount(2);
    await page.getByLabel("새 비밀번호 (10자 이상)").fill("SyntheticStrong2027!");
    await page.getByLabel("비밀번호 확인").fill("SyntheticStrong2027!");
    await page.getByRole("button",{name:"비밀번호 저장"}).click();
    await expect(page.getByText("가상 실습생",{exact:false}).first()).toBeVisible();
    const result=await page.evaluate(()=>window.__activation);
    expect(result.keys).toEqual(["action","password","tokenHash","type"]);
    expect(result.type).toEqual(scenario.kind);
    expect(result.token).toEqual("synthetic-link");
    expect(result.passwordLength).toBeGreaterThanOrEqual(10);
    await expect(page).not.toHaveURL(/synthetic-link/);
  });
}

test("password confirmation mismatch does not invoke activation", async ({ page }) => {
  await page.goto("/trainee.html#setup_token=synthetic-link&type=invite");
  await page.getByLabel("새 비밀번호 (10자 이상)").fill("SyntheticStrong2027!");
  await page.getByLabel("비밀번호 확인").fill("DifferentStrong2027!");
  await page.getByRole("button",{name:"비밀번호 저장"}).click();
  await expect(page.getByText("입력한 비밀번호가 서로 다릅니다.",{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>window.__activation)).toBeUndefined();
  await expect(page.locator('input[type="password"]').first()).toHaveValue("");
  await expect(page.locator('input[type="password"]').last()).toHaveValue("");
});

for (const denial of [
  {status:403, kind:"invite", token:"setup_token", message:"이 링크에 연결된 실습 차수가 없습니다."},
  {status:429, kind:"recovery", token:"reset_token", message:"인증 요청이 많습니다."}
]) {
  test("account " + denial.kind + " clears both password inputs on synthetic HTTP " + denial.status, async ({ page }) => {
    await page.goto("/healthz");
    await page.evaluate(status => localStorage.setItem("fixture-activation-error-status",String(status)),denial.status);
    await page.goto("/trainee.html#" + denial.token + "=synthetic-link&type=" + denial.kind);
    await page.getByLabel("새 비밀번호 (10자 이상)").fill("SyntheticStrong2027!");
    await page.getByLabel("비밀번호 확인").fill("SyntheticStrong2027!");
    await page.getByRole("button",{name:"비밀번호 저장"}).click();
    await expect(page.getByText(denial.message,{exact:false})).toBeVisible();
    await expect(page.getByLabel("새 비밀번호 (10자 이상)")).toHaveValue("");
    await expect(page.getByLabel("비밀번호 확인")).toHaveValue("");
    expect(await page.evaluate(()=>window.__activationFailureCount||0)).toBe(1);
    expect(await page.evaluate(()=>window.__activation)).toBeUndefined();
    await expect(page).not.toHaveURL(/synthetic-link/);
    await expect(page.getByText("가상 실습생",{exact:false})).toHaveCount(0);
  });
}

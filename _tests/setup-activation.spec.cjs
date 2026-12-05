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
});

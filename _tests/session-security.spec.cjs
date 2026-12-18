const { test, expect } = require("@playwright/test");

// A synthetic SDK, deliberately backed by browser storage events rather than
// actual Supabase sessions. No production account, token or API is used.
const sdk = `
window.supabase = { createClient(url, publicKey, options = {}) {
  const key = "fixture-session:" + (options.auth?.storageKey || "staff-default");
  const handlers = new Set();
  const active = () => localStorage.getItem(key) === "active";
  const user = () => active() ? { id: "fixture-user" } : null;
  const emit = event => handlers.forEach(fn => fn(event, active() ? { user: user() } : null));
  window.addEventListener("storage", event => {
    if (event.key === key && event.newValue === null) emit("SIGNED_OUT");
  });
  window.__bridgeFixture = { key, emit };
  let demo;
  async function getDemo() {
    if (!demo) {
      const { createDemo } = await import("/practicum-demo.js");
      demo = createDemo("2026-12-05", () => 480);
    }
    return demo;
  }
  function profile() {
    return active() ? { user_id: "fixture-user", email: "fixture@example.invalid",
      display_name: "검증용 직원", role: localStorage.getItem("fixture-staff-role") || "viewer", institution_id: "fixture-center",
      status: localStorage.getItem("fixture-staff-status") || "active" } : null;
  }
  function from(table) {
    const row = () => table === "staff_profiles" ? profile() : null;
    const rows = () => table === "institutions" ? [
      { id: "fixture-center", name: "검증 기관", is_active: true, sort_order: 1 }
    ] : table === "cohorts" && localStorage.getItem("fixture-foundation-overview")==="1" ? [
      {id:"fixture-cohort-ok",institution_id:"fixture-center",year:2026,name:"합성 조회 성공",target_hours:130,end_date:"2027-01-31"},
      {id:"fixture-cohort-fail",institution_id:"fixture-center",year:2026,name:"합성 미조회",target_hours:130,end_date:"2027-01-31"}
    ] : [];
    const builder = {
      select(){return this;}, eq(){return this;}, limit(){return this;}, order(){return this;},
      single:async()=>({ data: row(), error: null }),
      maybeSingle:async()=>({ data: row(), error: null }),
      then(resolve,reject){return Promise.resolve({ data: rows(), error: null }).then(resolve,reject);}
    };
    return builder;
  }
  return {
    auth: {
      getUser: async () => localStorage.getItem("fixture-auth-offline") === "1"
        ? ({ data: { user: null }, error: { message: "fixture network unavailable" } })
        : ({ data: { user: user() }, error: null }),
      getSession: async () => ({ data: { session: active() ? { user: user() } : null }, error: null }),
      mfa: {
        listFactors: async () => {
          window.__bridgeFixture.mfaCalls = (window.__bridgeFixture.mfaCalls || 0) + 1;
          if(localStorage.getItem("fixture-mfa-offline")==="1")
            return { data:null, error:{message:"synthetic factor lookup failed"} };
          if(localStorage.getItem("fixture-mfa-factors-paused")==="1")
            await new Promise(resolve => { window.__bridgeFixture.resumeFactors=resolve; });
          const verified=Number(localStorage.getItem("fixture-mfa-verified")||0);
          const pending=Number(localStorage.getItem("fixture-mfa-pending")||0);
          return { data:{ all:[
            ...Array.from({length:verified},(_,i)=>({
              id:"synthetic-private-factor-"+i,factor_type:"totp",status:"verified",
              friendly_name:"sensitive-synthetic-factor-name"
            })),
            ...Array.from({length:pending},(_,i)=>({
              id:"synthetic-pending-factor-"+i,factor_type:"totp",status:"unverified"
            }))
          ] },error:null };
        },
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: localStorage.getItem("fixture-mfa-aal")||"aal1" },error:null
        }),
        challenge: async ({factorId}) => {
          window.__bridgeFixture.challengeCount=(window.__bridgeFixture.challengeCount||0)+1;
          window.__bridgeFixture.lastChallengedFactor=factorId;
          if(localStorage.getItem("fixture-mfa-challenge-paused")==="1")
            await new Promise(resolve => { window.__bridgeFixture.resumeChallenge=resolve; });
          if(localStorage.getItem("fixture-mfa-challenge-offline")==="1")
            return {data:null,error:{message:"synthetic challenge failure"}};
          return {data:{id:"synthetic-challenge-"+window.__bridgeFixture.challengeCount},error:null};
        },
        verify: async ({factorId,challengeId,code}) => {
          window.__bridgeFixture.verifyCount=(window.__bridgeFixture.verifyCount||0)+1;
          // Persist only the synthetic call count because role revocation can reload this test page.
          localStorage.setItem("fixture-mfa-verify-count",String(window.__bridgeFixture.verifyCount));
          if(localStorage.getItem("fixture-mfa-verify-paused")==="1")
            await new Promise(resolve => { window.__bridgeFixture.resumeVerify=resolve; });
          if(!active()||!challengeId||code!=="654321"||
            factorId!==window.__bridgeFixture.lastChallengedFactor)
            return {data:null,error:{message:"synthetic verification failure"}};
          localStorage.setItem("fixture-mfa-aal","aal2");
          emit("TOKEN_REFRESHED");
          return {data:{},error:null};
        }
      },
      onAuthStateChange(fn) { handlers.add(fn); return { data: { subscription: { unsubscribe(){handlers.delete(fn);} } } }; },
      signOut: async () => { localStorage.removeItem(key); emit("SIGNED_OUT"); return { error: null }; }
    },
    from,
    async rpc(name, args) {
      if (!active()) return { error: { message: "인증이 필요합니다." } };
      if (name === "practicum_observer_access") {
        if (localStorage.getItem("fixture-observer-offline") === "1")
          return { data: null, error: { message: "synthetic observer service outage" } };
        if (localStorage.getItem("fixture-observer-denied") === "1")
          return { data: null, error: null };
        return { data: { login_id: "fixture-observer",
          scope_name: localStorage.getItem("fixture-observer-scope") || "재단 전체" } };
      }
      if (name === "practicum_observer_overview") return { data: { today: "2026-12-05",
        as_of: "2026-12-05T01:00:00Z", institution_options: [], cohort_options: [], institutions: [] } };
      if(name==="practicum_board"&&localStorage.getItem("fixture-foundation-overview")==="1"){
        if(args.p_cohort!=="fixture-cohort-ok")return {data:null,error:{message:"합성 미조회"}};
        const today=new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Seoul"});
        return {data:{can_manage:true,today,roster:[{id:"fixture-learner",name:"합성 개인 이름",account:"active",reviewer_id:"fixture-guide"}],
          items:[{person_id:"fixture-learner",status:"submitted",version:1,title:"합성 보고서"}]}};
      }
      const model = await getDemo();
      if (name === "practicum_home") return { data: [model.person] };
      if(name==="practicum_shared_list")return {data:[
        {id:"fixture-pdf",title:"PDF 공지",body:"안내",file_name:"일정.pdf",kind:"notice",audience_all:true,created_at:"2026-12-05T00:00:00Z"},
        {id:"fixture-hwp",title:"한글 공지",body:"안내",file_name:"양식.hwp",kind:"notice",audience_all:true,created_at:"2026-12-05T00:00:00Z"},
        {id:"fixture-hwpx",title:"한글 XML 공지",body:"안내",file_name:"양식.hwpx",kind:"notice",audience_all:true,created_at:"2026-12-05T00:00:00Z"}]};
      if(name==="practicum_shared_file")return {data:args.p_id==="fixture-pdf"?{name:"일정.pdf",type:"application/pdf",data:btoa("%PDF-1.4")}:
        args.p_id==="fixture-hwp"?{name:"양식.hwp",type:"application/x-hwp",data:"0M8R4KGxGuE="}:{name:"양식.hwpx",type:"application/hwp+zip",data:btoa("PKfixture")}};
      if (name === "practicum_item" && window.__bridgeFixture.itemOffline) return {error:{status:503,message:"synthetic read failure"}};
      if(name==="practicum_item"&&window.__bridgeFixture.saveMode==="submit-read-mismatch"){
        const result=await model.db.rpc(name,args||{});
        if(result.data?.version>0)return {data:{...result.data,status:"draft",version:0,versions:[],can_write:false}};
        return result;
      }
      if (name === "practicum_save"){
        localStorage.setItem("fixture-save-count", String(Number(localStorage.getItem("fixture-save-count") || 0) + 1));
        if(window.__bridgeFixture.saveMode==="before")return {error:{status:503,message:"synthetic response failure"}};
        const result=await model.db.rpc(name,args||{});
        if(window.__bridgeFixture.saveMode==="after"&&!result.error)return {error:{status:503,message:"synthetic response lost"}};
        if(window.__bridgeFixture.saveMode==="read-after"&&args.p_submit&&!result.error)window.__bridgeFixture.itemOffline=true;
        return result;
      }
      return model.db.rpc(name, args || {});
    }
  };
}};`;

const keys = {
  staff: "fixture-session:staff-default",
  trainee: "fixture-session:eorapshow-trainee-session",
  observer: "fixture-session:eorapshow-observer-session"
};

test.beforeEach(async ({ context }) => {
  await context.route("**/fixture-sdk.js", route => route.fulfill({
    status: 200, contentType: "text/javascript; charset=utf-8", body: sdk
  }));
  await context.route("https://bridge-fixture.supabase.co/**", route => route.abort());
});

async function seed(page, roles) {
  await page.goto("/healthz");
  await page.evaluate(names => names.forEach(key => localStorage.setItem(key, "active")), roles.map(role => keys[role]));
}

test("staff sign-out propagates to a second staff tab without ending trainee or observer sessions", async ({ page, context }) => {
  await seed(page, ["staff", "trainee", "observer"]);
  const second = await context.newPage();
  const trainee = await context.newPage();
  const observer = await context.newPage();
  await page.goto("/admin.html");
  await second.goto("/admin.html");
  await trainee.goto("/trainee.html");
  await observer.goto("/admin.html?mode=observer");
  await expect(page.locator("#app")).toBeVisible();
  await expect(second.locator("#app")).toBeVisible();
  await expect(trainee.getByText("가상 실습생", { exact: false }).first()).toBeVisible();
  await expect(observer.getByText("fixture-observer", { exact: false })).toBeVisible();
  expect(await Promise.all([page, trainee, observer].map(tab => tab.evaluate(() => window.__bridgeFixture.key)))).toEqual([keys.staff, keys.trainee, keys.observer]);
  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.locator("#login")).toBeVisible();
  await expect(second.locator("#login")).toBeVisible();
  await expect(second.locator("#identity")).toBeEmpty();
  await expect(second.locator("#content")).toBeEmpty();
  await expect(trainee.getByText("가상 실습생", { exact: false }).first()).toBeVisible();
  await expect(observer.getByText("fixture-observer", { exact: false })).toBeVisible();
  expect(await second.evaluate(k => [localStorage.getItem(k.trainee), localStorage.getItem(k.observer)], keys)).toEqual(["active", "active"]);
});

test("trainee remote sign-out removes unsaved text and shows the warning without caching the text", async ({ page, context }) => {
  // Keep the draft in the deterministic pre-autosave interval.
  await page.addInitScript(() => {
    const original = window.setTimeout.bind(window);
    window.setTimeout = (fn, delay, ...args) => original(fn, delay === 900 ? 60000 : delay, ...args);
  });
  await seed(page, ["trainee"]);
  const second = await context.newPage();
  await second.goto("/healthz");
  await page.goto("/trainee.html");
  await page.locator('article[data-diary-day="2026-12-05"]').getByRole("button", { name: "이어서 작성", exact: true }).click();
  const draft = "가상 미저장 검증 문장";
  await page.locator("textarea").first().fill(draft);
  await second.evaluate(key => localStorage.removeItem(key), keys.trainee);
  await expect(page.getByRole("heading", { name: "실습생 로그인" })).toBeVisible();
  await expect(page.getByText("저장되지 않은 내용이 있을 수 있습니다.", { exact: false })).toBeVisible();
  await expect(page.locator("textarea")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("fixture-save-count"))).toBeNull();
  expect(await page.evaluate(text => [localStorage, sessionStorage].some(store =>
    Object.keys(store).some(key => String(store.getItem(key)).includes(text))), draft)).toBe(false);
});

test("staff status change is rechecked on focus and removes the previous management view", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.goto("/admin.html");
  await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-status", "rejected");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.locator("#pending")).toBeVisible();
  await expect(page.locator("#pending-text")).toContainText("거절");
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("#content")).toBeEmpty();
});


test("staff token refresh failure locks management until access can be checked again", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.goto("/admin.html");
  await expect(page.locator("#app")).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("fixture-auth-offline", "1");
    window.__bridgeFixture.emit("TOKEN_REFRESHED");
  });
  await expect(page.locator("#access-check")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("#identity")).toBeEmpty();
  await page.evaluate(() => localStorage.removeItem("fixture-auth-offline"));
  await page.getByRole("button", { name: "권한 다시 확인" }).click();
  await expect(page.locator("#app")).toBeVisible();
  await expect(page.locator("#access-check")).toBeHidden();
  await expect(page.locator("#identity")).toContainText("검증용 직원");
});


test("observer logout propagates to both observer views without ending staff or trainee sessions", async ({ page, context }) => {
  await seed(page, ["staff", "trainee", "observer"]);
  const observerTrainee = await context.newPage();
  const staff = await context.newPage();
  const trainee = await context.newPage();
  await page.goto("/admin.html?mode=observer");
  await observerTrainee.goto("/trainee.html?mode=observer");
  await staff.goto("/admin.html");
  await trainee.goto("/trainee.html");
  await expect(page.getByText("fixture-observer", { exact: false })).toBeVisible();
  await expect(observerTrainee.getByText("fixture-observer", { exact: false })).toBeVisible();
  await expect(staff.locator("#app")).toBeVisible();
  await expect(trainee.getByText("가상 실습생", { exact: false }).first()).toBeVisible();

  await page.getByRole("button", { name: "로그아웃", exact: true }).click();
  await expect(page.getByRole("heading", { name: "운영 점검 로그인" })).toBeVisible();
  await expect(observerTrainee.getByRole("heading", { name: "운영 점검 로그인" })).toBeVisible();
  await expect(page.getByText("fixture-observer", { exact: false })).toHaveCount(0);
  await expect(observerTrainee.getByText("fixture-observer", { exact: false })).toHaveCount(0);
  await expect(staff.locator("#app")).toBeVisible();
  await expect(trainee.getByText("가상 실습생", { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(k => [localStorage.getItem(k.staff), localStorage.getItem(k.trainee), localStorage.getItem(k.observer)], keys))
    .toEqual(["active", "active", null]);
});


test("observer access removal on focus hides private overview and preserves other role sessions", async ({ page, context }) => {
  await seed(page, ["observer", "staff", "trainee"]);
  const staff = await context.newPage();
  const trainee = await context.newPage();
  await page.goto("/admin.html?mode=observer");
  await staff.goto("/admin.html");
  await trainee.goto("/trainee.html");
  await expect(page.getByText("fixture-observer", { exact: false })).toBeVisible();
  await page.bringToFront(); // The focus guard intentionally skips hidden tabs.
  await page.evaluate(() => {
    localStorage.setItem("fixture-observer-denied", "1");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByRole("heading", { name: "운영 점검 로그인" })).toBeVisible();
  await expect(page.getByText("fixture-observer", { exact: false })).toHaveCount(0);
  await expect(page.getByText("운영 점검 권한을 확인해 주세요.")).toBeVisible();
  await expect(staff.locator("#app")).toBeVisible();
  await expect(trainee.getByText("가상 실습생", { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), keys.observer)).toBeNull();
});

test("observer service outage locks existing overview and retry rebuilds authorized screen", async ({ page }) => {
  await seed(page, ["observer"]);
  await page.goto("/admin.html?mode=observer");
  await expect(page.getByText("fixture-observer", { exact: false })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("fixture-observer-offline", "1");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByRole("heading", { name: "운영 점검 권한 확인 필요" })).toBeVisible();
  await expect(page.getByText("fixture-observer", { exact: false })).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), keys.observer)).toBe("active");
  await page.evaluate(() => localStorage.removeItem("fixture-observer-offline"));
  await page.getByRole("button", { name: "권한 다시 확인" }).click();
  await expect(page.getByText("fixture-observer", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "운영 점검 권한 확인 필요" })).toHaveCount(0);
});

test("observer scope change forces a new login instead of showing stale organization scope", async ({ page }) => {
  await seed(page, ["observer"]);
  await page.goto("/admin.html?mode=observer");
  await expect(page.getByText("재단 전체", { exact: false })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("fixture-observer-scope", "기관 한정");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByRole("heading", { name: "운영 점검 로그인" })).toBeVisible();
  await expect(page.getByText("fixture-observer", { exact: false })).toHaveCount(0);
});

test("observer token refresh triggers access validation and local logout on revocation", async ({ page }) => {
  await seed(page, ["observer"]);
  await page.goto("/trainee.html?mode=observer");
  await expect(page.getByText("fixture-observer", { exact: false })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem("fixture-observer-denied", "1");
    window.__bridgeFixture.emit("TOKEN_REFRESHED");
  });
  await expect(page.getByRole("heading", { name: "운영 점검 로그인" })).toBeVisible();
  await expect(page.getByText("fixture-observer", { exact: false })).toHaveCount(0);
});


test("only active super admin sees the live read-only MFA readiness tab", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.goto("/admin.html");
  await expect(page.locator("#app")).toBeVisible();
  await expect(page.getByRole("button", { name: "계정 보안 점검" })).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem("fixture-staff-role","super_admin"));
  await page.reload();
  await expect(page.getByRole("button", { name: "계정 보안 점검" })).toBeVisible();
  expect(await page.evaluate(() => window.__bridgeFixture.mfaCalls || 0)).toBe(0);
});

test("super admin requests live MFA status on demand without changing authentication", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => localStorage.setItem("fixture-staff-role","super_admin"));
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await expect(page.getByRole("heading", { name: "최고관리자 MFA 사전점검" })).toBeVisible();
  expect(await page.evaluate(() => window.__bridgeFixture.mfaCalls || 0)).toBe(0);
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.getByText("검증된 인증 앱", { exact: false })).toBeVisible();
  await expect(page.locator("#content")).toContainText("0개");
  await expect(page.locator("#content")).toContainText("AAL1");
  await expect(page.locator("#content")).toContainText("서버 중요 RPC의 MFA 강제: 미적용");
  expect(await page.evaluate(() => window.__bridgeFixture.mfaCalls)).toBe(1);
});

test("MFA readiness reports verified and incomplete devices without showing factor IDs", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","2");
    localStorage.setItem("fixture-mfa-pending","1");
    localStorage.setItem("fixture-mfa-aal","aal2");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.locator("#content")).toContainText("검증된 인증 앱 2개");
  await expect(page.locator("#content")).toContainText("미완료 등록 1개");
  await expect(page.locator("#content")).toContainText("AAL2");
  await expect(page.locator("#content")).not.toContainText("synthetic-private-factor-");
  await expect(page.locator("#content")).not.toContainText("sensitive-synthetic-factor-name");
  await expect(page.locator("#content")).toContainText("서버 중요 RPC의 MFA 강제: 미적용");
});

test("MFA service outage reports unknown status, never falsely reports no devices", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-offline","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.locator("#content")).toContainText("MFA 상태를 확인할 수 없습니다.");
  await expect(page.locator("#content")).not.toContainText("검증된 인증 앱 0개");
  await page.evaluate(() => localStorage.removeItem("fixture-mfa-offline"));
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.locator("#content")).toContainText("현재 세션 인증수준 AAL1");
});

test("MFA readiness blocks immediately if the currently signed-in admin role was removed", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => localStorage.setItem("fixture-staff-role","super_admin"));
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.evaluate(() => localStorage.setItem("fixture-staff-role","viewer"));
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.locator("#access-check")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  expect(await page.evaluate(() => window.__bridgeFixture.mfaCalls || 0)).toBe(0);
});


test("optional MFA step-up is not invoked when checking current security status", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","2");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "현재 세션 추가 인증" })).toHaveCount(0);
  expect(await page.evaluate(() => [window.__bridgeFixture.challengeCount || 0,window.__bridgeFixture.verifyCount || 0]))
    .toEqual([0,0]);
});

test("admin may explicitly step up a verified backup factor from AAL1 to AAL2", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","2");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" }).click();
  await page.getByLabel("인증 앱 선택").selectOption("1");
  await page.getByLabel("인증 앱의 6자리 코드").fill("654321");
  await page.getByRole("button", { name: "추가 인증 확인" }).click();
  await expect(page.locator("#content")).toContainText("현재 세션 인증수준 AAL2");
  await expect(page.locator("#content")).toContainText("서버 중요 RPC의 MFA 강제: 미적용");
  await expect(page.getByRole("heading", { name: "현재 세션 추가 인증" })).toHaveCount(0);
  expect(await page.evaluate(() => [
    window.__bridgeFixture.lastChallengedFactor,
    window.__bridgeFixture.challengeCount,
    window.__bridgeFixture.verifyCount,
    localStorage.getItem("fixture-mfa-aal")
  ])).toEqual(["synthetic-private-factor-1",1,1,"aal2"]);
  expect(await page.evaluate(() => [localStorage,sessionStorage].some(store =>
    Object.keys(store).some(key => String(store.getItem(key)).includes("654321"))))).toBe(false);
});

test("MFA step-up incorrect code is rejected and the input is cleared before retry", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" }).click();
  await page.getByLabel("인증 앱의 6자리 코드").fill("999999");
  await page.getByRole("button", { name: "추가 인증 확인" }).click();
  await expect(page.getByText("추가 인증을 완료하지 못했습니다.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("인증 앱의 6자리 코드")).toHaveValue("");
  await expect(page.locator("#content")).toContainText("현재 세션 인증수준 AAL1");
  await page.getByLabel("인증 앱의 6자리 코드").fill("654321");
  await page.getByRole("button", { name: "추가 인증 확인" }).click();
  await expect(page.locator("#content")).toContainText("현재 세션 인증수준 AAL2");
  expect(await page.evaluate(() => window.__bridgeFixture.challengeCount)).toBe(2);
});

test("MFA step-up cancellation makes no challenge or verification calls", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" }).click();
  await page.getByLabel("인증 앱의 6자리 코드").fill("654321");
  await page.getByRole("button", { name: "추가 인증 취소" }).click();
  await expect(page.getByRole("heading", { name: "현재 세션 추가 인증" })).toHaveCount(0);
  expect(await page.evaluate(() => [
    window.__bridgeFixture.challengeCount || 0, window.__bridgeFixture.verifyCount || 0
  ])).toEqual([0,0]);
});

test("MFA step-up never verifies a code when administrator authorization is revoked", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" }).click();
  await page.evaluate(() => localStorage.setItem("fixture-staff-role","viewer"));
  await page.getByLabel("인증 앱의 6자리 코드").fill("654321");
  await page.getByRole("button", { name: "추가 인증 확인" }).click();
  await expect(page.locator("#access-check")).toBeVisible();
  expect(await page.evaluate(() => [
    window.__bridgeFixture.challengeCount || 0,window.__bridgeFixture.verifyCount || 0
  ])).toEqual([0,0]);
});

test("already AAL2 administrator has no unnecessary step-up form", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","2");
    localStorage.setItem("fixture-mfa-aal","aal2");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await expect(page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" })).toHaveCount(0);
  expect(await page.evaluate(() => window.__bridgeFixture.challengeCount || 0)).toBe(0);
});


test("MFA status never exposes stale factor counts after super-admin withdrawal during lookup", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","2");
    localStorage.setItem("fixture-mfa-factors-paused","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.waitForFunction(() => typeof window.__bridgeFixture.resumeFactors === "function");
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","viewer");
    window.__bridgeFixture.resumeFactors();
  });
  await expect(page.locator("#access-check")).toBeVisible();
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("#content")).not.toContainText("검증된 인증 앱 2개");
});

test("MFA step-up rejects a stale challenge if super-admin role is revoked while issuing it", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","1");
    localStorage.setItem("fixture-mfa-challenge-paused","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" }).click();
  await page.getByLabel("인증 앱의 6자리 코드").fill("654321");
  await page.getByRole("button", { name: "추가 인증 확인" }).click();
  await page.waitForFunction(() => typeof window.__bridgeFixture.resumeChallenge === "function");
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","viewer");
    window.__bridgeFixture.resumeChallenge();
  });
  await expect(page.locator("#access-check")).toBeVisible();
  expect(await page.evaluate(() => [
    window.__bridgeFixture.challengeCount||0,window.__bridgeFixture.verifyCount||0
  ])).toEqual([1,0]);
});

test("MFA step-up cannot report privileged readiness after role withdrawal during verification", async ({ page }) => {
  await seed(page, ["staff"]);
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","super_admin");
    localStorage.setItem("fixture-mfa-verified","1");
    localStorage.setItem("fixture-mfa-verify-paused","1");
  });
  await page.goto("/admin.html");
  await page.getByRole("button", { name: "계정 보안 점검" }).click();
  await page.getByRole("button", { name: "현재 MFA 상태 확인" }).click();
  await page.getByRole("button", { name: "등록된 인증 앱으로 추가 인증" }).click();
  await page.getByLabel("인증 앱의 6자리 코드").fill("654321");
  await page.getByRole("button", { name: "추가 인증 확인" }).click();
  await page.waitForFunction(() => typeof window.__bridgeFixture.resumeVerify === "function");
  await page.evaluate(() => {
    localStorage.setItem("fixture-staff-role","viewer");
    window.__bridgeFixture.resumeVerify();
  });
  await expect(page.locator("#app")).toBeHidden();
  await expect(page.locator("#content")).not.toContainText("현재 세션의 추가 인증(AAL2)이 완료되었습니다.");
  expect(await page.evaluate(() => Number(localStorage.getItem("fixture-mfa-verify-count")||0))).toBe(1);
});

async function openRecoveryFixture(page){
  await page.addInitScript(()=>{
    const original=window.setTimeout.bind(window);
    window.setTimeout=(fn,delay,...args)=>original(fn,delay===900?60000:delay,...args);
  });
  await seed(page,["trainee"]);
  await page.goto("/trainee.html");
  await page.locator('article[data-diary-day="2026-12-05"]').getByRole("button",{name:"이어서 작성",exact:true}).click();
  await expect(page.locator("textarea").first()).toBeVisible();
}
const saveCount=page=>page.evaluate(()=>Number(localStorage.getItem("fixture-save-count")||0));
test("save failure before commit permits explicit retry but no automatic retransmission",async({page})=>{
  await openRecoveryFixture(page);
  await page.evaluate(()=>window.__bridgeFixture.saveMode="before");
  await page.locator("textarea").first().fill("합성 저장 실패 전");
  await page.getByRole("button",{name:"임시저장",exact:true}).click();
  await expect(page.getByRole("button",{name:"서버 저장 상태 확인",exact:true})).toBeVisible();
  expect(await saveCount(page)).toBe(1);
  await page.getByRole("button",{name:"제출하기",exact:true}).click();
  expect(await saveCount(page)).toBe(1);
  await page.evaluate(()=>window.__bridgeFixture.saveMode=null);
  await page.getByRole("button",{name:"서버 저장 상태 확인",exact:true}).click();
  await expect(page.getByText("최신 서버 개정번호가 일치합니다.",{exact:false})).toBeVisible();
  expect(await saveCount(page)).toBe(1);
  await page.getByRole("button",{name:"임시저장",exact:true}).click();
  await expect(page.getByText("저장됨 ·",{exact:false})).toBeVisible();
  expect(await saveCount(page)).toBe(2);
});
test("lost response after commit recognizes equal record without duplicate write",async({page})=>{
  await openRecoveryFixture(page);
  await page.evaluate(()=>window.__bridgeFixture.saveMode="after");
  await page.locator("textarea").first().fill("합성 저장 성공 응답 유실");
  await page.getByRole("button",{name:"임시저장",exact:true}).click();
  await expect(page.getByRole("button",{name:"서버 저장 상태 확인",exact:true})).toBeVisible();
  await page.evaluate(()=>window.__bridgeFixture.saveMode=null);
  await page.getByRole("button",{name:"서버 저장 상태 확인",exact:true}).click();
  await expect(page.getByText("최신 서버 기록과 현재 입력이 일치합니다.",{exact:false})).toBeVisible();
  expect(await saveCount(page)).toBe(1);
  await page.getByRole("button",{name:"목록으로",exact:true}).click();
  await expect(page.getByRole("button",{name:"이어서 작성",exact:true}).first()).toBeVisible();
  expect(await saveCount(page)).toBe(1);
});
test("conflicting local changes remain until user explicitly opens latest server record",async({page})=>{
  await openRecoveryFixture(page);
  await page.evaluate(()=>window.__bridgeFixture.saveMode="after");
  await page.locator("textarea").first().fill("합성 서버 저장 값");
  await page.getByRole("button",{name:"임시저장",exact:true}).click();
  await expect(page.getByRole("button",{name:"서버 저장 상태 확인",exact:true})).toBeVisible();
  await page.locator("textarea").first().fill("합성 추가 입력");
  await page.evaluate(()=>window.__bridgeFixture.saveMode=null);
  await page.getByRole("button",{name:"서버 저장 상태 확인",exact:true}).click();
  await expect(page.getByText("현재 입력과 다른 항목 1개.",{exact:false})).toBeVisible();
  const latest=page.getByRole("button",{name:"최신 서버 기록 열기",exact:true});
  await expect(latest).toBeVisible();
  page.once("dialog",d=>d.dismiss());
  await latest.click();
  await expect(page.locator("textarea").first()).toHaveValue("합성 추가 입력");
  page.once("dialog",d=>d.accept());
  await latest.click();
  await expect(page.locator("textarea").first()).toHaveValue("합성 서버 저장 값");
  expect(await saveCount(page)).toBe(1);
});
test("paused editor can cancel exit or sign out without a second write",async({page})=>{
  await openRecoveryFixture(page);
  await page.evaluate(()=>window.__bridgeFixture.saveMode="before");
  await page.locator("textarea").first().fill("합성 미저장 입력");
  await page.getByRole("button",{name:"임시저장",exact:true}).click();
  await expect(page.getByRole("button",{name:"서버 저장 상태 확인",exact:true})).toBeVisible();
  page.once("dialog",d=>d.dismiss());
  await page.getByRole("button",{name:"목록으로",exact:true}).click();
  await expect(page.locator("textarea").first()).toHaveValue("합성 미저장 입력");
  page.once("dialog",d=>d.accept());
  await page.getByRole("button",{name:"로그아웃",exact:true}).click();
  await expect(page.getByRole("heading",{name:"실습생 로그인"})).toBeVisible();
  expect(await saveCount(page)).toBe(1);
  expect(await page.evaluate(()=>[localStorage,sessionStorage].some(store=>Object.keys(store).some(key=>String(store.getItem(key)).includes("합성 미저장 입력"))))).toBe(false);
});
test("confirmed submission followed by read failure recovers without resubmission",async({page})=>{
  await openRecoveryFixture(page);
  await page.evaluate(()=>window.__bridgeFixture.saveMode="read-after");
  page.once("dialog",d=>d.accept());
  await page.getByRole("button",{name:"제출하기",exact:true}).click();
  await expect(page.getByText("제출 응답은 확인했으나 최신 화면을 불러오지 못했습니다.",{exact:false})).toBeVisible();
  expect(await saveCount(page)).toBe(1);
  await page.evaluate(()=>window.__bridgeFixture.itemOffline=false);
  await page.getByRole("button",{name:"서버 저장 상태 확인",exact:true}).click();
  await expect(page.getByText("제출 및 검토 이력",{exact:false}).first()).toBeVisible();
  expect(await page.locator("textarea").count()).toBe(0);
  expect(await saveCount(page)).toBe(1);
});

test("foundation report prints aggregate scope and partial warning without individual names",async({page})=>{
  await seed(page,["staff"]);
  await page.evaluate(()=>{
    localStorage.setItem("fixture-staff-role","foundation_admin");
    localStorage.setItem("fixture-foundation-overview","1");
  });
  await page.goto("/admin.html");
  const nav=page.locator("#tabs");
  await expect(nav.getByRole("group",{name:"실습 운영"}).getByRole("button")).toHaveText(["홈","운영","명단","공지","설문","현황","실적"]);
  await expect(nav.getByRole("button",{name:"보태기",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"운영",exact:true}).click();
  await page.getByRole("button",{name:"강의 담당자 관리",exact:true}).click();
  await expect(page.getByRole("heading",{name:"강의 담당자",exact:true})).toBeVisible();
  await expect(nav.getByRole("button",{name:"운영",exact:true})).toHaveAttribute("aria-current","page");
  await page.getByRole("button",{name:"운영으로 돌아가기",exact:true}).click();
  await expect(page.getByRole("button",{name:"강의 담당자 관리",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"현황",exact:true}).click();
  await page.getByLabel("실습 연도",{exact:true}).fill("2026");
  await page.getByRole("button",{name:"선택 연도 운영현황 조회",exact:true}).click();
  await expect(page.getByText("조회 성공 1 / 2차수",{exact:false}).first()).toBeVisible();
  await page.evaluate(()=>{window.print=()=>{};});
  await page.getByRole("button",{name:"기관별 운영현황 인쇄",exact:true}).click();
  const print=page.locator(".pr-print-only");
  await expect(print).toContainText("부분 집계");
  await expect(print).toContainText("미조회 1차수");
  await expect(print).toContainText("2026년");
  await expect(print).toContainText("검증 기관");
  await expect(print).not.toContainText("합성 개인 이름");
  await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
  await expect(print).toHaveCount(0);
  await page.getByLabel("실습 연도",{exact:true}).fill("2027");
  await expect(page.getByRole("button",{name:"기관별 운영현황 인쇄",exact:true})).toHaveCount(0);
});

test("read-only draft response does not prove an acknowledged submission",async({page})=>{
  await openRecoveryFixture(page);
  await page.evaluate(()=>window.__bridgeFixture.saveMode="submit-read-mismatch");
  page.once("dialog",d=>d.accept());
  await page.getByRole("button",{name:"제출하기",exact:true}).click();
  await expect(page.getByText("제출 응답은 확인했으나 최신 화면을 불러오지 못했습니다.",{exact:false})).toBeVisible();
  await expect(page.locator("textarea").first()).toBeVisible();
  await page.getByRole("button",{name:"서버 저장 상태 확인",exact:true}).click();
  await expect(page.getByText("제출 응답과 최신 제출 이력이 일치하지 않습니다.",{exact:false})).toBeVisible();
  expect(await saveCount(page)).toBe(1);
  await page.evaluate(()=>window.__bridgeFixture.saveMode=null);
  await page.getByRole("button",{name:"서버 저장 상태 확인",exact:true}).click();
  await expect(page.getByText("제출 및 검토 이력",{exact:false}).first()).toBeVisible();
  await expect(page.locator("textarea")).toHaveCount(0);
  expect(await saveCount(page)).toBe(1);
});

test("shared notices provide native PDF links and download-only Hancom files without sandbox iframe",async({page})=>{
  await seed(page,["trainee"]);
  await page.goto("/trainee.html");
  await page.getByRole("button",{name:"공지·자료실",exact:true}).click();
  await page.getByText("[전체 기관 공지] PDF 공지",{exact:true}).click();
  await page.getByRole("button",{name:"첨부 열람 · 일정.pdf"}).click();
  const open=page.getByRole("link",{name:"PDF 새 탭에서 열기"});
  await expect(open).toHaveAttribute("target","_blank");
  await expect(open).toHaveAttribute("rel","noopener noreferrer");
  const href=await open.getAttribute("href");
  expect(href).toMatch(/^blob:/);
  expect(await page.evaluate(async url=>(await fetch(url)).headers.get("content-type"),href)).toBe("application/pdf");
  await expect(page.locator("details iframe")).toHaveCount(0);
  await expect(page.getByRole("link",{name:"파일 내려받기"})).toHaveAttribute("download","일정.pdf");
  await page.getByText("[전체 기관 공지] PDF 공지",{exact:true}).click();
  await expect(open).toHaveCount(0);
  for(const [title,file] of [["한글 공지","양식.hwp"],["한글 XML 공지","양식.hwpx"]]){
    await page.getByText("[전체 기관 공지] "+title,{exact:true}).click();
    await page.getByRole("button",{name:"첨부 열람 · "+file}).click();
    const download=page.getByRole("link",{name:"파일 내려받기"});
    await expect(download).toHaveAttribute("download",file);
    expect(await page.evaluate(async url=>(await fetch(url)).headers.get("content-type"),await download.getAttribute("href"))).toBe("application/octet-stream");
    await expect(open).toHaveCount(0);
    await page.getByText("[전체 기관 공지] "+title,{exact:true}).click();
  }
});

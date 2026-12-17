const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { Script, runInNewContext } = require("node:vm");

const read = (path, encoding = "utf8") => readFileSync(resolve(__dirname, "..", path), encoding);

for (const path of ["portal-entry.js", "staff-guide.js", "staff-guide-data.js", "manual-online.js",
  "practicum-observer.js", "trainee.js"]) {
  test(path + " syntax", () => assert.doesNotThrow(() => new Script(read(path), { filename: path })));
}

test("the entrance and staff home do not request manual bodies or HWPX files", async () => {
  const index = read("index.html");
  const entry = read("portal-entry.js");
  assert.match(index, /<script defer src="portal-entry\.js/);
  assert.doesNotMatch(index, /site-data-|staff-guide-data\.js|manual-baseline\.json|manual-online\.js/);
  assert.ok(Buffer.byteLength(index + entry) < 60000, "entrance stays within its HTML and JS budget");

  const requested = [];
  const listeners = new Map();
  const location = { hash: "", search:"" };
  const status = {setAttribute(){},replaceChildren(...nodes){this.content=nodes;},append(){},addEventListener(){},remove(){}};
  const document = {
    createElement: () => ({ setAttribute() {}, remove() {}, addEventListener(){}, replaceChildren(...nodes){this.content=nodes;} }),
    getElementById: () => status,
    addEventListener(){},
    head: { append(script) { requested.push(script.src); script.onload(); } }
  };
  let active=false;
  const window = {
    EORAPSHOW_CONFIG:{url:"https://bridge-fixture.supabase.co",publishableKey:"sb_publishable_fixture"},
    supabase:{createClient:()=>({auth:{getUser:async()=>({data:{user:active?{id:"staff"}:null}}),onAuthStateChange(){}},
      from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{user_id:"staff",role:"instructor",status:"active",institution_id:"one"}})})})})})},
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name) { listeners.delete(name); },
    setInterval(){}
  };
  runInNewContext(entry, { document, location, window, console,URLSearchParams });
  assert.deepEqual(requested, []);

  location.hash = "#home";
  listeners.get("hashchange")();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requested, ["./supabase-config.js"]);
  active=true;
  listeners.get("hashchange")();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requested, ["./supabase-config.js","./staff-guide-data.js?v=1", "./staff-guide.js?v=5"]);
  assert.match(read("staff-guide.js"), /fetch\("\.\/manual-baseline\.json\?v=1"/);
});

test("the staff catalog keeps its chapters and all eleven downloadable HWPX forms", () => {
  const window = {};
  runInNewContext(read("staff-guide-data.js"), { window });
  const { catalog, sections, forms } = window.EORAPSHOW_GUIDE_DATA;
  const manual = JSON.parse(read("manual-baseline.json"));
  assert.equal(catalog.length, 43);
  assert.equal(manual.length, 23);
  assert.equal(JSON.stringify(sections.map(row => row.id)), JSON.stringify(manual.map(row => row.id)));
  assert.ok(sections.every(row => !("text" in row)));
  assert.ok(manual.every(row => row.text.length > 0));
  assert.equal(forms.length, 11);
  for (const form of forms) {
    assert.ok(!("file" in form));
    assert.match(form.asset, /^assets\/forms\/3-\d{1,2}\.hwpx$/);
    assert.deepEqual(Array.from(read(form.asset, null).subarray(0, 4)), [80, 75, 3, 4]);
  }
});

test("trainee account links use the current BRIDGE address and support environment configuration", () => {
  const source = read("backend/practicum-invite/index.js");
  assert.match(source, /PUBLIC_SITE_URL/);
  assert.match(source, /https:\/\/sosayouth\.github\.io\/BRIDGE\//);
  assert.doesNotMatch(source, /github\.io\/eorapshow\/trainee\.html/);
  assert.match(source, /new URL\("trainee\.html", base\)/);
});

function createDemo() {
  const source = read("practicum-demo.js").replaceAll("export function ", "function ");
  const makeDemo = runInNewContext(source + "\ncreateDemo;", { structuredClone });
  return makeDemo("2026-12-04", () => 480);
}

test("demo drafts, review requests and re-submissions retain separate versions", async () => {
  const demo = createDemo();
  const diary = demo.progress().items.find(item => item.id === "demo-today");
  const submit = await demo.db.rpc("practicum_save", {
    p_work: diary.id, p_revision: diary.revision, p_submit: true, p_body: diary.draft
  });
  assert.ok(!submit.error);
  assert.equal(demo.progress().items[0].status, "submitted");

  assert.throws(() => demo.review(diary.id, "changes", " "), /보완할 내용을/);
  demo.review(diary.id, "changes", "역할과 배운 점을 한 문장으로 덧붙여 주세요.");
  const pending = demo.progress().items[0];
  assert.equal(pending.status, "changes");
  assert.equal(pending.versions[0].outcome, "changes");
  const delta = { ...pending.draft, learning: "참가자의 의견을 들으며 안내 방식을 바꾸었습니다." };
  const draft = await demo.db.rpc("practicum_save", {
    p_work: diary.id, p_revision: pending.revision, p_submit: false, p_body: delta
  });
  assert.equal(demo.progress().items[0].version, 1);
  const resubmit = await demo.db.rpc("practicum_save", {
    p_work: diary.id, p_revision: draft.data.revision, p_submit: true, p_body: delta
  });
  assert.ok(!resubmit.error);

  demo.review(diary.id, "reviewed", "검토를 마쳤습니다.");
  const reviewed = demo.progress().items[0];
  assert.equal(reviewed.status, "reviewed");
  assert.equal(reviewed.versions.length, 2);
  assert.equal(reviewed.versions[0].body.learning, delta.learning);
  assert.equal(reviewed.versions[1].outcome, "changes");
  assert.equal(reviewed.minutes, 480);
  assert.equal(createDemo().progress().items[0].status, "draft");
});

test("demo rejects activity outside its fixture and stale writes", async () => {
  const demo = createDemo();
  const item = demo.progress().items[0];
  for (const [action, fields] of [
    ["attendance_stamp", { p_person: demo.person.id }],
    ["student", { p_person: "production-id" }],
    ["item", { p_work: "production-record" }],
    ["save", { p_work: item.id, p_revision: 0, p_submit: true, p_body: item.draft }]
  ]) {
    const response = await demo.db.rpc("practicum_" + action, fields);
    assert.ok(response.error, action);
  }
  assert.equal(demo.progress().items[0].status, "draft");
});

test("the practice diary uses the main print template and sign-off fields", () => {
  function node(tagName) {
    return {
      tagName, children: [], textContent: "",
      classList: { add() {}, remove() {} },
      setAttribute() {},
      append(...children) { this.children.push(...children); },
      addEventListener(_name, handler) { this.click = handler; }
    };
  }
  function textOf(value) {
    return typeof value === "string" ? value : value.textContent + " " + value.children.map(textOf).join(" ");
  }
  const document = { createElement: node, body: node("body") };
  let printed = "";
  const window = { addEventListener() {}, print() { printed = textOf(document.body); } };
  runInNewContext(read("practicum-ui.js"), { document, window });
  const demo = createDemo();
  const printedItem = demo.progress().items.find(work => work.status === "reviewed");
  const section = window.EorapPracticum.versionList(demo.db, printedItem, node("p"), demo.person);
  section.children.find(child => child.tagName === "details").children
    .find(child => child.tagName === "button" && child.textContent === "인쇄 / PDF 저장").click();
  for (const label of ["연습용 청소년센터", "실습기간", "실습일", "실습시간", "제출일", "담당", "부장", "센터장", "8시간", "서명/인"]) {
    assert.ok(printed.includes(label), label);
  }
});


test("manager print output honors independent approval and report-feedback options", () => {
  function node(tagName) {
    return {tagName,children:[],textContent:"",setAttribute(){},
      append(...children){this.children.push(...children);}};
  }
  const textOf = value => typeof value==="string"?value:value.textContent+" "+value.children.map(textOf).join(" ");
  const document={createElement:node};
  const window={};
  runInNewContext(read("practicum-ui.js"),{document,window});
  const ui=window.EorapPracticum;
  const demo=createDemo();
  const diary=demo.progress().items.find(work=>work.day&&work.status==="reviewed");
  const version={...diary.versions[0],body:{...diary.versions[0].body,mentor_interview:"면담에서 배운 점"},
    feedback:"과거 온라인 지도자 의견"};
  const diaryPaper=textOf(ui.printDocument(diary,version,demo.person,{showApproval:false}));
  assert.ok(diaryPaper.includes("면담에서 배운 점"));
  assert.ok(diaryPaper.includes("서명/인"));
  assert.ok(!diaryPaper.includes("결재"));
  assert.ok(!diaryPaper.includes("과거 온라인 지도자 의견"));
  const custom=textOf(ui.printDocument(diary,version,demo.person,{titles:["담당자","팀장","관장"]}));
  assert.ok(custom.includes("팀장")&&custom.includes("관장"));
  assert.ok(!custom.includes("부장"));
  const report=demo.progress().items.find(work=>!work.day);
  const reportVersion={number:1,body:{overview:"운영 현황"},feedback:"보고서 지도자 의견"};
  assert.ok(textOf(ui.printDocument(report,reportVersion,demo.person,{showReportFeedback:true})).includes("보고서 지도자 의견"));
  const reportPaper=textOf(ui.printDocument(report,reportVersion,demo.person,{showApproval:false,showReportFeedback:false}));
  assert.ok(!reportPaper.includes("보고서 지도자 의견")&&!reportPaper.includes("결재"));
  assert.equal(ui.normalizePrintSettings({titles:["a","b","c","d","e","f"]}).titles.length,5);
});

// Edge-function contract tests: mocked HTTP only, no live accounts or database writes.
function inviteHarness({ site, responses = [] } = {}) {
  const calls = [];
  let handler;
  const env = {
    SUPABASE_URL: "https://example.invalid",
    SUPABASE_ANON_KEY: "mock-anon",
    SUPABASE_SERVICE_ROLE_KEY: "mock-service"
  };
  if (site !== undefined) env.PUBLIC_SITE_URL = site;
  runInNewContext(read("backend/practicum-invite/index.js"), {
    Deno: { env: { get: key => env[key] }, serve: fn => { handler = fn; } },
    URL, URLSearchParams, Response,
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body || "{}") });
      const result = responses.shift();
      assert.ok(result, "unexpected upstream request");
      return new Response(JSON.stringify(result.body), { status: result.status });
    }
  });
  const post = (body, { origin = "https://sosayouth.github.io", auth = "Bearer mock-staff", method = "POST" } = {}) => {
    const headers = { origin, "content-type": "application/json" };
    if (auth) headers.authorization = auth;
    return handler(new Request("https://example.invalid/function", {
      method, headers, ...(method === "POST" ? { body: JSON.stringify(body) } : {})
    }));
  };
  return { calls, post };
}
const invitePerson = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const inviteCohort = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const inviteInput = { personId: invitePerson, email: "mock@example.invalid" };

test("invitation link uses BRIDGE path and keeps token in fragment", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { email: inviteInput.email, existing: false, ticket: "fake-ticket" } },
    { status: 200, body: { hashed_token: "mock-token" } }
  ] });
  const response = await h.post(inviteInput);
  assert.equal(response.status, 200);
  const result = await response.json();
  const url = new URL(result.url);
  assert.equal(url.origin + url.pathname, "https://sosayouth.github.io/BRIDGE/trainee.html");
  assert.equal(url.search, "");
  assert.equal(new URLSearchParams(url.hash.slice(1)).get("setup_token"), "mock-token");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_issue_invite"));
  assert.ok(h.calls[1].url.endsWith("/admin/generate_link"));
});

test("reset link honors configured HTTPS site and uses reset fragment", async () => {
  const h = inviteHarness({ site: "https://bridge.example.invalid/practice", responses: [
    { status: 200, body: inviteInput.email },
    { status: 200, body: { hashed_token: "mock-reset" } }
  ] });
  const response = await h.post({ action: "reset", personId: invitePerson, cohortId: inviteCohort }, { origin: "https://bridge.example.invalid" });
  assert.equal(response.status, 200);
  const url = new URL((await response.json()).url);
  assert.equal(url.origin + url.pathname, "https://bridge.example.invalid/practice/trainee.html");
  assert.equal(new URLSearchParams(url.hash.slice(1)).get("reset_token"), "mock-reset");
  assert.equal(response.headers.get("access-control-allow-origin"), "https://bridge.example.invalid");
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_account_link_target"));
});

test("untrusted origin and anonymous invitation cannot call upstream", async () => {
  const h = inviteHarness();
  assert.equal((await h.post(inviteInput, { origin: "https://untrusted.example.invalid" })).status, 403);
  assert.equal((await h.post(inviteInput, { auth: null })).status, 401);
  assert.equal(h.calls.length, 0);
});

test("RPC denial prevents privileged link generation", async () => {
  const h = inviteHarness({ responses: [{ status: 403, body: {} }] });
  assert.equal((await h.post(inviteInput)).status, 403);
  assert.equal(h.calls.length, 1);
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_issue_invite"));
});

test("non-HTTPS site falls back to the canonical BRIDGE origin", async () => {
  const h = inviteHarness({ site: "http://untrusted.example.invalid" });
  const response = await h.post({}, { method: "OPTIONS" });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://sosayouth.github.io");
  assert.equal(h.calls.length, 0);
});


test("admin authentication scripts parse and do not expose raw sign-in errors", () => {
  const source = read("admin.js");
  assert.doesNotThrow(() => new Script(source, { filename: "admin.js" }));
  assert.doesNotMatch(source, /"로그인 실패: "\s*\+\s*result\.error\.message/);
  assert.match(source, /로그아웃을 완료하지 못했습니다/);
  assert.match(source, /result\.error\.status===429/);
});

test("trainee login clears the password input before either authentication route", () => {
  const source = read("trainee.js");
  const start = source.indexOf("const suppliedPassword = password.value;");
  const clear = source.indexOf('password.value = "";', start);
  const email = source.indexOf("password: suppliedPassword", clear);
  const phone = source.indexOf("password: suppliedPassword", email + 1);
  assert.ok(start >= 0 && clear > start && email > clear && phone > email);
});

test("malformed activation request is rejected before authentication", async () => {
  const h = inviteHarness();
  const response = await h.post({ action: "activate", tokenHash: "", type: "invite" }, { auth: null });
  assert.equal(response.status, 400);
  assert.equal(h.calls.length, 0);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("unauthorized reset cannot generate a privileged recovery link", async () => {
  const h = inviteHarness({ responses: [{ status: 403, body: {} }] });
  const response = await h.post({ action: "reset", personId: invitePerson, cohortId: inviteCohort });
  assert.equal(response.status, 403);
  assert.equal(h.calls.length, 1);
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_account_link_target"));
});

test("failed link generation never returns a link or token", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { email: inviteInput.email, existing: false, ticket: "fake-ticket" } },
    { status: 503, body: { message: "mock upstream unavailable" } }
  ] });
  const response = await h.post(inviteInput);
  assert.equal(response.status, 502);
  const result = await response.json();
  assert.equal(result.url, undefined);
  assert.equal(result.access_token, undefined);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("unsupported methods never reach upstream authentication", async () => {
  const h = inviteHarness();
  assert.equal((await h.post({}, { method: "GET" })).status, 405);
  assert.equal(h.calls.length, 0);
});


test("staff sign-out event clears private UI before page reload", () => {
  const source = read("admin.js");
  assert.doesNotThrow(() => new Script(source));
  const start = source.indexOf('if(event==="SIGNED_OUT"){');
  assert.ok(start >= 0);
  const end = source.indexOf('if(event!=="PASSWORD_RECOVERY")', start);
  assert.ok(end > start);
  const block = source.slice(start, end);
  for (const marker of ['show("login")', '$("identity").textContent=""', '$("content").replaceChildren()', 'form.replaceChildren()', 'profile:null', 'location.reload()']) {
    assert.ok(block.includes(marker), marker);
  }
  assert.ok(block.indexOf('$("content").replaceChildren()') < block.indexOf('location.reload()'));
});

test("trainee sign-out stops queued autosave and clears personal state", () => {
  const source = read("trainee.js");
  assert.doesNotThrow(() => new Script(source));
  assert.match(source, /if \(stopped\) throw new Error/);
  assert.match(source, /function stop\(\)\s*\{\s*stopped\s*=\s*true;\s*clearTimeout\(timer\);\s*submittedAck\s*=\s*null;\s*\}/);
  assert.match(source, /dirty:[^\n]+\n\s*stop\s*\n\s*\};/);
  const start = source.indexOf('if (event !== "SIGNED_OUT") return;');
  assert.ok(start >= 0);
  const end = source.indexOf('const hash = new URLSearchParams', start);
  assert.ok(end > start);
  const block = source.slice(start, end);
  for (const marker of ['state.editor?.stop()', 'person: null', 'progress: null', 'box.replaceChildren()', 'location.reload()']) {
    assert.ok(block.includes(marker), marker);
  }
  assert.ok(block.indexOf('state.editor?.stop()') < block.indexOf('location.reload()'));
  assert.match(block, /sessionStorage\.setItem\("bridge-trainee-unsaved-warning", "1"\)/);
  assert.doesNotMatch(block, /localStorage\.setItem/);
});

test("session guard scripts are cache-versioned in both login pages", () => {
  const admin = read("admin.html").match(/admin\.js\?v=(\d+)\.(\d+)"/);
  const trainee = read("trainee.html").match(/trainee\.js\?v=(\d+)"/);
  assert.ok(admin && (Number(admin[1]) > 1 || (Number(admin[1]) === 1 && Number(admin[2]) >= 14)), "staff cache version includes session guard");
  assert.ok(trainee && Number(trainee[1]) >= 16, "trainee cache version includes session guard");
});


function phoneLoginHarness(responses = []) {
  let handler;
  const calls = [];
  const env = {
    SUPABASE_URL: "https://mock-supabase.invalid",
    SUPABASE_ANON_KEY: "synthetic-anon",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service"
  };
  runInNewContext(read("backend/practicum-phone-login/index.js"), {
    Deno: { env: { get: key => env[key] }, serve: fn => { handler = fn; } },
    Response,
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body || "{}") });
      const result = responses.shift();
      assert.ok(result, "unexpected upstream request");
      return new Response(JSON.stringify(result.body || {}), { status: result.status });
    }
  });
  async function post(body = {}, options = {}) {
    const method = options.method || "POST";
    return handler(new Request("https://mock-supabase.invalid/functions/v1/practicum-phone-login", {
      method,
      headers: {
        origin: options.origin || "https://sosayouth.github.io",
        ...(method === "POST" ? { "content-type": "application/json" } : {})
      },
      ...(method === "POST" ? { body: JSON.stringify(body) } : {})
    }));
  }
  return { calls, post };
}

test("phone login propagates upstream alias resolver throttling without calling Auth", async () => {
  const h = phoneLoginHarness([{ status: 429 }]);
  const result = await h.post({ phone: "01000000000", password: "synthetic-test" });
  assert.equal(result.status, 429);
  assert.match((await result.json()).error, /로그인 시도/);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(h.calls.length, 1);
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_phone_login_target"));
});

test("phone login propagates Auth throttle without revealing whether a phone account exists", async () => {
  const h = phoneLoginHarness([
    { status: 200, body: { user_id: "synthetic-id", email: "synthetic@example.invalid" } },
    { status: 429 }
  ]);
  const result = await h.post({ phone: "01000000000", password: "synthetic-test" });
  assert.equal(result.status, 429);
  const data = await result.json();
  assert.equal(data.email, undefined);
  assert.equal(data.access_token, undefined);
  assert.match(data.error, /로그인 시도/);
  assert.equal(h.calls.length, 2);
});

test("phone login returns generic errors for invalid credentials or unknown aliases", async () => {
  const missing = phoneLoginHarness([{ status: 200, body: null }, { status: 400 }]);
  const a = await missing.post({ phone: "01011111111", password: "incorrect-test" });
  assert.equal(a.status, 401);
  assert.deepEqual(await a.json(), { error: "휴대전화 번호 또는 비밀번호를 확인해 주세요." });
  const invalid = phoneLoginHarness([
    { status: 200, body: { user_id: "mock-user", email: "synthetic@example.invalid" } },
    { status: 400 }
  ]);
  const b = await invalid.post({ phone: "01011111111", password: "incorrect-test" });
  assert.equal(b.status, 401);
  assert.deepEqual(await b.json(), { error: "휴대전화 번호 또는 비밀번호를 확인해 주세요." });
});

test("phone login rejects invalid input and unsupported origins before service access", async () => {
  const h = phoneLoginHarness();
  assert.equal((await h.post({ phone: "", password: "test" })).status, 400);
  assert.equal((await h.post({ phone: "01000000000", password: "test" }, { origin: "https://untrusted.invalid" })).status, 403);
  assert.equal((await h.post({}, { method: "GET" })).status, 405);
  assert.equal(h.calls.length, 0);
});

test("phone login preserves valid synthetic token flow", async () => {
  const h = phoneLoginHarness([
    { status: 200, body: { user_id: "synthetic-id", email: "synthetic@example.invalid" } },
    { status: 200, body: { user: { id: "synthetic-id" }, access_token: "synthetic-access", refresh_token: "synthetic-refresh" } }
  ]);
  const result = await h.post({ phone: "01022222222", password: "valid-synthetic" });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { access_token: "synthetic-access", refresh_token: "synthetic-refresh" });
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal(h.calls.length, 2);
});

test("trainee phone login distinguishes rate limit and service errors", () => {
  const source = read("trainee.js");
  assert.doesNotThrow(() => new Script(source));
  assert.match(source, /error\?\.context\?\.status === 429/);
  assert.match(source, /error\?\.context\?\.status >= 500/);
  assert.match(source, /로그인 요청이 많습니다/);
});


test("invitation permission throttling returns 429 without generating a link", async () => {
  const h = inviteHarness({ responses: [{ status: 429, body: { message: "upstream detail" } }] });
  const response = await h.post(inviteInput);
  assert.equal(response.status, 429);
  assert.equal(h.calls.length, 1);
  const body = await response.json();
  assert.match(body.error, /인증 요청/);
  assert.equal(body.url, undefined);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("invitation link generation throttling hides tokens and upstream details", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { email: inviteInput.email, existing: false, ticket: "synthetic-ticket" } },
    { status: 429, body: { message: "private upstream error", hashed_token: "must-not-escape" } }
  ] });
  const response = await h.post(inviteInput);
  assert.equal(response.status, 429);
  const body = await response.json();
  assert.equal(body.url, undefined);
  assert.equal(body.hashed_token, undefined);
  assert.doesNotMatch(body.error, /private upstream/);
  assert.equal(h.calls.length, 2);
});

test("activation throttle preserves one-time token secrecy", async () => {
  const h = inviteHarness({ responses: [{ status: 429, body: { detail: "private-auth-detail" } }] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-token", type: "invite",
    temporaryPassword: "111111", password: "synthetic-new-password"
  }, { auth: null });
  assert.equal(response.status, 429);
  const body = await response.json();
  assert.equal(body.access_token, undefined);
  assert.equal(body.refresh_token, undefined);
  assert.doesNotMatch(JSON.stringify(body), /private-auth-detail/);
  assert.equal(h.calls.length, 1);
});

test("recovery request throttle does not call privileged link generation", async () => {
  const h = inviteHarness({ responses: [{ status: 429, body: {} }] });
  const response = await h.post({ action: "reset", personId: invitePerson, cohortId: inviteCohort });
  assert.equal(response.status, 429);
  assert.equal(h.calls.length, 1);
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_account_link_target"));
});


test("token-only activation completes without a shared setup code", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } },
    { status: 200, body: [{ id: "synthetic-trainee-cohort" }] },
    { status: 200, body: { id: "synthetic-user" } }
  ] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-token-hash", type: "invite",
    password: "SyntheticStrong2027!"
  }, { auth: null });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    access_token: "synthetic-access", refresh_token: "synthetic-refresh"
  });
  assert.deepEqual(h.calls.map(c => c.url.split("/").slice(-2).join("/")), [
    "v1/verify", "rpc/practicum_home", "v1/user"
  ]);
  assert.equal(h.calls[2].body.password, "SyntheticStrong2027!");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("legacy activation request still works without trusting the old shared code", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } },
    { status: 200, body: [{ id: "synthetic-trainee-cohort" }] },
    { status: 200, body: {} }
  ] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-token-hash", type: "recovery",
    temporaryPassword: "older-client-value", password: "SyntheticNew2027!"
  }, { auth: null });
  assert.equal(response.status, 200);
  assert.equal(h.calls.length, 3);
});

test("activation refuses short passwords and missing links before contacting Auth", async () => {
  const h = inviteHarness();
  for (const data of [
    { action: "activate", tokenHash: "", type: "invite", password: "strong-example" },
    { action: "activate", tokenHash: "synthetic-token", type: "invite", password: "short" },
    { action: "activate", tokenHash: "synthetic-token", type: "recovery", password: "" },
    { action: "activate", tokenHash: "synthetic-token", type: "invalid", password: "longer-test-2027" }
  ]) {
    const response = await h.post(data, { auth: null });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).access_token, undefined);
  }
  assert.equal(h.calls.length, 0);
});

test("expired token never authorizes password update", async () => {
  const h = inviteHarness({ responses: [{ status: 422, body: { error: "expired", message: "private auth response" } }] });
  const response = await h.post({
    action: "activate", tokenHash: "expired-synthetic", type: "invite",
    password: "SyntheticStrong2027!"
  }, { auth: null });
  assert.equal(response.status, 400);
  const data = await response.json();
  assert.equal(data.access_token, undefined);
  assert.doesNotMatch(data.error, /private auth/);
  assert.equal(h.calls.length, 1);
});

test("valid link without a cohort membership cannot update the password", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } },
    { status: 200, body: [] }
  ] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-token-hash", type: "invite",
    password: "SyntheticStrong2027!"
  }, { auth: null });
  assert.equal(response.status, 403);
  assert.equal(h.calls.length, 2);
  assert.equal((await response.json()).access_token, undefined);
});

test("token-only activation rejects used or malformed session results", async () => {
  const h = inviteHarness({ responses: [{ status: 200, body: { access_token: "synthetic-access" } }] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-used", type: "recovery",
    password: "SyntheticStrong2027!"
  }, { auth: null });
  assert.equal(response.status, 400);
  assert.equal(h.calls.length, 1);
});

test("activation UI no longer relies on publicly shared setup values", () => {
  const client = read("trainee.js");
  const server = read("backend/practicum-invite/index.js");
  assert.doesNotMatch(client, /temporaryPassword|임시 비밀번호|111111/);
  assert.doesNotMatch(server, /const temporaryPassword\s*=/);
  assert.match(client, /control\.minLength = 10/);
  assert.match(client, /setup\?\.type === "recovery"/);
  assert.match(server, /password\.length < 10/);
  assert.match(server, /practicum_home/);
  assert.match(server, /auth\/v1\/verify/);
});


// Observer authentication contract: synthetic upstream calls only, never real accounts.
function observerLoginHarness(responses = []) {
  const { webcrypto } = require("node:crypto");
  const { TextEncoder } = require("node:util");
  let handler;
  const calls = [];
  const env = {
    SUPABASE_URL: "https://mock-observer.supabase.invalid",
    SUPABASE_ANON_KEY: "synthetic-anon",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service"
  };
  runInNewContext(read("backend/practicum-observer-login/index.js"), {
    Deno: { env: { get: key => env[key] }, serve: fn => { handler = fn; } },
    Response, TextEncoder, crypto: webcrypto,
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body || "{}") });
      const result = responses.shift();
      assert.ok(result, "unexpected observer upstream request");
      return new Response(JSON.stringify(result.body ?? null), { status: result.status });
    }
  });
  async function post(body = {}, options = {}) {
    const method = options.method || "POST";
    const headers = {
      origin: options.origin || "https://sosayouth.github.io",
      ...(method === "POST" ? { "content-type": "application/json" } : {})
    };
    return handler(new Request("https://mock-observer.supabase.invalid/functions/v1/practicum-observer-login", {
      method, headers, ...(method === "POST" ? { body: JSON.stringify(body) } : {})
    }));
  }
  return { post, calls };
}

const observerLogin = { login: "synthetic_observer", password: "SyntheticObserver2027!" };
const observerBound = {
  registration_id: "synthetic-registration",
  email: "observer-synthetic@example.invalid", user_id: "synthetic-user", activate: false
};
const observerUnbound = {
  registration_id: "synthetic-registration",
  email: "observer-synthetic@example.invalid", user_id: null, activate: true
};

test("observer alias lookup throttling returns 429 without trying Auth", async () => {
  const h = observerLoginHarness([{ status: 429, body: { message: "private upstream" } }]);
  const response = await h.post(observerLogin);
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /로그인 시도가 많습니다/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(h.calls.length, 1);
  assert.ok(h.calls[0].url.endsWith("/rpc/practicum_observer_login_target"));
});

test("observer initial activation recheck throttling propagates 429", async () => {
  const h = observerLoginHarness([
    { status: 200, body: observerUnbound },
    { status: 201, body: { id: "synthetic-user" } },
    { status: 429, body: { message: "private upstream" } }
  ]);
  const response = await h.post(observerLogin);
  assert.equal(response.status, 429);
  assert.equal(h.calls.length, 3);
  assert.ok(h.calls[1].url.endsWith("/auth/v1/admin/users"));
  assert.equal((await response.json()).access_token, undefined);
});

test("observer Auth throttling returns 429 without exposing account details", async () => {
  const h = observerLoginHarness([
    { status: 200, body: observerBound },
    { status: 429, body: { message: "internal limit", email: observerBound.email } }
  ]);
  const response = await h.post(observerLogin);
  const payload = await response.json();
  assert.equal(response.status, 429);
  assert.equal(payload.email, undefined);
  assert.equal(payload.access_token, undefined);
  assert.doesNotMatch(JSON.stringify(payload), /internal limit/);
  assert.equal(h.calls.length, 2);
});

test("observer activation creation throttling is not presented as server outage", async () => {
  const h = observerLoginHarness([
    { status: 200, body: observerUnbound },
    { status: 429 },
    { status: 200, body: observerUnbound }
  ]);
  const response = await h.post(observerLogin);
  assert.equal(response.status, 429);
  assert.equal(h.calls.length, 3);
  assert.equal((await response.json()).access_token, undefined);
});

test("observer existing account login keeps its permitted token flow", async () => {
  const h = observerLoginHarness([
    { status: 200, body: observerBound },
    { status: 200, body: {
      user: { id: observerBound.user_id },
      access_token: "synthetic-access", refresh_token: "synthetic-refresh"
    } }
  ]);
  const response = await h.post(observerLogin);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    access_token: "synthetic-access", refresh_token: "synthetic-refresh"
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(h.calls.length, 2);
});

test("observer invalid account and invalid password have indistinguishable errors", async () => {
  const missing = observerLoginHarness([
    { status: 200, body: null },
    { status: 400, body: { error: "invalid credentials" } }
  ]);
  const incorrect = observerLoginHarness([
    { status: 200, body: observerBound },
    { status: 400, body: { error: "invalid credentials" } }
  ]);
  const a = await missing.post(observerLogin);
  const b = await incorrect.post(observerLogin);
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.deepEqual(await a.json(), await b.json());
});

test("observer rejects malformed input, unknown origin and GET before upstream access", async () => {
  const h = observerLoginHarness();
  assert.equal((await h.post({ login: "?", password: "synthetic" })).status, 400);
  assert.equal((await h.post(observerLogin, { origin: "https://untrusted.invalid" })).status, 403);
  assert.equal((await h.post({}, { method: "GET" })).status, 405);
  assert.equal(h.calls.length, 0);
});

test("observer client handles 429 without exposing upstream details", () => {
  const source = read("practicum-observer.js");
  assert.doesNotThrow(() => new Script(source));
  assert.match(source, /status === 429/);
  assert.match(source, /로그인 시도가 많습니다/);
  assert.match(source, /password\.value = ""/);
});


test("activation membership lookup throttling reports 429, not a false cohort denial", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } },
    { status: 429, body: { message: "private membership detail" } }
  ] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-token", type: "invite",
    password: "SyntheticStrong2027!"
  }, { auth: null });
  assert.equal(response.status, 429);
  const result = await response.json();
  assert.match(result.error, /인증 요청/);
  assert.equal(result.access_token, undefined);
  assert.equal(result.refresh_token, undefined);
  assert.equal(h.calls.length, 2);
  assert.doesNotMatch(JSON.stringify(result), /private membership detail/);
});

test("activation password update throttling reports 429 without exposing session tokens", async () => {
  const h = inviteHarness({ responses: [
    { status: 200, body: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } },
    { status: 200, body: [{ id: "synthetic-trainee-cohort" }] },
    { status: 429, body: { message: "private auth detail" } }
  ] });
  const response = await h.post({
    action: "activate", tokenHash: "synthetic-token", type: "recovery",
    password: "SyntheticStrong2027!"
  }, { auth: null });
  assert.equal(response.status, 429);
  const result = await response.json();
  assert.match(result.error, /인증 요청/);
  assert.equal(result.access_token, undefined);
  assert.equal(result.refresh_token, undefined);
  assert.equal(h.calls.length, 3);
  assert.doesNotMatch(JSON.stringify(result), /private auth detail/);
});


test("admin irreversible purge still obtains preview, confirms cohort and binds impact snapshot", () => {
  const source = read("admin.js");
  assert.match(source, /state\.db\.rpc\("practicum_cohort_purge_preview",params\)/);
  assert.match(source, /operation="practicum_purge_cohort"/);
  assert.match(source, /params\.p_expected_impact=impact/);
  assert.match(source, /if\(!window\.confirm\(/);
  assert.match(source, /state\.db\.rpc\(operation,params\)/);
  assert.match(source, /control\.disabled=true/);
  assert.match(source, /control\.disabled=false/);
});


function adminPurgeFixture({ role = "super_admin", confirmation = true, typedName = "2027 겨울 현장실습" } = {}) {
  const src = read("admin.js");
  const begin = src.indexOf("  async function deleteCohort(");
  const finish = src.indexOf("  function cohortView(", begin);
  assert.ok(begin >= 0 && finish > begin, "real admin purge handler is present");
  const calls = [], messages = [], prompts = [];
  const impact = { people: 2, enrollments: 2, attendance: 4, attendance_requests: 0,
    work_items: 3, files: 1 };
  const state = {
    profile: { role, institution_id: "synthetic-center" },
    db: { rpc: async (name, params) => {
      calls.push({ name, params });
      if (name === "practicum_cohort_purge_preview") return { data: impact, error: null };
      return { data: true, error: null };
    } }
  };
  const window = {
    confirm: () => confirmation,
    prompt: message => { prompts.push(message); return typedName; }
  };
  let loads = 0;
  const run = runInNewContext("(" + src.slice(begin, finish).trim() + ")", {
    state, window, centerName: () => "검증 기관", canDeleteCohort: () => true,
    message: (value, error) => messages.push({ value, error }),
    load: async () => { loads++; },
    $: () => ({ classList: { contains: () => false } })
  });
  const cohort = { id: "synthetic-cohort", name: "2027 겨울 현장실습",
    year: 2027, institution_id: "synthetic-center" };
  const control = { disabled: false };
  return { run: () => run(cohort, control), calls, messages, prompts, impact, control,
    loads: () => loads };
}

test("irreversible purge does not invoke destructive RPC for a cancelled confirmation", async () => {
  const fixture = adminPurgeFixture({ confirmation: false });
  await fixture.run();
  assert.deepEqual(fixture.calls.map(x => x.name), ["practicum_cohort_purge_preview"]);
  assert.equal(fixture.prompts.length, 0);
  assert.equal(fixture.control.disabled, false);
});

test("irreversible purge does not invoke destructive RPC if name confirmation is cancelled", async () => {
  const fixture = adminPurgeFixture({ typedName: null });
  await fixture.run();
  assert.deepEqual(fixture.calls.map(x => x.name), ["practicum_cohort_purge_preview"]);
  assert.equal(fixture.prompts.length, 1);
  assert.equal(fixture.control.disabled, false);
});

test("irreversible purge rejects mismatched cohort name without modifying data", async () => {
  const fixture = adminPurgeFixture({ typedName: "다른 실습차수" });
  await fixture.run();
  assert.deepEqual(fixture.calls.map(x => x.name), ["practicum_cohort_purge_preview"]);
  assert.match(fixture.messages.at(-1)?.value, /차수명이 일치하지 않아 영구 삭제 요청을 취소했습니다/);
  assert.equal(fixture.loads(), 0);
  assert.equal(fixture.control.disabled, false);
});

test("irreversible purge retains impact snapshot on exact name confirmation", async () => {
  const fixture = adminPurgeFixture();
  await fixture.run();
  assert.deepEqual(fixture.calls.map(x => x.name),
    ["practicum_cohort_purge_preview", "practicum_purge_cohort"]);
  assert.equal(fixture.calls[1].params.p_name, "2027 겨울 현장실습");
  assert.equal(JSON.stringify(fixture.calls[1].params.p_expected_impact),
    JSON.stringify(fixture.impact));
  assert.equal(fixture.loads(), 1);
  assert.equal(fixture.control.disabled, false);
});

test("ordinary institution cohort deletion requires original confirmation only", async () => {
  const fixture = adminPurgeFixture({ role: "institution_admin" });
  await fixture.run();
  assert.deepEqual(fixture.calls.map(x => x.name), ["practicum_delete_cohort"]);
  assert.equal(fixture.prompts.length, 0);
  assert.equal(fixture.control.disabled, false);
});

test("published administrator script reference is advanced for typed purge confirmation", () => {
  assert.ok(Number((read("admin.html").match(/admin\.js\?v=1\.(\d+)"/)||[])[1])>=23,"administrator asset version must be 1.23 or later");
  assert.match(read("admin.js"), /window\.prompt\("영구 삭제는 되돌릴 수 없습니다/);
});


test("staff MFA step-up is explicit and never enrolls or removes authentication factors", () => {
  const source=read("admin.js");
  const from=source.indexOf("  async function securityView(box){");
  const to=source.indexOf("  function peopleView(box){",from);
  assert.ok(from>=0&&to>from,"admin security and optional step-up tab exists");
  const section=source.slice(from,to);
  assert.match(section,/auth\.mfa\.listFactors\(\)/);
  assert.match(section,/auth\.mfa\.getAuthenticatorAssuranceLevel\(\)/);
  assert.match(section,/\.select\("user_id,role,status"\)/);
  assert.match(section,/state\.profile\?\.role!=="super_admin"/);
  assert.doesNotMatch(section,/auth\.mfa\.(?:enroll|unenroll)\(/);
  assert.match(section,/auth\.mfa\.challenge\(\{factorId:selected\.id\}\)/);
  assert.match(section,/auth\.mfa\.verify\(\{/);
  assert.match(section,/현재 세션의 추가 인증\(AAL2\)이 완료되었습니다/);
  assert.doesNotMatch(section,/auth\.updateUser\(|signOut\(/);
  assert.match(section,/서버 중요 RPC의 MFA 강제: 미적용/);
});

test("staff password policy applies 10 characters to new or reset credentials but keeps legacy login valid", () => {
  const source=read("admin.js");
  assert.match(source,/\$\("password"\)\.value\.length<10/);
  assert.match(source,/새 비밀번호\(10자 이상\)/);
  assert.match(source,/newPassword\.querySelector\("input"\)\.minLength=10/);
  const html=read("admin.html");
  assert.match(html,/id="password"[^>]*minlength="6"/);
  assert.ok(Number((html.match(/admin\.js\?v=1\.(\d+)"/)||[])[1])>=23,"administrator asset version must be 1.23 or later");
});

test("MOU university list contains seven institutions sorted by oldest agreement date, with stable same-day order", () => {
  const source = read("staff-guide.js");
  const start = source.indexOf("const partnerUniversities = [");
  const end = source.indexOf("}", source.indexOf("function agreementDateKey(value)", start)) + 1;
  assert.ok(start >= 0 && end > start);
  const rows = JSON.parse(JSON.stringify(runInNewContext(source.slice(start, end) + "\npartnerUniversities")));
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[rows.length - 1], ["유한대학교", "건강웰니스학과", "2026. 12. 15.(화)"]);
  assert.deepEqual(rows.map(r => r[0]), ["서울신학대학교", "백석대학교", "평택대학교", "나사렛대학교", "호서대학교", "명지대학교", "유한대학교"]);
  const keys = rows.map(r => r[2].match(/\d+/g).map(Number).reduce((n,x,i)=>n+x*[10000,100,1][i],0));
  assert.deepEqual(keys, [...keys].sort((a,b)=>a-b));
  assert.match(source, /업무협약\(MOU\) 체결 대학 \$\{partnerUniversities.length\}곳/);
  assert.match(read("index.html"), /portal-entry\.js\?v=6"/);
});

test("advance diaries keep ownership, allow draft creation, and prevent premature official submission",()=>{
  const ui=read("trainee.js"), portal=read("backend/eorapshow_practicum_portal_v1.sql"), workflow=read("backend/eorapshow_practicum_workflow.sql");
  const open=portal.slice(portal.indexOf("create function private.practicum_open("),portal.indexOf("create function private.practicum_file_path("));
  assert.match(open,/private\.practicum_owner\(p_person,true\)/);
  assert.match(open,/and not d\.cancelled for share of d/);
  assert.doesNotMatch(open,/practice_date<=timezone/);
  assert.match(workflow,/if p_submit and details\.day is not null and details\.day>timezone/);
  assert.match(ui,/const writable = state\.progress\.can_write;/);
  assert.match(ui,/submit\.disabled = advanceDiary/);
  assert.match(ui,/if \(advanceDiary\) \{ message/);
  assert.match(ui,/bwyf\(\?:11\|22\|33\|44\|55\)/);
});

test("training provisioning is restricted to five fixed synthetic learners and existing invitation trigger",()=>{
  const source=read("backend/practicum-training-activate/index.js");
  assert.doesNotThrow(()=>new Script(source));
  assert.match(source,/profiles\[0\]\.role!=="super_admin"/);
  assert.match(source,/profiles\[0\]\.status!=="active"/);
  assert.match(source,/r\.email===email&&r\.name==="점검용 실습생/);
  assert.match(source,/rpc\("practicum_issue_invite"/);
  assert.match(source,/email_confirm:true,user_metadata:\{eorapshow_invitation:ticket\.ticket\}/);
  assert.match(source,/if\(row\.account==="active"\)/);
  assert.doesNotMatch(source,/123456|auth\/v1\/admin\/users\/|updateUserById/);
  assert.match(read("admin.js"),/functions\.invoke\("practicum-training-activate"/);
});

test("roster access controls enforce explicit transitions and token-only invitations",()=>{
  const source=read("practicum-review.js"), sql=read("backend/eorapshow_practicum_restore_access.sql");
  assert.doesNotThrow(()=>new Script(source));
  assert.match(source,/actions\.append\(button\("접근 중지"/);
  assert.match(source,/actions\.append\(button\("접근 재개"/);
  assert.match(source,/restore \? "restore_access" : "revoke"/);
  assert.match(source,/!\["active", "revoked"\]\.includes\(entry\.account\)/);
  assert.match(source,/state\.issuingLink \|\| state\.changingAccess \|\| state\.accessRefreshRequired/);
  assert.match(source,/state\.accessRefreshRequired = true/);
  assert.match(source,/가입 상태 새로고침/);
  assert.match(source,/state\.rosterStatus = ""/);
  assert.match(source,/공통 초기 비밀번호는 필요하지 않습니다/);
  assert.doesNotMatch(source,/111111/);
  assert.match(sql,/private\.practicum_manager\(c\.institution_id\)/);
  assert.match(sql,/m\.cohort_id=p_cohort/);
  assert.match(sql,/revoked_at is not null/);
  assert.match(sql,/private\.practicum_log\('restore_access'/);
  assert.match(sql,/revoke all on function public\.practicum_restore_access\(uuid,uuid\) from public,anon,authenticated/);
});

test("linked roster contact editing preserves email lock and recovers from failed list refresh",()=>{
  const roster=read("practicum-roster.js"), review=read("practicum-review.js");
  assert.doesNotThrow(()=>new Script(roster));
  assert.doesNotThrow(()=>new Script(review));
  assert.match(roster,/email\.readOnly = !!profile\?\.email_locked/);
  assert.match(roster,/aria-describedby", "pr-locked-email-note"/);
  assert.match(roster,/phoneKey\(result\.entry\.mobile\) !== phoneKey\(profile\.mobile\)/);
  assert.match(roster,/window\.confirm\("휴대전화 번호를 변경하면/);
  assert.match(review,/기본정보 저장은 완료되었으나 최신 명단을 불러오지 못했습니다/);
  assert.match(review,/state\.accessRefreshRequired = true/);
});

test("archive reader is manager-scoped and never exposes draft or storage keys",()=>{
  const ui=read("practicum-review.js"), sql=read("backend/eorapshow_practicum_archive_readonly.sql");
  assert.doesNotThrow(()=>new Script(ui));
  assert.match(ui,/const closing = state\.board\.can_manage \? \[\["closeout","실습 마감 확인"\],\["archive","중단·보관 자료"\]\] : \[\]/);
  assert.match(ui,/rpc\(db, "archive_list"/);
  assert.match(ui,/rpc\(db, "archive_records"/);
  assert.match(ui,/최종 제출본과 검토 의견만 읽기 전용/);
  assert.equal((sql.match(/private\.practicum_manager\(c\.institution_id\)/g)||[]).length,2);
  assert.match(sql,/p\.status='withdrawn'/);
  assert.match(sql,/v\.version=w\.submitted_version/);
  assert.doesNotMatch(sql,/'draft'|'attachment_key'|w\.draft/);
  assert.match(sql,/from public,anon,authenticated/);
  assert.match(sql,/security invoker/);
});

test("training cleanup preview is read-only and restricted to the fixed synthetic account roster",()=>{
  const sql=read("backend/eorapshow_training_cleanup_preview.sql"),ui=read("admin.js");
  assert.doesNotThrow(()=>new Script(ui));
  assert.match(sql,/s\.role='super_admin' and s\.status='active'/);
  assert.match(sql,/split_part\(x\.email,'@',2\)='training\.eorapshow\.invalid'/);
  for(const id of ["bwyf11","bwyf22","bwyf33","bwyf44","bwyf55"])assert.match(sql,new RegExp(id));
  assert.match(sql,/'preview_only',true/);
  assert.doesNotMatch(sql,/\b(?:delete\s+from|update\s+(?:public|private|auth|storage)\.|insert\s+into|truncate)\b/i);
  assert.match(ui,/rpc\("practicum_training_cleanup_preview"/);
  assert.match(ui,/res\.data\.person_id!==person/);
  assert.match(ui,/삭제는 수행하지 않았습니다/);
});

test("training roster purge requires explicit confirmation and distinguishes pending Auth cleanup",()=>{
  const ui=read("admin.js"),sql=read("backend/eorapshow_training_person_purge.sql");
  assert.doesNotThrow(()=>new Script(ui));
  assert.match(ui,/level\.data\?\.currentLevel!=="aal2"/);
  assert.match(ui,/const expected="삭제 "\+d\.login_id/);
  assert.match(ui,/if\(entered!==expected\)return/);
  assert.match(ui,/rpc\("practicum_training_person_purge",\{p_person:person,p_expected:d,p_confirmation:entered\}\)/);
  assert.match(ui,/rpc\("practicum_training_auth_cleanup_status"\)/);
  assert.match(sql,/p_expected is distinct from impact/);
  assert.match(sql,/s\.aal::text='aal2'/);
  assert.match(sql,/alter table private\.practicum_training_auth_cleanup enable row level security/);
  assert.doesNotMatch(sql,/delete\s+from\s+(?:auth|storage)\./i);
  assert.match(sql,/'auth_user_removed',false/);
});

test("reviewer assignment compares prior assignment and exposes scoped integrity counts",()=>{
  const ui=read("practicum-review.js"),sql=read("backend/eorapshow_practicum_reviewer_integrity.sql");
  assert.doesNotThrow(()=>new Script(ui));
  assert.match(ui,/rpc\(db,"assign_reviewer_checked"/);
  assert.match(ui,/p_expected_reviewer:previous/);
  assert.match(ui,/rpc\(db,"integrity_summary"/);
  assert.match(ui,/d\.active_people!==data\.learners/);
  assert.match(ui,/검토 완료는 현재 제출본에 대한 확인이며 실습 수료 확정을 의미하지 않습니다/);
  assert.match(sql,/previous is distinct from p_expected_reviewer/);
  assert.match(sql,/perform private\.practicum_assign_reviewer/);
  assert.match(sql,/private\.practicum_manager\(c\.institution_id\)|private\.practicum_manager\(institution_id\)/);
  assert.match(sql,/p\.status='withdrawn'/);
  assert.match(sql,/'version_errors'/);
});

test("R7 administrator and cohort menus preserve authorization gates and prioritize frequent tasks",()=>{
  const admin=read("admin.js"),review=read("practicum-review.js"),ui=read("practicum-ui.js");
  assert.match(admin,/const operations=\[\["summary","운영 홈"\],\["cohorts","실습 운영"\],\["people","기관별 명단"\]\]/);
  assert.match(admin,/if\(isGlobal\(\)&&state\.profile\.status==="active"\)operations\.push/);
  assert.match(admin,/if\(canManage\(\)\)system\.push\(\["staff"/);
  assert.match(admin,/if\(canSeeAudit\(\)\)system\.push\(\["audit"/);
  assert.match(admin,/if\(state\.profile\?\.role==="super_admin"\)system\.push\(\["security"/);
  assert.match(review,/daily\.unshift\(\["overview"/);
  assert.match(review,/if \(attendance\) daily\.splice\(1,0,\["attendance"/);
  assert.match(review,/daily\.push\(\["access"/);
  assert.match(review,/const settings = state\.board\.can_manage \?/);
  assert.match(review,/const closing = state\.board\.can_manage \?/);
  assert.match(ui,/svg\.setAttribute\("aria-hidden","true"\)/);
});

test("entry pages declare the approved local favicon and learner search indexing stays disabled",()=>{
  for(const file of ["index.html","admin.html","trainee.html"]){
    assert.match(read(file),/<link rel="icon" type="image\/png" sizes="64x64" href="\.\/favicon\.png\?v=2">/);
    assert.doesNotMatch(read(file),/favicon\.svg\?v=1/);
  }
  const png = read("favicon.png", null);
  assert.equal(png.subarray(0,8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(png.readUInt32BE(16),64);
  assert.equal(png.readUInt32BE(20),64);
  assert.match(read("favicon.svg"),/<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(read("favicon.svg"),/<image x="40\.5" y="40\.5" width="19" height="19" href="data:image\/png;base64,/);
  assert.match(read("trainee.html"),/<meta name="robots" content="noindex">/);
  assert.match(read("index.html"),/<meta name="description" content="청소년기관 현장실습/);
});

test("multiple reviewers count workload per assigned guide but retain cohort totals",()=>{
  const window={};
  runInNewContext(read("practicum-ui.js"),{window});
  const data=window.EorapPracticum.cohortOverview({
    can_manage:true,today:"2027-01-15",end_date:"2027-02-10",
    roster:[{id:"p",name:"Learner",account:"active",reviewer_id:"primary",reviewer_name:"Primary",co_reviewers:[{id:"co",label:"Co"}]}],
    items:[{person_id:"p",status:"submitted",version:1,submitted_at:"2027-01-10T12:00:00Z"}]
  },7800,Date.parse("2027-01-15T12:00:00Z"));
  assert.equal(data.learners,1);
  assert.equal(data.pending,1);
  assert.equal(data.reviewers.length,2);
  assert.equal(data.reviewers[0].pending,1);
  assert.equal(data.reviewers[1].pending,1);
  const ui=read("practicum-review.js");
  assert.match(ui,/assign_co_reviewers_checked/);
  assert.match(ui,/p_expected_primary:selected.reviewer_id,p_expected_reviewers:previous/);
  assert.match(ui,/state.board.multi_reviewer_enabled/);
});

 test("institution shared notices and attachments use authenticated role-scoped RPCs",()=>{
  const trainee=read("trainee.js"),admin=read("admin.js"),guide=read("staff-guide.js");
  assert.match(trainee,/\["shared", "공지·자료실"\]/);
  assert.match(trainee,/rpc\(db,"shared_list",\{p_org:null,p_person:person.id\}\)/);
  assert.match(trainee,/rpc\(db,"shared_file",\{p_org:null,p_person:person.id,p_id:post.id\}\)/);
  assert.match(admin,/if\(canManage\(\)\)operations.push\(\["shared","공지·자료실 관리"\]\)/);
  assert.match(guide,/admin\.html#shared/);
 });

 test("global notices are visibly distinguished and require global administration",()=>{
 const admin=read("admin.js"),trainee=read("trainee.js");
 assert.match(admin,/\["foundation-overview","종합 현황"\]/);
 assert.match(admin,/if\(all&&!isGlobal\(\)\)/);
 assert.match(admin,/전체 기관 공지 등록/);
 assert.match(trainee,/post\.audience_all\?"\[전체 기관 공지\] "/);
 });

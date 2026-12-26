const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join, resolve, sep } = require("node:path");
const test = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");

const root = resolve(__dirname, "..");
const cfg = "window.EORAPSHOW_CONFIG = {url:'https://bridge-fixture.supabase.co',publishableKey:'sb_publishable_fixture'};";
const sdk = "window.supabase = { createClient() { return {" +
  "auth:{ getSession:async()=>({data:{session:{}}})," +
  "getUser:async()=>({data:{user:{id:'synthetic-observer-user'}}})," +
  "onAuthStateChange(){} }," +
  "async rpc(name, args) {" +
  "if(name==='practicum_observer_access') return {data:{login_id:'fixture',scope_name:'재단 전체'}};" +
  "if(name!=='practicum_observer_overview') throw new Error(name);" +
  "window.lastOverview = args;" +
  "const institutions=[{id:'one',name:'검증 기관 하나'},{id:'two',name:'검증 기관 둘'}];" +
  "const rows=institutions.filter(row=>!args.p_institution||row.id===args.p_institution);" +
  "const zero={arrivals:0,departures:0,corrections_pending:0,diaries_submitted:0,diaries_pending:0,diaries_changes:0,diaries_reviewed:0,reports_submitted:0,reports_pending:0,reports_changes:0,reports_reviewed:0};" +
  "return {data:{today:'2026-12-04',as_of:'2026-12-04T05:00:00Z',institution_options:institutions," +
  "cohort_options:[{id:'sample',institution_id:'two',name:'2026 · 연습 차수'}],institutions:rows.map(row=>({...zero,name:row.name}))}};" +
  "} }; } };";

function serve() {
  return createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const type = path.endsWith(".js") ? "text/javascript; charset=utf-8"
      : path.endsWith(".css") ? "text/css; charset=utf-8"
      : path.endsWith(".json") ? "application/json; charset=utf-8"
      : path.endsWith(".hwpx") ? "application/octet-stream" : "text/html; charset=utf-8";
    res.setHeader("Content-Type", type);
    if (path === "/supabase-config.js") return res.end(cfg);
    if (path === "/fixture-sdk.js") return res.end(sdk);
    const file = resolve(root, path === "/" ? "index.html" : "." + path);
    if (!file.startsWith(root + sep)) return res.writeHead(404).end();
    try {
      const content = await readFile(file);
      const html = path === "/" || path.endsWith(".html");
      res.end(html ? content.toString("utf8").replace(
        /https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[\d.]+/g, "/fixture-sdk.js") : content);
    } catch {
      res.writeHead(404).end();
    }
  });
}

async function waitFor(check, description) {
  for (let i = 0; i < 100; i += 1) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timed out: " + description);
}

async function connect(port) {
  const targets = await fetch("http://127.0.0.1:" + port + "/json/list").then(res => res.json());
  const ws = new WebSocket(targets.find(target => target.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", event => {
    const reply = JSON.parse(event.data);
    const call = pending.get(reply.id);
    if (!call) return;
    pending.delete(reply.id);
    if (reply.error) call.reject(new Error(reply.error.message));
    else call.resolve(reply.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const js = async expression => {
    const message = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (message.exceptionDetails) throw new Error(message.exceptionDetails.exception?.description || expression);
    return message.result.value;
  };
  return { send, js, close: () => ws.close() };
}

test("mobile browser loads guide routes and completes the demo and observer filters", { timeout: 90000 }, async () => {
  const server = serve();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const profile = await mkdtemp(join(tmpdir(), "bridge-chrome-"));
  let port;
  const chrome = spawn(process.env.BRIDGE_CHROME || "google-chrome", [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--remote-debugging-port=0",
    "--user-data-dir=" + profile, "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let browserError;
  chrome.on("error", error => { browserError = error; });
  chrome.stderr.on("data", data => { port ||= /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(data)?.[1]; });
  let cdp;
  try {
    await waitFor(() => {
      if (browserError) throw browserError;
      return port;
    }, "Chrome startup");
    cdp = await connect(port);
    const { send, js } = cdp;
    const visible = label => waitFor(async () => (await js("document.body?.innerText || ''")).includes(label), label);
    const clickText = text => js("Array.from(document.querySelectorAll('button')).find(button => " +
      "button.textContent.trim() === " + JSON.stringify(text) + " && !button.disabled && button.offsetWidth).click()");
    const navigate = path => send("Page.navigate", { url: base + path });
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source:
      "window.confirm=()=>true;window.print=()=>{window.printed=document.querySelector('.pr-print-only')?.textContent};"+
      "if(location.pathname==='/'||location.pathname.endsWith('/index.html')){window.fixtureStaffStatus=null;window.fixtureStaffRole='instructor';window.supabase={createClient(){return{auth:{getUser:async()=>({data:{user:window.fixtureStaffStatus?{id:'staff-fixture'}:null}}),onAuthStateChange(){}},from(){return{select(){return{eq(){return{maybeSingle:async()=>({data:{user_id:'staff-fixture',role:window.fixtureStaffRole,status:window.fixtureStaffStatus,institution_id:'one'}})}}}}}}}}};}"+
      "const appFetch=window.fetch; window.fetch=(url,options)=>String(url).startsWith('https://bridge-fixture.supabase.co')?" +
      "Promise.resolve(new Response(null,{status:503})):appFetch(url,options);"
    });

    await navigate("/");
    await visible("이용하실 공간을 선택해 주세요");
    assert.equal(await js("document.querySelector('#staff-guide').hidden"), true);
    assert.equal(await js("!!document.querySelector('script[src*=staff-guide-data]')"), false);
    await js("document.querySelector('#entrance a[href=\"#home\"]').click()");
    await visible("승인된 직원만 접속");
    assert.equal(await js("!!document.querySelector('script[src*=staff-guide-data]')"), false);
    await js("window.fixtureStaffStatus='pending'");
    await clickText("직원 권한 다시 확인");
    await visible("승인된 직원만 접속");
    assert.equal(await js("!!document.querySelector('script[src*=staff-guide-data]')"), false);
    await js("window.fixtureStaffStatus='active';window.fixtureStaffRole='trainee'");
    await clickText("직원 권한 다시 확인");
    await visible("승인된 직원만 접속");
    assert.equal(await js("!!document.querySelector('script[src*=staff-guide-data]')"), false);
    await js("window.fixtureStaffRole='instructor'");
    await clickText("직원 권한 다시 확인");
    await visible("업무의 흐름을 따라");
    await js("document.querySelector('button[data-nav=forms]').click()");
    await visible("전체 11종 중 11종");
    assert.equal(await js("performance.getEntriesByType('resource').some(e => e.name.includes('.hwpx'))"), false);
    await js("document.querySelector('button[data-nav=manual]').click()");
    await visible("전체 목차 23개 장");
    await js("document.querySelector('button[data-manual]').click()");
    await visible("담당자 편집");
    assert.equal(await js("document.documentElement.scrollWidth > innerWidth"), false);

    await js("window.fixtureStaffStatus='rejected';window.dispatchEvent(new Event('focus'))");
    await waitFor(()=>js("location.search.includes('staff=locked')"),"revoked staff route lock");
    await visible("승인된 직원만 접속");
    assert.equal(await js("!!document.querySelector('script[src*=staff-guide-data]')"), false);
    await navigate("/#manual");
    await visible("승인된 직원만 접속");
    assert.equal(await js("!!document.querySelector('script[src*=staff-guide-data]')"), false);

    await navigate("/trainee.html?mode=observer");
    await visible("역할별 가상 체험");
    await visible("이어서 작성");
    await clickText("이어서 작성");
    await visible("제출하기");
    await clickText("제출하기");
    await visible("제출 및 검토 이력");
    await clickText("실습지도자");
    await visible("지도 의견");
    await js("document.querySelector('.pr-demo-review textarea').value='연습용 보완 의견입니다.'");
    await clickText("보완 요청");
    await visible("보완을 요청했습니다");
    await clickText("실습생");
    await visible("고쳐 쓰기");
    await clickText("고쳐 쓰기");
    await visible("다시 제출");
    await clickText("다시 제출");
    await visible("제출 2차");
    await clickText("실습지도자");
    await visible("지도 의견");
    await clickText("검토 완료");
    await visible("검토를 완료했습니다");
    await clickText("기관관리자");
    await visible("연습용 차수 현황");
    await clickText("인쇄 / PDF 저장");
    assert.match(await js("window.printed"), /담당.*부장.*센터장/);

    // Student-initiated edits of both reviewed and pending versions.
    await clickText("실습생");
    await clickText("내 실습일지");
    await visible("수정");
    await js("Array.from(document.querySelectorAll('.bridge-work-card')).find(c=>c.innerText.includes('검토 완료')).querySelectorAll('button')[1].click()");
    await visible("제출본 수정");
    await js("const area=document.querySelector('form textarea');area.value='수정한 실습 목표';area.dispatchEvent(new Event('input',{bubbles:true}));");
    await clickText("다시 제출");
    await visible("제출 및 검토 이력");
    await visible("수정한 실습 목표");
    await clickText("목록으로");
    await visible("내 보고서");
    await clickText("내 보고서");
    await visible("이어서 작성");
    await clickText("이어서 작성");
    await clickText("제출하기");
    await visible("제출 및 검토 이력");
    await clickText("수정");
    await visible("제출본 수정");
    await js("document.querySelector('form textarea').value='수정한 기관 운영 개요';document.querySelector('form textarea').dispatchEvent(new Event('input',{bubbles:true}));");
    await clickText("다시 제출");
    await visible("제출 2차");
    await visible("수정한 기관 운영 개요");

    await navigate("/admin.html?mode=observer");
    await visible("검증 기관 둘");
    await js("const institution=document.querySelector('.pr-overview-filters select'); institution.value='two';" +
      "institution.dispatchEvent(new Event('change')); document.querySelectorAll('.pr-overview-filters select')[1].value='sample';" +
      "const dates=document.querySelectorAll('.pr-overview-filters [type=date]');" +
      "dates[0].value='2026-12-01'; dates[1].value='2026-12-04';");
    await clickText("조회");
    await waitFor(() => js("lastOverview?.p_cohort === 'sample' && document.querySelectorAll('.pr-overview-card').length===1"), "filtered overview");
    assert.deepEqual(await js("lastOverview"), {
      p_institution: "two", p_cohort: "sample", p_from: "2026-12-01", p_to: "2026-12-04"
    });
    assert.equal(await js("document.documentElement.scrollWidth > innerWidth"), false);

    // The durable record RPC is deliberately not installed in the live project.
    // Render the manager's new closeout component with an unavailable fixture endpoint.
    await js("window.fixtureCloseout=window.EorapCloseout.mount({" +
      "db:{rpc:async()=>({data:null,error:{code:'PGRST202',message:'Not found'}})}," +
      "cohort:{id:'synthetic-cohort'},rows:[{person:{id:'synthetic-person',name:'가상 실습생'}," +
      "totals:{days:16,minutes:7500,checkDays:1,shortfall:'5시간 부족'},outstanding:1}]});" +
      "document.body.append(window.fixtureCloseout)");
    await visible("영구 이력 저장 기능은 운영 DB 반영·승인 전입니다");
    assert.equal(await js("document.querySelectorAll('button').length && " +
      "window.fixtureCloseout.querySelectorAll('button').length"), 0);
    assert.equal(await js("window.fixtureCloseout.innerText.includes('출결·일지 불일치 확인')"), true);
    assert.equal(await js("window.fixtureCloseout.innerText.includes('공식 이력 등록')"), true);
    assert.equal(await js("window.fixtureCloseout.innerText.includes('5시간 부족')"), true);

    // Exercise the actual cohort UI on a disposable, read-only in-memory board.
    // No login, real data, hosted RPC or mutation is used by this component fixture.
    await js(`(() => {
      const today="2026-12-04";
      const days=Array.from({length:17},(_,i)=>({day:"2026-11-"+String(i+1).padStart(2,"0"),cancelled:false}));
      const roster=[{id:"synthetic-a",name:"검증 실습생 A",account:"active",reviewer_id:"synthetic-guide"},
        {id:"synthetic-b",name:"검증 실습생 B",account:"invited"}];
      const items=days.map((d,i)=>({person_id:"synthetic-a",person_name:roster[0].name,day:d.day,
        status:"reviewed",minutes:i<15?480:300,version:1}));
      items.push({person_id:"synthetic-a",status:"reviewed",version:1,title:"연습 보고서"},
        {person_id:"synthetic-b",person_name:roster[1].name,title:"검토대기 보고서",
        work_id:"synthetic-report",status:"submitted",version:2,can_review:true,
        submitted_at:"2026-11-01T00:00:00Z",due_at:"2026-12-03T09:00:00Z"});
      const board={can_manage:true,today,days,roster,items,reviewers:[{id:"synthetic-guide",label:"검증 지도자"}]};
      const report={today,rows:days.map((d,i)=>({day:d.day,minutes:i<15?480:300,
        entry:{start_time:"09:00",end_time:"18:00",history:[]}}))};
      window.phase4ReadCalls=[];
      const db={rpc:async(name,args)=>{
        window.phase4ReadCalls.push(name);
        if(name==="practicum_board")return {data:board};
        if(name==="bridge_print_defaults"){if(args.p_settings!==null||args.p_expected!==null)throw Error("Unexpected print settings write");return {data:{settings:null,revision:null}};}
        if(name==="bridge_operation_defaults"){if(args.p_settings!==null||args.p_expected!==null)throw Error("Unexpected defaults write");return {data:{settings:{starts:"09:00",ends:"18:00",break_minutes:60,delay_days:1,cutoff:"18:00"},revision:"fixture"}};}
        if(name==="practicum_attendance_report")return args.p_person==="synthetic-a"?
          {data:report}:{data:null,error:{message:"조회 오류"}};
        if(name==="practicum_closeout_list")return {data:null,error:{code:"PGRST202"}};
        throw Error("Unexpected synthetic request: "+name);
      }};
      const host=document.createElement("div");
      host.id="phase4-manager-fixture";
      document.body.append(host);
      window.EorapPracticumReview.mount({db,box:host,cohort:{id:"synthetic-cohort",institution_id:"synthetic-center",
        name:"검증 차수",target_hours:130,end_date:today},centers:[["synthetic-center","검증 기관"]],
        onBack:()=>{},initialTab:"overview"});
    })()`);
    const fixtureText = () => js("document.querySelector('#phase4-manager-fixture').innerText");
    const fixtureVisible = label => waitFor(async()=> (await fixtureText()).includes(label),label);
    const fixtureClick = label => js("Array.from(document.querySelectorAll('#phase4-manager-fixture button')).find(b=>b.textContent.trim()==="+JSON.stringify(label)+"&&!b.disabled).click()");
    await fixtureVisible("차수 운영현황");
    await fixtureVisible("지도자별 검토대기");
    await fixtureVisible("확인 필요 실습생");
    assert.match(await fixtureText(),/개인별 목표시간 달성률/);
    await fixtureClick("전체 검토대기");
    await fixtureVisible("검토대기 보고서");
    await fixtureVisible("재제출 · 2차");
    await fixtureVisible("장기대기");
    await fixtureVisible("마감·검토 업무 알림");
    await fixtureClick("72시간 이상 1건");
    await fixtureVisible("검토대기 보고서");
    await fixtureVisible("조회 일지·보고서 현황 CSV 저장");
    await fixtureClick("기관 운영 기본설정");
    await fixtureVisible("기관에 저장된 공통 기준입니다.");
    assert.equal(await js("Array.from(document.querySelectorAll(\'#phase4-manager-fixture label\')).find(l=>l.textContent.includes(\'기본 휴게시간\')).querySelector(\'input\').value"),"60");
    await fixtureClick("실습 마감 확인");
    await fixtureVisible("출결·일지·보고서 교차점검");
    await fixtureVisible("전체 2명 · 기록 확인 필요 1명 · 현재 표시 2명");
    await js("(()=>{const c=Array.from(document.querySelectorAll('#phase4-manager-fixture label')).find(l=>l.textContent.includes('마감 목록 표시 범위')).querySelector('select');c.value='pending';c.dispatchEvent(new Event('change'));})()");
    await fixtureVisible("현재 표시 1명");
    await fixtureClick("마감 점검표 인쇄");
    await waitFor(()=>js("window.printed?.includes('출력 범위: 기록 보완·집계 확인 필요 · 1 / 2명')"),"filtered print");
    assert.match(await js("window.printed"),/검증 실습생 B/);
    assert.doesNotMatch(await js("window.printed"),/검증 실습생 A/);
    assert.match(await js("window.printed"),/미완료 자료/);
    await js("window.dispatchEvent(new Event('afterprint'))");
    await fixtureClick("개인별 교차점검 선택");
    assert.equal(await js("Array.from(document.querySelectorAll('#phase4-manager-fixture label')).find(l=>l.textContent.includes('교차점검 대상 실습생')).querySelector('select').value"),"synthetic-b");
    await js("(()=>{const c=Array.from(document.querySelectorAll('#phase4-manager-fixture label')).find(l=>l.textContent.includes('마감 목록 표시 범위')).querySelector('select');c.value='all';c.dispatchEvent(new Event('change'));const p=Array.from(document.querySelectorAll('#phase4-manager-fixture label')).find(l=>l.textContent.includes('교차점검 대상 실습생')).querySelector('select');p.value='synthetic-a';p.dispatchEvent(new Event('change'));})()");
    await fixtureClick("개인별 행정 마감 체크리스트 인쇄");
    await waitFor(()=>js("window.printed?.includes('교차점검 미확인')"),"unverified print");
    await js("window.dispatchEvent(new Event('afterprint'))");
    await fixtureClick("출결·일지·보고서 교차점검");
    await fixtureVisible("현재 조회 자료의 교차점검에서 추가 경고가 없습니다.");
    await fixtureClick("개인별 행정 마감 체크리스트 인쇄");
    await waitFor(()=>js("window.printed?.includes('조회 자료 추가 경고 없음')"),"checked print");
    assert.match(await js("window.printed"),/공식 평가서·실습확인서가 아닙니다/);
    await js("window.dispatchEvent(new Event('afterprint'))");
    await js("Array.from(document.querySelectorAll('#phase4-manager-fixture label')).find(l=>l.textContent.includes('교차점검 대상 실습생')).querySelector('select').value='synthetic-b';"+
      "Array.from(document.querySelectorAll('#phase4-manager-fixture label')).find(l=>l.textContent.includes('교차점검 대상 실습생')).querySelector('select').dispatchEvent(new Event('change'))");
    assert.equal((await fixtureText()).includes("현재 조회 자료의 교차점검에서 추가 경고가 없습니다."),false);
    await fixtureClick("출결·일지·보고서 교차점검");
    await fixtureVisible("교차점검을 완료하지 못했습니다.");
    await fixtureClick("개인별 행정 마감 체크리스트 인쇄");
    await waitFor(()=>js("window.printed?.includes('기록 보완 필요')"),"failed check print");
    assert.equal((await js("window.printed")).includes("조회 자료 추가 경고 없음"),false);
    await js("window.dispatchEvent(new Event('afterprint'))");
    assert.equal(await js("window.phase4ReadCalls.filter(n=>!['practicum_board','practicum_attendance_report','practicum_closeout_list','bridge_print_defaults','bridge_operation_defaults'].includes(n)).length"),0);
    assert.equal(await js("document.documentElement.scrollWidth > innerWidth"),false);
    // Account state workflow: only a disposable, in-memory RPC fixture; no hosted data.
    await js(`(() => {
      const roster=[
        {id:"account-a",name:"계정검증 A",email:"a@example.invalid",account:"active",practice_status:"planned"},
        {id:"account-b",name:"계정검증 B",email:"b@example.invalid",account:"registered",practice_status:"planned"}
      ];
      const board={can_manage:true,today:"2026-12-04",roster,days:[],items:[],reviewers:[]};
      window.accountChanges=[];
      let loseRestoreResponse=true;
      const db={rpc:async(name,args)=>{
        if(name==="practicum_board")return {data:JSON.parse(JSON.stringify(board))};
        if(name==="bridge_print_defaults"){if(args.p_settings!==null||args.p_expected!==null)throw Error("Unexpected print settings write");return {data:{settings:null,revision:null}};}
        const entry=roster.find(r=>r.id===args.p_person);
        if(!entry)throw Error("Unknown synthetic account");
        window.accountChanges.push({name,person:args.p_person});
        if(name==="practicum_revoke"){entry.account="revoked";return {data:null};}
        if(name==="practicum_restore_access"){
          entry.account=entry.id==="account-a"?"active":"registered";
          if(loseRestoreResponse){loseRestoreResponse=false;return {error:{code:"PGRST000",status:503}};}
          return {data:null};
        }
        throw Error("Unexpected synthetic account request");
      }};
      const host=document.createElement("div");host.id="account-fixture";document.body.append(host);
      window.EorapPracticumReview.mount({db,box:host,cohort:{id:"synthetic-cohort",institution_id:"synthetic-center",name:"계정 검증",target_hours:130},onBack:()=>{},initialTab:"access"});
    })()`);
    const accountText=()=>js("document.querySelector('#account-fixture').innerText");
    const accountVisible=label=>waitFor(async()=> (await accountText()).includes(label),label);
    const accountClick=label=>js("Array.from(document.querySelectorAll('#account-fixture button')).find(b=>b.textContent.trim()==="+JSON.stringify(label)+"&&!b.disabled).click()");
    const accountRowAction=(person,label)=>js("Array.from(Array.from(document.querySelectorAll('#account-fixture tbody tr')).find(r=>r.textContent.includes("+JSON.stringify(person)+")).querySelectorAll('button')).find(b=>b.textContent.trim()==="+JSON.stringify(label)+").click()");
    await accountVisible("전체 실습생 2명");
    await accountVisible("실습생 가입 및 계정 관리 안내");
    assert.equal(await js("document.querySelectorAll('#account-fixture section[aria-labelledby=pr-account-guide-title] dt').length"),5);
    assert.equal(await js("document.querySelectorAll('#account-fixture section[aria-labelledby=pr-account-guide-title] ol li').length"),5);
    assert.match(await accountText(),/등록된 실습생 이메일로 개인 가입 링크가 포함된 안내메일을 보냅니다/);
    assert.equal(await js("Array.from(document.querySelectorAll('#account-fixture button')).some(b=>b.textContent.trim()==='가입 메일 발송')"),true);
    assert.match(await accountText(),/출석 또는 실습 완료 여부를 뜻하지 않습니다/);
    assert.equal(await js("document.documentElement.scrollWidth > innerWidth"),false);
    await accountClick("초대 대기 1명");
    assert.equal(await js("Array.from(document.querySelectorAll('#account-fixture tbody tr')).some(r=>r.textContent.includes('계정검증 A'))"),false);
    await accountRowAction("계정검증 B","접근 중지");
    await accountVisible("계정검증 B 실습생의 접근을 중지했습니다.");
    await accountVisible("접근 중지 1명");
    assert.equal(await js("Array.from(document.querySelectorAll('#account-fixture [data-account-filter]')).find(b=>b.dataset.accountFilter==='').getAttribute('aria-pressed')"),"true");
    await accountRowAction("계정검증 B","접근 재개");
    await accountVisible("처리 결과를 확인하지 못했습니다.");
    assert.equal(await js("Array.from(document.querySelectorAll('#account-fixture tbody tr')).find(r=>r.textContent.includes('계정검증 B')).querySelector('.pr-row').inert"),true);
    await accountClick("가입 상태 새로고침");
    await accountVisible("최신 가입 상태를 확인했습니다.");
    await accountVisible("초대 대기 1명");
    assert.deepEqual(await js("window.accountChanges"),[{name:"practicum_revoke",person:"account-b"},{name:"practicum_restore_access",person:"account-b"}]);


  } finally {
    cdp?.close();
    chrome.kill();
    await new Promise(resolve => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});


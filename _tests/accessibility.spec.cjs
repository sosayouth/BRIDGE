const { test, expect } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;

async function verifiedGuideFixture(page){
  await page.addInitScript(()=>{
    if(location.pathname!=="/"&&!location.pathname.endsWith("/index.html"))return;
    window.supabase={createClient:()=>({
      auth:{getUser:async()=>({data:{user:{id:"guide-fixture"}}}),onAuthStateChange(){}},
      from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{user_id:"guide-fixture",role:"instructor",status:"active",institution_id:"one"}})})})})
    })};
  });
}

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

test("mobile practicum navigation and metric grids adapt at 390 and 320 CSS pixels", async ({page})=>{
  await page.goto("/trainee.html?mode=observer",{waitUntil:"domcontentloaded"});
  await expect(page.getByText("역할별 가상 체험",{exact:false}).first()).toBeVisible();
  await page.evaluate(()=>{
    const fixture=document.createElement("section");
    fixture.id="mobile-layout-fixture";
    fixture.className="pr-app pr-panel";
    fixture.innerHTML='<nav class="pr-nav pr-row"><button class="pr-btn" aria-current="page">차수 운영현황</button><button class="pr-btn">일지·보고서 검토</button><button class="pr-btn">실습 마감 확인</button></nav><div class="pr-grid"><div class="pr-stat"><span>개인별 목표시간 달성률</span><strong>84.5%</strong></div><div class="pr-stat"><span>확인 필요 실습생</span><strong>20명</strong></div></div><div class="pr-scroll"><table class="pr-table"><thead><tr><th scope="col">실습생</th><th scope="col">일지·보고서</th></tr></thead><tbody><tr><td>가상 실습생</td><td>검증 기록</td></tr></tbody></table></div>';
    document.querySelector("main").append(fixture);
  });
  for(const width of [390,320]){
    await page.setViewportSize({width,height:844});
    const metrics=await page.locator("#mobile-layout-fixture").evaluate(root=>{
      const nav=root.querySelector(".pr-nav"),grid=root.querySelector(".pr-grid"),scroll=root.querySelector(".pr-scroll");
      return {navCols:getComputedStyle(nav).gridTemplateColumns.split(" ").length,
        statCols:getComputedStyle(grid).gridTemplateColumns.split(" ").length,
        heights:[...nav.querySelectorAll("button")].map(b=>b.getBoundingClientRect().height),
        localScroll:scroll.scrollWidth>scroll.clientWidth,
        documentOverflow:document.documentElement.scrollWidth>innerWidth+1};
    });
    expect(metrics.navCols).toBe(2);
    expect(metrics.statCols).toBe(width===320?1:2);
    expect(metrics.heights.every(h=>h>=44)).toBe(true);
    expect(metrics.localScroll).toBe(true);
    expect(metrics.documentOverflow).toBe(false);
  }
});

test("shared dashboard status semantics retain text and readable contrast", async ({page})=>{
  await page.goto("/trainee.html?mode=observer",{waitUntil:"domcontentloaded"});
  await expect(page.getByText("역할별 가상 체험",{exact:false}).first()).toBeVisible();
  const styles=await page.evaluate(()=>{
    const root=document.createElement("section");
    root.className="pr-app pr-panel";
    document.querySelector("main").append(root);
    const statuses=["missing","scheduled","draft","submitted","invited","registered","reviewed","active","changes","unlinked","revoked"];
    const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number);
    const luminance=value=>rgb(value).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
      .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
    return statuses.map(status=>{
      const badge=window.EorapPracticum.badge(status);
      root.append(badge);
      const css=getComputedStyle(badge),a=luminance(css.color),b=luminance(css.backgroundColor);
      return {status,label:badge.textContent,bg:css.backgroundColor,fg:css.color,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
    });
  });
  const by=status=>styles.find(s=>s.status===status);
  expect(by("submitted").label).toBe("검토 대기");
  expect(by("reviewed").label).toBe("검토 완료");
  expect(by("revoked").label).toBe("접근 중지");
  expect(by("submitted").bg).not.toBe(by("reviewed").bg);
  expect(by("changes").bg).not.toBe(by("revoked").bg);
  expect(by("draft").bg).toBe(by("submitted").bg);
  expect(by("reviewed").bg).toBe(by("active").bg);
  for(const style of styles)expect(style.contrast,style.status).toBeGreaterThanOrEqual(4.5);
});

test("Chromium prints synthetic diary and report bundles to multi-page A4 PDF", async ({page})=>{
  await page.goto("/admin.html?mode=observer",{waitUntil:"domcontentloaded"});
  await expect(page.getByRole("heading",{name:"검증 기관 둘",exact:true})).toBeVisible();
  await page.setViewportSize({width:673,height:1000});
  await page.emulateMedia({media:"print"});
  await page.evaluate(async()=>{
    window.print=()=>{};
    const cohort={start_date:"2027-01-04",end_date:"2027-01-22"};
    const entry={title:"현장실습일지 [서식 08]",day:"2027-01-04",person_name:"가상 실습생",
      institution:"검증 기관",cohort:"검증 차수",fields:[{key:"goal",label:"목표"},{key:"activities",label:"실습내용"},{key:"reflection",label:"성찰"}]};
    const version={number:1,submitted_at:"2027-01-04T09:00:00Z",outcome:"reviewed",minutes:480,
      feedback:"검증 피드백",body:{goal:"연습 목표",activities:Array.from({length:95},(_,i)=>"검증 활동 "+i+" "+ "가나다라마바사 ".repeat(5)).join("\n"),reflection:"검증 성찰"}};
    const report={...entry,title:"기관분석 보고서 [서식 09]",day:null,fields:[{key:"activities",label:"기관분석"}]};
    await window.EorapPracticum.printBundle(null,[{item:entry,version},{item:report,version:{...version,body:{activities:"검증 보고서"}}}],cohort);
  });
  const metrics=await page.locator(".pr-print-only").evaluate(root=>{
    const sheet=root.getBoundingClientRect();
    return {documents:root.querySelectorAll(".pr-print-document").length,
      headerPadding:getComputedStyle(root.querySelector(".pr-print-header")).paddingTop,
      signatures:getComputedStyle(root.querySelector("tr:has(.pr-print-signatures)")).breakInside,
      overflow:[...root.querySelectorAll("table")].some(t=>t.getBoundingClientRect().right>sheet.right+1)};
  });
  expect(metrics.documents).toBe(2);
  expect(metrics.headerPadding).toBe("0px");
  expect(metrics.signatures).toBe("avoid-page");
  expect(metrics.overflow).toBe(false);
  const pdf=await page.pdf({preferCSSPageSize:true,printBackground:false,displayHeaderFooter:false});
  const raw=pdf.toString("latin1");
  expect(raw.startsWith("%PDF-")).toBe(true);
  expect((raw.match(/\/Type\s*\/Page\b/g)||[]).length).toBeGreaterThanOrEqual(3);
  const boxes=[...raw.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
  expect(boxes.length).toBeGreaterThan(0);
  for(const box of boxes){
    expect(Math.abs(Number(box[1])-595.28)).toBeLessThan(2);
    expect(Math.abs(Number(box[2])-841.89)).toBeLessThan(2);
  }
  await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".pr-print-only")).toHaveCount(0);
});

test("QR library is not fetched at startup and loads once after an explicit request",async({page})=>{
  let requests=0;
  await page.route("**/vendor/qrcode.min.js*",async route=>{
    requests++;
    if(requests===1)await route.abort();
    else await route.continue();
  });
  await page.goto("/trainee.html?mode=observer",{waitUntil:"domcontentloaded"});
  await expect(page.getByText("역할별 가상 체험",{exact:false}).first()).toBeVisible();
  expect(requests).toBe(0);
  const failure=await page.evaluate(async()=>{
    try{await window.EorapPracticum.loadQrCode();return false;}catch{return true;}
  });
  expect(failure).toBe(true);
  const loaded=await page.evaluate(async()=>{
    const ui=window.EorapPracticum;
    const [a,b]=await Promise.all([ui.loadQrCode(),ui.loadQrCode()]);
    const host=document.createElement("div");
    document.body.append(host);
    new a(host,{text:"https://example.invalid/fixture",width:100,height:100,correctLevel:a.CorrectLevel.M});
    return {same:a===b,rendered:!!host.querySelector("canvas,img,table")};
  });
  expect(loaded).toEqual({same:true,rendered:true});
  expect(requests).toBe(2);
  await page.evaluate(()=>window.EorapPracticum.loadQrCode().then(()=>true));
  expect(requests).toBe(2);
});

test("training correction can be rejected, requested again, approved and reset without server writes",async({page})=>{
  await page.goto("/trainee.html?mode=observer",{waitUntil:"domcontentloaded"});
  await expect(page.getByRole("heading",{name:"출결 정정 연습",exact:true})).toBeVisible();
  const action=name=>page.getByRole("button",{name,exact:true}).click();
  await expect(page.getByText("상태: 퇴근 미기록",{exact:true})).toBeVisible();
  await page.getByLabel("정정 사유",{exact:true}).fill("연습 종료 기록 누락");
  await action("연습 정정 요청");
  await expect(page.getByText("상태: 정정 승인 대기",{exact:true})).toBeVisible();
  await action("기관관리자");
  await page.getByLabel("정정 확인 의견",{exact:true}).fill("연습 증빙 보완 필요");
  await action("연습 정정 반려");
  await expect(page.getByText("상태: 정정 반려",{exact:true})).toBeVisible();
  await action("실습생");
  await page.getByLabel("정정 사유",{exact:true}).fill("연습 증빙 확인 후 재신청");
  await action("연습 정정 요청");
  await action("기관관리자");
  await page.getByLabel("정정 확인 의견",{exact:true}).fill("연습 확인 완료");
  await action("연습 정정 승인");
  await expect(page.getByText("상태: 정정 승인",{exact:true})).toBeVisible();
  await expect(page.getByText("출석 09:00 · 종료 18:00",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"행정 마감 연습",exact:true})).toBeVisible();
  await expect(page.getByText("미완료 자료 2건",{exact:true})).toBeVisible();
  await page.evaluate(()=>{window.print=()=>{};});
  await action("연습 마감 점검표 인쇄");
  await expect(page.locator(".pr-print-only")).toContainText("교육용 · 실제 평가서 또는 확인서가 아닙니다.");
  await expect(page.locator(".pr-print-only")).toContainText("확인서 발급: 담당자 확인 필요");
  await page.evaluate(()=>window.dispatchEvent(new Event("afterprint")));
  await page.evaluate(()=>{window.confirm=()=>true;});
  await action("연습 기록 초기화");
  await expect(page.getByText("상태: 퇴근 미기록",{exact:true})).toBeVisible();
  await expect(page.getByText("연습 증빙 확인 후 재신청",{exact:false})).toHaveCount(0);
});

test("R1 shared visual identity keeps all entry routes, readable hierarchy, and mobile overflow boundaries",async({page})=>{
  await verifiedGuideFixture(page);
  for(const [path,surface,ready] of [["/","guide","이용하실 공간을 선택해 주세요"],["/admin.html","admin","담당자 로그인"],["/trainee.html","trainee","실습생 로그인"]]){
    await page.goto(path,{waitUntil:"domcontentloaded"});
    await expect(page.getByText(ready,{exact:false}).first()).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-bridge-surface",surface);
    const shared=await page.evaluate(()=>({brand:getComputedStyle(document.documentElement).getPropertyValue("--bridge-brand").trim(),css:[...document.styleSheets].some(s=>s.href?.includes("bridge-design.css?v=4")),background:getComputedStyle(document.body).backgroundColor}));
    expect(shared.brand).toBe("#3659a6");
    expect(shared.css).toBe(true);
    expect(shared.background).toBe("rgb(246, 248, 252)");
    for(const width of [320,390,768,1280]){
      await page.setViewportSize({width,height:900});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),surface+" "+width).toBe(false);
    }
  }
  await page.goto("/",{waitUntil:"domcontentloaded"});
  await expect(page.getByRole("link",{name:"실습생으로 접속",exact:true})).toHaveAttribute("href","./trainee.html");
  await expect(page.getByRole("link",{name:"직원·기관으로 접속",exact:true})).toHaveAttribute("href","#home");
  await expect(page.getByRole("link",{name:"게스트로 접속",exact:true})).toHaveAttribute("href","./admin.html?mode=observer&guest=1");
  expect(await page.locator(".bridge-entry-features").count()).toBe(3);
  await page.getByRole("link",{name:"직원·기관으로 접속",exact:true}).click();
  await expect(page.getByRole("navigation",{name:"주 메뉴"})).toBeVisible();
});

test("Colorful guide uses distinct stage and form accents with visible labels",async({page})=>{
  await verifiedGuideFixture(page);
  await page.goto("/#home",{waitUntil:"domcontentloaded"});
  await expect(page.locator(".bridge-stage-card")).toHaveCount(6);
  const colors=await page.locator(".bridge-stage-card").evaluateAll(cards=>cards.map(c=>getComputedStyle(c).borderTopColor));
  expect(new Set(colors).size).toBeGreaterThanOrEqual(5);
  await expect(page.locator(".bridge-quick-links .btn")).toHaveCount(4);
  await page.locator('nav button[data-nav="forms"]').click();
  await expect(page.locator(".bridge-form-card").first()).toBeVisible();
  const forms=await page.locator(".bridge-form-card").evaluateAll(cards=>cards.map(c=>getComputedStyle(c).borderLeftColor));
  expect(new Set(forms).size).toBeGreaterThanOrEqual(2);
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)).toBe(false);
  }
});

test("R7 grouped task menus show unique pastel backgrounds, dark labels, icons and accessible selected state",async({page})=>{
  await page.goto("/admin.html?mode=observer",{waitUntil:"domcontentloaded"});
  await expect(page.getByRole("heading",{name:"검증 기관 둘",exact:true})).toBeVisible();
  const names=[["overview","차수 운영현황"],["attendance","입실·퇴실 기록"],["individual","실습생 개인 관리"],["progress","일지·보고서 검토"],["access","실습생 등록·계정"]];
  await page.evaluate(names=>{
    const ui=window.EorapPracticum,nav=ui.el("nav",null,"pr-nav bridge-grouped-nav");
    nav.id="r7-menu-fixture";
    nav.setAttribute("aria-label","R7 검증 메뉴");
    const items=names.map(([key,label],i)=>{
      const b=ui.button(label,()=>{},i===0);
      ui.decorateMenu(b,key);
      if(i===0)b.setAttribute("aria-current","page");
      return b;
    });
    nav.append(ui.menuGroup("일상 운영",items));
    const settings=["prepare","calendar","reports","print","defaults","clone","shared","trash"].map(key=>ui.decorateMenu(ui.button(key,()=>{}),key));
    nav.append(ui.menuGroup("준비·설정",settings));
    document.querySelector("main").append(nav);
  },names);
  const nav=page.locator("#r7-menu-fixture");
  await expect(nav.getByRole("group",{name:"일상 운영"})).toBeVisible();
  const values=await nav.getByRole("button").evaluateAll(buttons=>buttons.map(b=>{
    const css=getComputedStyle(b);
    const lum=value=>value.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
    const a=lum(css.color),c=lum(css.backgroundColor);
    return {label:b.textContent,fg:css.color,bg:css.backgroundColor,contrast:(Math.max(a,c)+.05)/(Math.min(a,c)+.05),icon:b.querySelector("svg")?.getAttribute("aria-hidden")};
  }));
  expect(values[0].fg).toBe("rgb(255, 255, 255)");
  for(const row of values.slice(1))expect(row.fg).toBe("rgb(24, 34, 48)");
  expect(new Set(values.map(v=>v.bg)).size).toBeGreaterThanOrEqual(6);
  for(const row of values){expect(row.contrast,row.label).toBeGreaterThanOrEqual(4.5);expect(row.icon).toBe("true");}
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:900});
    const metrics=await nav.evaluate(root=>({overflow:document.documentElement.scrollWidth>innerWidth+1,
      local:root.scrollWidth>root.clientWidth+1,
      height:[...root.querySelectorAll("button")].every(b=>b.getBoundingClientRect().height>=44),
      cols:getComputedStyle(root.querySelector(".bridge-menu-items")).gridTemplateColumns.split(" ").length}));
    expect(metrics.overflow,width+" document").toBe(false);
    expect(metrics.local,width+" group").toBe(false);
    expect(metrics.height).toBe(true);
    if(width<=640)expect(metrics.cols).toBe(2);
  }
});



// Isolated learner presentation regression: no production requests or real student records.
test("trainee theme preserves navigation, attendance gating, progress and report actions", async ({page})=>{
  const today="2026-12-18";
  const items=[
    {day:"2026-12-17",status:"reviewed",minutes:480,version:1,work_id:"d1",due_at:"2026-12-17T18:00:00+09:00"},
    {day:today,status:"missing",version:0,due_at:today+"T18:00:00+09:00"},
    {title:"기관 운영분석 보고서",status:"reviewed",version:1,work_id:"r1",due_at:"2027-01-01T18:00:00+09:00"},
    {title:"지역사회 조사·분석 보고서",status:"missing",version:0,due_at:"2027-01-01T18:00:00+09:00"}
  ];
  const fixture={
    practicum_home:[{id:"p1",name:"가상 실습생",institution:"점검 기관",cohort:"점검 차수"}],
    practicum_student:{today,can_write:true,target_minutes:7800,items},
    practicum_attendance_status:{day:today,scheduled_day:false,configured:true,available:false,can_record:false},
    practicum_attendance_test_status:null,
    bridge_participation:[],
    practicum_shared_list:[{title:"가상 공지",body:"검증용 공지",kind:"notice",audience_all:true,created_at:today}]
  };
  await page.route("**/fixture-sdk.js",route=>route.fulfill({
    contentType:"application/javascript",
    body:`window.supabase={createClient:()=>({auth:{onAuthStateChange(){},getUser:async()=>({data:{user:{id:"u"}}})},rpc:async(name)=>{window.__themeCalls=(window.__themeCalls||[]).concat(name);const mock=${JSON.stringify(fixture)};return {data:mock[name]??null,error:null}}})}`
  }));
  await page.route("https://*.supabase.co/**",route=>route.abort());
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.goto("/trainee.html",{waitUntil:"domcontentloaded"});
  await expect(page.getByRole("heading",{name:"오늘의 실습",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"오늘 입실·퇴실",exact:true})).toBeVisible();
  await expect(page.locator("#trainee-menu > .pr-btn > .bridge-menu-icon")).toHaveCount(7);
  await expect(page.locator("#trainee-menu [data-bridge-task=shared] > svg")).toHaveCount(1);
  await expect(page.getByRole("button",{name:"입실하기",exact:true})).toBeDisabled();
  await expect(page.locator("progress")).toHaveAttribute("value","480");
  await expect(page.locator("progress")).toHaveAttribute("max","7800");
  const daily=await page.locator(".learner-message-text").first().innerText();
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:900});
    const tiles=await page.locator(".pr-nav > .pr-btn").evaluateAll(buttons=>buttons.map(b=>{const r=b.getBoundingClientRect();return {top:r.top,height:r.height,width:r.width,iconCount:b.querySelectorAll(":scope > .bridge-menu-icon").length};}));
    expect(tiles).toHaveLength(7);
    expect(tiles.every(t=>t.iconCount===1)).toBe(true);
    expect(Math.max(...tiles.map(t=>t.height))-Math.min(...tiles.map(t=>t.height))).toBeLessThan(1.5);
    const first=tiles.filter(t=>Math.abs(t.top-tiles[0].top)<1.5);
    expect(first.length).toBe(width>740?5:2);
    expect(Math.max(...first.map(t=>t.width))-Math.min(...first.map(t=>t.width))).toBeLessThan(1.5);
    for(const name of ["내 실습일지","내 보고서","지도자 의견","공지·자료실","교육·설문·평가","BRIDGE에 보태기","오늘의 실습"]){
      const tab=page.getByRole("button",{name,exact:true});
      await tab.click();
      await expect(page.getByRole("heading",{name,exact:true})).toBeVisible();
      await expect(tab).toHaveAttribute("aria-current","page");
      expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),width+" "+name).toBe(false);
      if(name==="내 보고서"){
        await expect(page.getByRole("button",{name:"수정",exact:true})).toHaveCount(1);
        await page.getByPlaceholder("일지 날짜 또는 보고서 이름").fill("기관");
        await expect(page.locator(".bridge-work-card")).toHaveCount(1);
      }
      if(name==="교육·설문·평가")await expect(page.getByText("아직 참여할 설문이 없어요")).toBeVisible();
      if(name==="BRIDGE에 보태기")await expect(page.getByRole("button",{name:"보내기",exact:true})).toBeVisible();
      if(name==="공지·자료실")await expect(page.getByText("[전체 기관 공지] 가상 공지")).toBeVisible();
    }
    await expect(page.locator(".learner-message-text").first()).toHaveText(daily);
  }
  const axe=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  expect(axe.violations.filter(v=>["serious","critical"].includes(v.impact))).toEqual([]);
  await page.emulateMedia({media:"print"});
  await expect(page.locator(".learner-message").first()).toBeHidden();
  expect(errors).toEqual([]);
  const calls=await page.evaluate(()=>window.__themeCalls);
  expect(calls.every(name=>Object.hasOwn(fixture,name))).toBe(true);
});


test("anonymous survey displays per-question free text without identity",async({page})=>{
  await page.route("https://*.supabase.co/**",route=>route.abort());
  await page.goto("/trainee.html",{waitUntil:"domcontentloaded"});
  await page.evaluate(()=>{
    const survey={id:"qa",title:"익명 자유 응답 검증",kind:"ot",anonymous:true,status:"closed",institution_id:null,questions:[{id:"q1",type:"text",label:"궁금한 점"}]};
    const db={rpc:async(name,args)=>({data:args.p_action==="staff_list"?[survey]:{count:5,total:5,stats:[{id:"q1",label:"궁금한 점",type:"text",texts:["가상 의견", "가상 질문"]}],responses:[]},error:null})};
    const fixture=document.createElement("section");fixture.id="anonymous-free-text-fixture";fixture.append(window.BridgeParticipation.staffSurvey(db,"all",[]));document.body.append(fixture);
  });
  const fixture=page.locator("#anonymous-free-text-fixture");
  await fixture.getByRole("button",{name:"결과 조회·새로고침"}).click();
  await expect(fixture.getByText("가상 의견",{exact:true})).toBeVisible();
  await expect(fixture.getByText("자유 응답 2건",{exact:true})).toBeVisible();
  await expect(fixture.getByRole("button",{name:"익명 자유 응답 CSV 저장"})).toBeVisible();
  await expect(fixture.getByRole("button",{name:"응답 CSV 저장",exact:true})).toHaveCount(0);
});

test("guest uses the actual student and institution manager screens with isolated read-only example data", async ({page})=>{
  await page.route("**/fixture-sdk.js",route=>route.fulfill({contentType:"application/javascript",body:`
window.supabase={createClient(){return {auth:{getSession:async()=>({data:{session:{}}}),getUser:async()=>({data:{user:{id:"guest-user"}}}),onAuthStateChange(){}},rpc:async(name)=>name==="practicum_observer_access"?{data:{login_id:"guest",scope_name:"guest example"}}:{error:{message:"unexpected real request"}}}}};
`}));
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto("/admin.html?mode=observer&guest=1");
  await expect(page.getByRole("navigation",{name:"실습 관리 메뉴"})).toBeVisible();
  await expect(page.getByText("게스트 조회 전용", {exact:false})).toBeVisible();
  const mainNav=page.getByRole("navigation",{name:"실습 관리 메뉴"});
  for(const tab of ["명단","공지","설문","실적","보태기","직원 계정 관리","휴지통·복원","변경 기록","운영"]){
    await mainNav.getByRole("button",{name:tab,exact:true}).click();
    await expect(page.locator("#content")).not.toBeEmpty();
  }
  await expect(page.getByRole("button",{name:"준비",exact:true})).toBeVisible();
  await page.getByRole("button",{name:"준비",exact:true}).click();
  const detail=page.getByRole("navigation",{name:"실습 운영 메뉴"});
  await expect(detail).toBeVisible();
  for(const tab of ["차수 운영현황","실습생 개인 관리","입실·퇴실 기록","일지·보고서 검토","실습생 등록·계정","실습일·일지 마감","보고서 양식과 제출기한","기관 출력 설정","기관 운영 기본설정","차수 설정 복제","실습 마감 확인","중단·보관 자료"]){
    await detail.getByRole("button",{name:tab,exact:true}).click();
    await expect(detail.getByRole("button",{name:tab,exact:true})).toHaveAttribute("aria-current","page");
  }
  const denied=await page.evaluate(async()=>{
    const {createGuestClient}=await import("/bridge-guest.mjs");
    const {db}=await createGuestClient("manager");
    return [(await db.from("people").delete().eq("id","demo-person")).error?.message,
      (await db.rpc("practicum_save",{})).error?.message,
      (await db.functions.invoke("practicum-invite")).error?.message];
  });
  expect(denied.every(x=>x?.includes("조회 전용"))).toBe(true);
  await page.getByRole("link",{name:"실습생 공간 둘러보기"}).click();
  const traineeNav=page.getByRole("navigation",{name:"실습생 메뉴"});
  await expect(traineeNav).toBeVisible();
  for(const tab of ["오늘의 실습","내 실습일지","내 보고서","지도자 의견","공지·자료실","교육·설문·평가","BRIDGE에 보태기"]){
    await traineeNav.getByRole("button",{name:tab,exact:true}).click();
    await expect(traineeNav.getByRole("button",{name:tab,exact:true})).toHaveAttribute("aria-current","page");
  }
  expect(errors).toEqual([]);
});

test("guest guide uses existing guide with published material and isolated read-only browser state",async({page})=>{
  await page.addInitScript(()=>{
    if(location.pathname!=="/"&&!location.pathname.endsWith("/index.html"))return;
    localStorage.setItem("bwyf-practice-v1",JSON.stringify({schema:1,posts:[{id:"private",title:"직원 브라우저 전용 기록"}],favorites:[],customFiles:{}}));
    window.supabase={createClient:(_,__,options)=>{
      window.__guideKey=options.auth.storageKey;
      return {auth:{getUser:async()=>({data:{user:{id:"guest"}}}),onAuthStateChange(){}},
        rpc:async(name)=>({data:name==="practicum_observer_access"?{login_id:"guest"}:null,error:null})};
    }};
  });
  await page.route("https://*.supabase.co/**",route=>route.abort());
  await page.goto("/?guest=1#home");
  await expect(page.getByText("게스트 체험 · 조회 전용",{exact:true})).toBeVisible();
  await expect(page.locator(".bridge-stage-card")).toHaveCount(6);
  const nav=page.getByRole("navigation",{name:"주 메뉴"});
  for(const key of ["practice","agreements","forms","board","centers","saved","workflow","official","settings","admin"]){
    await nav.locator('button[data-nav="'+key+'"]').click();
    await expect(page.locator("#main")).not.toBeEmpty();
  }
  await nav.locator('button[data-nav="forms"]').click();
  await page.locator("[data-form]").first().click();
  await expect(page.locator("#modal")).toBeVisible();
  await page.locator("#modal [data-close]").click();
  await nav.locator('button[data-nav="board"]').click();
  await expect(page.locator("#newPost")).toBeDisabled();
  await expect(page.getByText("직원 브라우저 전용 기록")).toHaveCount(0);
  await nav.locator('button[data-nav="settings"]').click();
  await expect(page.locator("#restoreBtn")).toBeDisabled();
  await expect(page.locator("#updateManual")).toBeDisabled();
  await nav.locator('button[data-nav="manual"]').click();
  await expect(page.locator("[data-manual]").first()).toBeVisible();
  await page.locator("[data-manual]").first().click();
  await expect(page.locator(".manual-article")).toBeVisible();
  await expect(page.locator(".manual-editor-link")).toHaveCount(0);
  expect(await page.evaluate(()=>window.__guideKey)).toBe("eorapshow-observer-session");
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem("bwyf-practice-v1")).posts[0].id)).toBe("private");
});
test("guest guide rejects a session without current guest access",async({page})=>{
  await page.addInitScript(()=>{
    window.supabase={createClient:()=>({auth:{getUser:async()=>({data:{user:{id:"expired"}}}),onAuthStateChange(){}},rpc:async()=>({data:null,error:null})})};
  });
  await page.goto("/?guest=1#home");
  await expect(page.getByRole("link",{name:"게스트 로그인",exact:true})).toBeVisible();
  await expect(page.locator("#staff-guide")).toBeHidden();
});

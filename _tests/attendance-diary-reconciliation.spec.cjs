"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.resolve(__dirname,"..");
function auditFixture(){
  const window={};
  vm.runInNewContext(fs.readFileSync(path.join(root,"practicum-attendance-audit.js"),"utf8"),{window});
  return window.EorapAttendanceAudit;
}
function uiFixture(){
  const window={};
  vm.runInNewContext(fs.readFileSync(path.join(root,"practicum-ui.js"),"utf8"),{window});
  return window.EorapPracticum;
}
function record(day,minutes,start="09:00",end="18:00",history=[]){
  return {day,minutes,entry:{start_time:start,end_time:end,history}};
}
function days130(){
  return Array.from({length:17},(_,i)=>record(
    "2026-11-"+String(i+1).padStart(2,"0"),
    i<15?480:300,"09:00",i<15?"18:00":"15:00"
  ));
}
test("exactly 130h on 17 unique approved dates passes numerical check without certifying completion",()=>{
  const result=auditFixture().reconcile({rows:days130()});
  assert.equal(result.confirmedDays,17);
  assert.equal(result.confirmedMinutes,7800);
  assert.equal(result.targetMinutes,7800);
  assert.equal(result.issues.length,0);
  assert.equal(result.flaggedDays,0);
  assert.equal(result.meetsNumbers,true);
  assert.equal(result.numericallyClear,true);
});
test("a higher cohort target preserves the minimum 130h and requires the actual target",()=>{
  const audit=auditFixture();
  const rows=days130();
  assert.equal(audit.reconcile({rows},{targetHours:140}).targetMinutes,8400);
  assert.equal(audit.reconcile({rows},{targetHours:140}).numericallyClear,false);
  assert.equal(audit.reconcile({rows},{targetHours:30}).targetMinutes,7800);
});
test("approved diary without checked-in and checked-out times flags a risk even if the 130h sum is met",()=>{
  const rows=days130();
  rows[0]=record(rows[0].day,480,null,null);
  const result=auditFixture().reconcile({rows});
  assert.equal(result.meetsNumbers,true);
  assert.equal(result.numericallyClear,false);
  assert.deepEqual(Array.from(new Set(result.issues.map(x=>x.code))),["no_attendance"]);
  assert.equal(result.flaggedDays,1);
});
test("approved diary minutes exceeding physical presence time is flagged; equal duration is not",()=>{
  const rows=days130();
  rows[0]=record(rows[0].day,480,"09:00","13:00");
  const result=auditFixture().reconcile({rows});
  assert.equal(result.issues.some(x=>x.code==="diary_exceeds_presence"),true);
  assert.equal(result.numericallyClear,false);
  assert.equal(auditFixture().reconcile({rows:[record("2026-11-01",240,"09:00","13:00")]}).issues.length,0);
});
test("malformed, reversed and absent times are distinct from pending corrections",()=>{
  const audit=auditFixture();
  const rows=[
    record("2026-11-01",480,"10:00","09:00"),
    record("2026-11-02",480,"24:01","18:00"),
    record("2026-11-03",null,"09:00","18:00",[{status:"pending"}])
  ];
  const result=audit.reconcile({rows});
  assert.equal(result.rows[0].flags.some(x=>x.code==="invalid_attendance"),true);
  assert.equal(result.rows[1].flags.some(x=>x.code==="no_attendance"),true);
  assert.equal(result.rows[2].flags.some(x=>x.code==="unreviewed_attendance"),true);
  assert.equal(result.rows[2].flags.some(x=>x.code==="pending_correction"),true);
});
test("only attendance records, unapproved diaries and pending approval never qualify as confirmed hours",()=>{
  const rows=days130();
  rows[3]=record(rows[3].day,null,"09:00","18:00",[{status:"pending"}]);
  const result=auditFixture().reconcile({rows});
  assert.equal(result.confirmedMinutes,7320);
  assert.equal(result.confirmedDays,16);
  assert.equal(result.numericallyClear,false);
  assert.equal(result.rows[3].flags.some(x=>x.code==="unreviewed_attendance"),true);
});
test("duplicate reviewed dates are excluded regardless of row order; no double counting into 130h",()=>{
  const audit=auditFixture();
  const rows=days130();
  rows.push(record(rows[0].day,240,"09:00","13:00"));
  const first=audit.reconcile({rows});
  const reversed=audit.reconcile({rows:rows.slice().reverse()});
  assert.equal(first.confirmedMinutes,7320);
  assert.equal(reversed.confirmedMinutes,7320);
  assert.equal(first.confirmedDays,16);
  assert.equal(first.issues.filter(x=>x.code==="duplicate_day").length,2);
  assert.equal(first.flaggedDays,1);
  assert.equal(first.numericallyClear,false);
});
test("4-to-8h daily boundary, zero, invalid minutes and submitted pending records are never treated as clear",()=>{
  const audit=auditFixture();
  const rows=[
    record("2026-11-01",239),
    record("2026-11-02",481),
    record("2026-11-03",0),
    record("2026-11-04","480"),
    record("2026-11-05",null)
  ];
  const result=audit.reconcile({rows});
  assert.equal(result.rows[0].flags.some(x=>x.code==="daily_range"),true);
  assert.equal(result.rows[1].flags.some(x=>x.code==="daily_range"),true);
  assert.equal(result.rows[2].flags.some(x=>x.code==="daily_range"),true);
  assert.equal(result.rows[3].flags.some(x=>x.code==="invalid_review_minutes"),true);
  assert.equal(result.rows[4].flags.some(x=>x.code==="unreviewed_attendance"),true);
  assert.equal(result.numericallyClear,false);
});
test("staff closeout cannot silently count duplicate reviewed dates as a numerical completion",()=>{
  const {confirmedPractice,practiceStandards}=uiFixture();
  const rows=days130().map(x=>({day:x.day,status:"reviewed",minutes:x.minutes}));
  const good=confirmedPractice(rows,"2026-12-05");
  assert.equal(good.minutes,7800);
  assert.equal(good.days,17);
  assert.equal(good.duplicateDays,0);
  assert.equal(good.shortfall,"");
  const bad=confirmedPractice([...rows,{...rows[0],minutes:240}],"2026-12-05");
  assert.equal(bad.days,16);
  assert.equal(bad.minutes,7320);
  assert.equal(bad.duplicateDays,1);
  assert.match(bad.shortfall,/중복 검토 완료 실습일 1일 확인/);
  assert.match(bad.shortfall,/부족/);
  const reordered=confirmedPractice([{...rows[0],minutes:240},...rows],"2026-12-05");
  assert.equal(reordered.minutes,bad.minutes);
  const notReviewed=confirmedPractice([...rows.slice(0,16),{...rows[16],status:"submitted"}],"2026-12-05");
  assert.equal(notReviewed.minutes,7500);
  assert.equal(practiceStandards.minutes,7800);
});
test("client uses read-only attendance_report RPC, and does not introduce a completion certificate or privileged write",()=>{
  const admin=fs.readFileSync(path.join(root,"admin.html"),"utf8");
  const trainee=fs.readFileSync(path.join(root,"trainee.html"),"utf8");
  const attendance=fs.readFileSync(path.join(root,"practicum-attendance.js"),"utf8");
  assert.match(admin,/practicum-attendance-audit\.js\?v=2/);
  assert.match(admin,/practicum-attendance\.js\?v=10"/);
  assert.match(trainee,/practicum-attendance\.js\?v=10"/);
  assert.match(admin,/practicum-ui\.js\?v=(?:1[1-9]|[2-9]\d+)"/);
  assert.match(trainee,/practicum-ui\.js\?v=(?:1[1-9]|[2-9]\d+)"/);
  assert.match(attendance,/출결·일지 불일치 점검/);
  assert.match(attendance,/rpc\(db, "attendance_report"/);
  assert.match(attendance,/공식 이수 확정이 아닙니다/);
  assert.doesNotMatch(attendance,/rpc\(db, "practicum_certify"|rpc\(db, "attendance_certify"/);
});

test("cohort goal above 130h is reflected consistently; lower or invalid target never reduces the minimum",()=>{
  const {confirmedPractice}=uiFixture();
  const rows=days130().map(x=>({day:x.day,status:"reviewed",minutes:x.minutes}));
  const higher=confirmedPractice(rows,"2026-12-05",8400);
  assert.equal(higher.targetMinutes,8400);
  assert.equal(higher.minutes,7800);
  assert.match(higher.shortfall,/10시간 부족/);
  assert.equal(confirmedPractice(rows,"2026-12-05",1800).targetMinutes,7800);
  assert.equal(confirmedPractice(rows,"2026-12-05",NaN).targetMinutes,7800);
  assert.equal(confirmedPractice(rows,"2026-12-05",7800).shortfall,"");
  const trainee=fs.readFileSync(path.join(root,"trainee.js"),"utf8");
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(trainee,/confirmedPractice\(eligible, today, target\)/);
  assert.match(trainee,/meter\.max = targetMinutes/);
  assert.match(trainee,/일별 시간 또는 중복 기록 확인 필요/);
  assert.match(review,/confirmedPractice\(records, today, cohort\.target_hours \* 60\)/);
});

test("planned calendar warns when even maximum daily hours cannot reach the cohort goal",()=>{
  const {plannedPractice}=uiFixture();
  const days=Array.from({length:18},(_,i)=>({day:"2027-01-"+String(i+1).padStart(2,"0"),cancelled:false}));
  const short=plannedPractice(days.slice(0,15),7800);
  assert.equal(short.days,15);
  assert.equal(short.requiredDays,17);
  assert.equal(short.capacityMinutes,7200);
  assert.equal(short.missingDays,2);
  assert.equal(short.missingMinutes,600);
  assert.equal(plannedPractice(days.slice(0,17),7800).missingMinutes,0);
  const higher=plannedPractice(days.slice(0,17),8400);
  assert.equal(higher.requiredDays,18);
  assert.equal(higher.missingMinutes,240);
  assert.equal(higher.missingDays,1);
  assert.equal(plannedPractice(days,8400).missingMinutes,0);
  assert.equal(plannedPractice([...days.slice(0,15),days[0],{...days[16],cancelled:true}],1800).days,15);
  assert.equal(plannedPractice([],NaN).requiredDays,17);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/plannedPractice\(days, cohort\.target_hours \* 60\)/);
  assert.match(review,/일정 상한은 이수 판정이 아닙니다/);
});

test("learner tasks distinguish overdue, correction, today, imminent, later and missing deadline in KST",()=>{
  const {traineeTasks}=uiFixture();
  const today="2027-01-05",now=Date.parse("2027-01-05T10:00:00+09:00");
  const row=(title,status,due_at,day=null)=>({title,status,due_at,day});
  const items=[
    row("late","draft","2027-01-05T09:00:00+09:00"),
    row("correction","changes","2027-01-01T18:00:00+09:00"),
    row("today diary","missing","2027-01-12T18:00:00+09:00",today),
    row("today report","missing","2027-01-05T18:00:00+09:00"),
    row("soon 2","draft","2027-01-07T18:00:00+09:00"),
    row("soon 1","draft","2027-01-06T18:00:00+09:00"),
    row("later diary","missing","2027-01-10T18:00:00+09:00","2027-01-04"),
    row("later report","missing","2027-01-12T18:00:00+09:00"),
    row("bad date","missing","not a date"),
    row("future diary","missing","2027-01-06T18:00:00+09:00","2027-01-06"),
    row("reviewed","reviewed","2027-01-01T18:00:00+09:00"),
    row("submitted","submitted","2027-01-01T18:00:00+09:00")
  ];
  const groups=traineeTasks(items,today,true,now);
  const names=key=>Array.from(groups[key],x=>x.item.title);
  assert.deepEqual(names("overdue"),["late"]);
  assert.deepEqual(names("corrections"),["correction"]);
  assert.deepEqual(names("today"),["today report","today diary"]);
  assert.deepEqual(names("soon"),["soon 1","soon 2"]);
  assert.deepEqual(names("later"),["later diary","later report"]);
  assert.deepEqual(names("unknown"),["bad date"]);
  assert.equal(Object.values(groups).flat().length,9);
  assert.equal(Object.values(traineeTasks(items,today,false,now)).flat().length,0);
  assert.equal(traineeTasks([row("KST midnight","missing","2027-01-05T15:00:00Z")],today,true,now).soon.length,1);
  assert.equal(traineeTasks([row("exact deadline","missing","2027-01-05T01:00:00Z")],today,true,now).overdue.length,1);
  const trainee=fs.readFileSync(path.join(root,"trainee.js"),"utf8");
  assert.match(trainee,/traineeTasks\(eligible, today, canWrite\)/);
  assert.match(trainee,/현재 조회만 가능합니다/);
  assert.match(trainee,/기존 제출기한/);
});

test("assigned review queue measures elapsed time from latest submission and excludes unassigned or nonpending items",()=>{
  const {reviewQueue}=uiFixture();
  const now=Date.parse("2027-01-05T12:00:00+09:00");
  const row=(work_id,submitted_at,opts={})=>({work_id,person_id:"p1",status:"submitted",can_review:true,version:1,submitted_at,...opts});
  const entries=[
    row("fresh","2027-01-05T11:30:00+09:00",{version:2,person_id:"p2"}),
    row("long","2027-01-02T12:00:00+09:00"),
    row("older","2027-01-01T12:00:00+09:00",{version:3}),
    row("unknown",null),
    row("future","2027-01-06T12:00:00+09:00"),
    row("not-mine","2027-01-01T12:00:00+09:00",{can_review:false}),
    row("reviewed","2027-01-01T12:00:00+09:00",{status:"reviewed"}),
    row("changes","2027-01-01T12:00:00+09:00",{status:"changes"}),
    row(null,"2027-01-01T12:00:00+09:00")
  ];
  const queue=reviewQueue(entries,now);
  assert.equal(queue.total,5);
  assert.equal(queue.longWait,2);
  assert.equal(queue.resubmitted,2);
  assert.equal(queue.unknown,2);
  assert.equal(queue.learners,2);
  assert.deepEqual(Array.from(queue.entries,e=>e.item.work_id),["older","long","fresh","future","unknown"]);
  assert.equal(queue.entries[1].waitHours,72);
  assert.equal(queue.entries[2].waitHours,0);
  assert.equal(queue.entries[3].waitHours,null);
  assert.equal(reviewQueue([],now).total,0);
  assert.equal(entries[0].work_id,"fresh");
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/reviewQueue\(relevant\)/);
  assert.match(review,/내 검토대기 전체 보기/);
  assert.match(review,/filter:"submitted", reviewOnly:true/);
  assert.match(review,/72시간은 내부 점검용 안내 기준/);
});

test("manager cohort overview keeps personal shortfalls separate, groups assigned workload and excludes out-of-scope items",()=>{
  const {cohortOverview}=uiFixture();
  const now=Date.parse("2027-01-05T12:00:00+09:00");
  const date=i=>"2026-12-"+String(i+1).padStart(2,"0");
  const reviewed=(id,count)=>Array.from({length:count},(_,i)=>({person_id:id,day:date(i),status:"reviewed",minutes:480,version:1}));
  const board={can_manage:true,today:"2027-01-05",end_date:"2027-01-20",
    roster:[{id:"a",name:"A",account:"active",reviewer_id:"r",reviewer_name:"지도자"},
      {id:"b",name:"B",account:"invited",reviewer_id:"r",reviewer_name:"지도자"},
      {id:"c",name:"C",account:"active"}],
    items:[...reviewed("a",18),...reviewed("b",16),
      {person_id:"b",status:"submitted",version:2,submitted_at:"2027-01-02T12:00:00+09:00"},
      {person_id:"b",status:"missing",version:0,due_at:"2027-01-04T18:00:00+09:00"},
      {person_id:"c",status:"changes",version:1},
      {person_id:"c",status:"submitted",version:1,submitted_at:null},
      {person_id:"c",day:"2027-01-06",status:"missing",version:0},
      {person_id:"other",status:"submitted",version:1}]};
  const data=cohortOverview(board,7800,now);
  assert.equal(data.learners,3);
  assert.equal(data.connected,2);
  assert.equal(data.reviewerMissing,1);
  assert.equal(data.confirmedMinutes,16320);
  assert.equal(data.cappedMinutes,15480);
  assert.equal(data.shortfallMinutes,7920);
  assert.equal(data.numericReached,1);
  assert.equal(data.expected,38);
  assert.equal(data.submitted,37);
  assert.equal(data.reviewed,34);
  assert.equal(data.pending,2);
  assert.equal(data.longWait,1);
  assert.equal(data.overdue,1);
  assert.equal(data.changes,1);
  assert.equal(data.needsReview,2);
  assert.equal(data.rows.find(r=>r.person.id==="a").flags.length,0);
  assert.equal(data.rows.find(r=>r.person.id==="b").flags.includes("종료일 기준 실습시간 확인"),false);
  assert.equal(cohortOverview({...board,end_date:board.today},7800,now).rows.find(r=>r.person.id==="b").flags.includes("종료일 기준 실습시간 확인"),true);
  assert.equal(data.reviewers.find(r=>r.id==="r").learners,2);
  assert.equal(data.reviewers.find(r=>r.id==="r").longWait,1);
  assert.equal(data.reviewers.find(r=>r.id==="").unknownWait,1);
  assert.equal(cohortOverview({...board,can_manage:false},7800,now),null);
  assert.equal(cohortOverview({can_manage:true,roster:[],items:[]},7800,now).targetMinutes,0);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/if \(state\.board\.can_manage\) \{\s*daily\.unshift\(\["overview", "차수 운영현황"\]\)/);
  assert.match(review,/cohortOverview\(\{\.\.\.state\.board, end_date:cohort\.end_date\}/);
  assert.match(review,/초과 실습시간은 다른 실습생의 부족시간을 상쇄하지 않습니다/);
});

test("closeout cross-check distinguishes missing coverage, conflicting diary snapshots and outstanding reports",()=>{
  const {crossCheck}=auditFixture();
  const today="2027-01-20";
  const rows=days130();
  const days=rows.map(r=>({day:r.day,cancelled:false}));
  const diaries=rows.map(r=>({day:r.day,status:"reviewed",minutes:r.minutes}));
  const reports=[{status:"reviewed"}];
  const run=(r,items=[...diaries,...reports],planned=days)=>crossCheck({today,rows:r},{items,days:planned,today,targetHours:130});
  const clear=run(rows);
  assert.equal(clear.available,true);
  assert.equal(clear.needsVerification,false);
  assert.equal(clear.expectedDays,17);
  assert.equal(clear.attendanceDays,17);
  const missing=run(rows.slice(1));
  assert.equal(missing.needsVerification,true);
  assert.equal(missing.issues.some(i=>i.label.includes("출결 조회 범위 누락")),true);
  const conflict=run(rows.map((r,i)=>i===0?{...r,minutes:240}:r));
  assert.equal(conflict.issues.some(i=>i.label.includes("인정시간 불일치")),true);
  const pending=run(rows,[...diaries,{status:"draft"},{status:"submitted"},{status:"changes"}]);
  assert.equal(pending.reportStats.outstanding,3);
  assert.equal(pending.reportStats.missing,1);
  assert.equal(pending.reportStats.pending,1);
  assert.equal(pending.reportStats.changes,1);
  assert.equal(pending.needsVerification,true);
  assert.equal(run(rows,diaries).needsVerification,true);
  assert.equal(run([],[]).needsVerification,true);
  assert.equal(run(rows,[...diaries.slice(1),...reports]).issues.some(i=>i.label.includes("실습일지 배정")),true);
  assert.equal(run(rows,[...diaries,...reports],days.map((d,i)=>i===0?{...d,cancelled:true}:d)).issues.some(i=>i.label.includes("유효 실습일 범위")),true);
  assert.equal(crossCheck({today:"2027-01-19",rows},{today,items:diaries,days}).available,false);
  assert.equal(crossCheck({today,rows:null},{today,items:diaries,days}).available,false);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/rpc\(db,"attendance_report",\{p_cohort:cohort\.id,p_person:person\}\)/);
  assert.match(review,/state\.board!==snapshot/);
  assert.match(review,/출결·일지·보고서 교차점검/);
});

test("foundation overview sums successful cohort registrations and marks failed cohorts as unavailable",()=>{
  const {aggregateCohort,foundationOverview}=uiFixture();
  const today="2027-01-20",now=Date.parse(today+"T12:00:00+09:00");
  const cohort={id:"a",institution_id:"i1",target_hours:130,end_date:today};
  const board={can_manage:true,today,roster:[{id:"p",name:"synthetic",account:"active",reviewer_id:"r"}],
    items:days130().map(x=>({person_id:"p",day:x.day,status:"reviewed",minutes:x.minutes,version:1}))};
  const first=aggregateCohort(board,cohort,today,now);
  const second=aggregateCohort(board,{...cohort,id:"b",institution_id:"i2",target_hours:140},today,now);
  assert.equal(first.learners,1);
  assert.equal(first.cappedMinutes,7800);
  assert.equal(second.shortfallMinutes,600);
  assert.equal(Object.hasOwn(first,"rows"),false);
  assert.equal(Object.hasOwn(first,"reviewers"),false);
  assert.equal(aggregateCohort({...board,can_manage:false},cohort,today,now),null);
  assert.equal(aggregateCohort({...board,today:"2027-01-19"},cohort,today,now),null);
  assert.equal(aggregateCohort({...board,items:null},cohort,today,now),null);
  const all=foundationOverview([{cohort,summary:first},{cohort:{...cohort,id:"b",institution_id:"i2"},summary:second},
    {cohort:{...cohort,id:"c",institution_id:"i2"},summary:null},{cohort,summary:first}]);
  assert.equal(all.totals.cohorts,3);
  assert.equal(all.totals.checked,2);
  assert.equal(all.totals.unavailable,1);
  assert.equal(all.totals.learners,2);
  assert.equal(all.totals.targetMinutes,16200);
  assert.equal(all.totals.cappedMinutes,15600);
  assert.equal(all.totals.shortfallMinutes,600);
  assert.equal(all.partial,true);
  assert.equal(all.institutions.find(x=>x.institutionId==="i2").unavailable,1);
  assert.equal(foundationOverview([]).totals.checked,0);
  const admin=fs.readFileSync(path.join(root,"admin.js"),"utf8");
  assert.match(admin,/if\(isGlobal\(\)&&state\.profile\.status==="active"\)operations\.push\(\["foundation-overview"/);
  assert.match(admin,/\.eq\("year",selectedYear\)\.order\("id"\)\.limit\(51\)/);
  assert.match(admin,/if\(cohorts\.length>50\)/);
  assert.match(admin,/state\.profile===profile&&state\.user\?\.id===userId&&state\.filter===scope/);
  assert.match(admin,/조회 성공 차수만의 부분 집계/);
});

test("failure classification separates access, conflict, rate limit and uncertain writes without exposing raw error text",()=>{
  const {failureInfo}=uiFixture();
  assert.equal(failureInfo({status:401}).kind,"session");
  assert.equal(failureInfo({code:"42501"}).kind,"permission");
  assert.equal(failureInfo({context:{status:429}}).kind,"limited");
  assert.equal(failureInfo({cause:{code:"PT422"}},"write").kind,"conflict");
  assert.equal(failureInfo({status:503},"read").kind,"connection");
  assert.equal(failureInfo({status:503},"write").kind,"uncertain");
  assert.equal(failureInfo(new Error("private diagnostic"),"write").kind,"uncertain");
  assert.match(failureInfo({status:503},"write").text,/마지막 서버 저장 상태/);
  assert.doesNotMatch(failureInfo({message:"private diagnostic"}).text,/private diagnostic/);
  const trainee=fs.readFileSync(path.join(root,"trainee.js"),"utf8");
  assert.match(trainee,/if \(savePaused\) throw new Error\("서버 저장 상태를 먼저 확인해 주세요\."\)/);
  assert.match(trainee,/current\?\.can_revise===true && current\.version===work\.version/);
  assert.match(trainee,/draftRecovery\(recoverable,\{id:work\.id,revision,body:localSnapshot\(\)/);
  assert.match(trainee,/if\(recovery\.kind==="retry" && current\.version===work\.version\)/);
  assert.match(trainee,/제출 응답은 확인했으나 최신 화면을 불러오지 못했습니다/);
  const review=fs.readFileSync(path.join(root,"practicum-review.js"),"utf8");
  assert.match(review,/if \(reviewPaused\) throw new Error/);
  assert.match(review,/reviewRecovery\(current,\{id:item\.id,version:item\.version\}\)/);
  assert.match(review,/if\(decision==="retry"\)/);
  assert.match(review,/검토 저장 응답은 확인했으나 최신 목록을 불러오지 못했습니다/);
});

test("training correction accepts normal clock input, rejects invalid times and preserves decision boundaries",async()=>{
  const source=fs.readFileSync(path.join(root,"practicum-demo.js"),"utf8");
  const {createDemo}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
  const demo=createDemo("2027-01-20",uiFixture().diaryMinutes);
  for(const end of ["","18:60","24:00","09:00","10:00","08:59"])
    assert.throws(()=>demo.requestCorrection(end,"합성 사유"));
  assert.throws(()=>demo.requestCorrection("18:00"," "));
  assert.equal(demo.correctionState().status,"missing");
  demo.requestCorrection("18:00","합성 사유");
  assert.equal(demo.correctionState().status,"pending");
  assert.throws(()=>demo.requestCorrection("18:00","중복"));
  assert.throws(()=>demo.decideCorrection("approved"," "));
  demo.decideCorrection("rejected","증빙 보완");
  demo.requestCorrection("17:30","보완 완료");
  demo.decideCorrection("approved","확인");
  assert.equal(demo.correctionState().requestedEnd,"17:30");
  assert.equal(demo.correctionState().status,"approved");
  assert.throws(()=>demo.decideCorrection("approved","중복"));
  assert.equal(createDemo("2027-01-20",uiFixture().diaryMinutes).correctionState().status,"missing");
});

test("shared draft recovery distinguishes unchanged revision, matching write, read-only and conflicting or invalid records",()=>{
  const {draftRecovery,dateLabel}=uiFixture();
  const expected={id:"synthetic",revision:2,body:{goal:"합성",break_minutes:"60"},attachmentKey:null,attachmentName:null};
  const row={id:"synthetic",revision:2,can_write:true,fields:[],versions:[],draft:{goal:"old",break_minutes:60}};
  assert.equal(draftRecovery(row,expected).kind,"retry");
  assert.equal(draftRecovery({...row,revision:3,draft:{goal:"합성",break_minutes:60}},expected).kind,"saved");
  assert.equal(draftRecovery({...row,revision:3,can_write:false,draft:expected.body},expected).kind,"readonly");
  assert.equal(draftRecovery({...row,revision:3},expected).kind,"conflict");
  assert.equal(draftRecovery({...row,revision:3,draft:{...expected.body,additional:"unexpected"}},expected).differences,1);
  assert.equal(draftRecovery({...row,revision:3,draft:expected.body,attachment_key:"synthetic-file"},expected).kind,"conflict");
  for(const bad of [{...row,id:"other"},{...row,revision:1},{...row,can_write:"true"},{...row,draft:null},{...row,draft:{goal:{}}},null])
    assert.equal(draftRecovery(bad,expected).kind,"invalid");
  assert.equal(dateLabel("not-a-date"),"확인 필요");
  assert.equal(dateLabel(null),"—");
});
test("shared review recovery requires exact submitted version and current review permission",()=>{
  const {reviewRecovery}=uiFixture();
  const expected={id:"synthetic",version:2};
  const row={id:"synthetic",version:2,status:"submitted",can_review:true};
  assert.equal(reviewRecovery(row,expected),"retry");
  for(const changed of [{...row,version:3},{...row,status:"reviewed"},{...row,can_review:false}])
    assert.equal(reviewRecovery(changed,expected),"changed");
  for(const invalid of [{...row,id:"other"},{...row,version:1},{...row,can_review:"true"},null])
    assert.equal(reviewRecovery(invalid,expected),"invalid");
});

test("phase 3 CSV escapes formula candidates and quotes while retaining Korean text",()=>{
  const ui=uiFixture();
  assert.equal(ui.csvText(["이름","제목"],[["홍길동",'=1+1'],['  @SUM(1)','"보고서"'],[null,"일지\n내용"]]),
    '\ufeff"이름","제목"\r\n"홍길동","\'=1+1"\r\n"\'  @SUM(1)","""보고서"""\r\n"","일지\n내용"');
  assert.equal(ui.exportDate("2027-01-12T15:00:00Z"),"2027-01-13 00:00");
});
test("phase 3 task filtering uses actual deadlines and only assigned reviewer tasks",()=>{
  const ui=uiFixture(),today="2027-01-12",now=Date.parse("2027-01-12T09:00:00+09:00");
  const rows=[
    {id:"overdue",status:"missing",due_at:"2027-01-11T18:00:00+09:00"},
    {id:"soon",status:"draft",due_at:"2027-01-14T18:00:00+09:00"},
    {id:"future",day:"2027-01-13",status:"missing",due_at:"2027-01-14T18:00:00+09:00"},
    {id:"changes",status:"changes",due_at:"2027-01-11T18:00:00+09:00"},
    {id:"assigned",status:"submitted",can_review:true,work_id:"w1",submitted_at:"2027-01-08T09:00:00+09:00"},
    {id:"other",status:"submitted",can_review:false,work_id:"w2",submitted_at:"2027-01-08T09:00:00+09:00"}
  ];
  const groups=ui.managerTasks(rows,today,now),ids=g=>Array.from(g,x=>x.id);
  assert.deepEqual(ids(groups.overdue),["overdue"]);assert.deepEqual(ids(groups.soon),["soon"]);
  assert.deepEqual(ids(groups.corrections),["changes"]);assert.deepEqual(ids(groups.review),["assigned"]);assert.deepEqual(ids(groups.long),["assigned"]);
});
test("phase 3 export fails closed and refuses an empty selection before audit",async()=>{
  const ui=uiFixture(),cohort={id:"fixture",institution_id:"center",name:"차수"};let calls=0;
  const db={rpc:async(name,args)=>{calls++;assert.equal(name,"bridge_cohort_export");assert.equal(args.p_cohort,"fixture");return {error:{message:"denied"}};}};
  await assert.rejects(ui.exportCohortCsv(db,cohort,"roster",["이름"],[],{isConnected:false}),/다운로드할/);
  assert.equal(calls,0);
  await assert.rejects(ui.exportCohortCsv(db,cohort,"roster",["이름"],[["가"]],{isConnected:false}),/권한/);
  assert.equal(calls,1);
});

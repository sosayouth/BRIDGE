export function createDemo(today, diaryMinutes) {
  const dayAt = days => new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
  const deadline = day => day + "T18:00:00+09:00";
  const person = {
    id: "demo-person", name: "가상 실습생", institution: "연습용 청소년센터", cohort: "연습용 차수",
    start_date: dayAt(-1), end_date: dayAt(21)
  };
  const diaryFields = [
    { key: "goal", label: "오늘의 목표", required: true },
    { key: "activities", label: "오늘 한 일과 맡은 역할", required: true },
    { key: "learning", label: "배운 점과 느낀 점", required: true },
    { key: "mentor_interview", label: "지도자 면담 및 피드백 기록 (실습생 작성)", required: false }
  ];
  const reportFields = [
    { key: "overview", label: "기관 운영 개요", required: true },
    { key: "analysis", label: "운영 분석과 제안", required: true }
  ];
  const hours = { start_time: "09:00", end_time: "18:00", break_minutes: "60" };
  const previous = {
    ...hours, goal: "기관과 실습 운영을 이해한다.",
    activities: "기관 안내를 듣고 실습 목표를 정리했습니다.", learning: "프로그램 준비 과정과 담당자의 역할을 배웠습니다."
  };
  const works = new Map([
    makeWork("demo-today", today, "실습일지", diaryFields, {
      ...hours, goal: "청소년 활동을 준비하는 과정을 살펴본다.",
      activities: "프로그램 안내 자료를 정리했습니다.", learning: "활동의 목표에 따라 안내 방식이 달라진다는 점을 배웠습니다."
    }),
    makeWork("demo-previous", dayAt(-1), "실습일지", diaryFields, previous, [{
      number: 1, submitted_at: deadline(dayAt(-1)), body: previous, minutes: 480, outcome: "reviewed",
      feedback: "실습 목표를 구체적으로 정리했습니다.", reviewed_at: deadline(dayAt(-1))
    }]),
    makeWork("demo-report", null, "기관 운영분석 보고서", reportFields, {
      overview: "청소년 자치활동과 진로체험 프로그램을 운영합니다.",
      analysis: "프로그램별로 지역기관과 어떤 역할을 나누는지 더 살펴보겠습니다."
    })
  ].map(work => [work.id, work]));

  function makeWork(id, day, title, fields, draft, versions = []) {
    return {
      id, work_id: id, person_id: person.id, person_name: person.name, institution: person.institution, cohort: person.cohort,
      day, title, fields, draft, versions, version: versions.length, revision: 1,
      status: versions.length ? "reviewed" : "draft", due_at: deadline(dayAt(7)),
      minutes: versions[0]?.minutes ?? null
    };
  }

  // Disposable training scenario: an incomplete departure, then a correction and manager decision.
  let correction = { status: "missing", requestedEnd: null, reason: "", note: "" };
  function requestCorrection(end, reason) {
    if (!["missing","rejected"].includes(correction.status)) throw new Error("이미 처리 중이거나 승인된 연습 요청입니다.");
    const minutes=diaryMinutes("09:00",end,"60");
    if (minutes == null || minutes <= 0 || !reason.trim())
      throw new Error("실습 종료 시각과 정정 사유를 확인해 주세요.");
    correction = {status:"pending",requestedEnd:end,reason:reason.trim(),note:""};
  }
  function decideCorrection(outcome,note) {
    if(correction.status!=="pending"||!["approved","rejected"].includes(outcome))throw new Error("승인 대기 중인 정정 요청을 확인해 주세요.");
    if(!note.trim())throw new Error("확인 의견을 입력해 주세요.");
    correction={...correction,status:outcome,note:note.trim()};
  }
  const correctionState=()=>structuredClone(correction);
  function closeoutPractice() {
    const records=progress().items;
    const totals=window.EorapPracticum.confirmedPractice(records,today,7800);
    const outstanding=records.filter(w=>w.status!=="reviewed").length;
    const reasons=[];
    if(correction.status!=="approved")reasons.push("출결 정정 확인 필요");
    if(outstanding)reasons.push("미완료 일지·보고서 "+outstanding+"건");
    if(totals.shortfall)reasons.push(totals.shortfall);
    if(totals.checkDays)reasons.push("일별 인정시간 확인 필요");
    return {totals,outstanding,reasons};
  }

  function writable(work) {
    return work.status === "draft" || work.status === "changes";
  }

  function lookup(id) {
    const work = works.get(id);
    if (!work) throw new Error("연습용 기록을 찾지 못했습니다.");
    return work;
  }

  function item(work) {
    return structuredClone({ ...work, can_write: writable(work), can_revise: ["submitted","reviewed"].includes(work.status) });
  }

  function progress() {
    return { today, can_write: true, target_minutes: 7800, items: Array.from(works.values(), item) };
  }

  function save({ p_work: id, p_revision: revision, p_body: body, p_submit: submit }) {
    const work = lookup(id);
    if ((!writable(work) && !["submitted","reviewed"].includes(work.status)) || work.revision !== revision) throw new Error("목록을 다시 열어 최신 연습 기록을 확인해 주세요.");
    if (submit && work.fields.some(field => field.required && !body[field.key]?.trim())) throw new Error("필수 항목을 작성해 주세요.");
    const savedAt = new Date().toISOString();
    work.draft = structuredClone(body);
    work.revision += 1;
    if (submit) {
      work.version += 1;
      work.status = "submitted";
      work.minutes = work.day ? diaryMinutes(body.start_time, body.end_time, body.break_minutes) : null;
      work.versions.unshift({ number: work.version, submitted_at: savedAt, body: structuredClone(body), minutes: work.minutes });
    }
    return { revision: work.revision, version: work.version, status: work.status, saved_at: savedAt };
  }

  function review(id, outcome, note) {
    const work = lookup(id);
    if (work.status !== "submitted" || !["reviewed", "changes"].includes(outcome)) {
      throw new Error("검토 대기 중인 제출본을 선택해 주세요.");
    }
    const feedback = note.trim();
    if (outcome === "changes" && !feedback) throw new Error("보완할 내용을 작성해 주세요.");
    Object.assign(work.versions[0], { outcome, feedback, reviewed_at: new Date().toISOString() });
    work.status = outcome;
    work.revision += 1;
  }

  // This adapter has no network client or persistent storage.
  const db = { async rpc(name, args) {
    try {
      if (args.p_person != null && args.p_person !== person.id) throw new Error("연습용 실습생을 선택해 주세요.");
      switch (name) {
        case "practicum_student": return { data: progress() };
        case "practicum_item": return { data: item(lookup(args.p_work)) };
        case "practicum_save": return { data: save(args) };
        case "practicum_attendance_status": return { data: {
          configured: true, available: true, day: args.p_day || today, starts: "09:00", ends: "18:00",
          break_minutes: 60, can_record: false, can_request: false,
          entry: { start_time: "09:00", end_time: "18:00", history: [] }
        } };
        default: throw new Error("연습 화면에서 사용할 수 없는 작업입니다.");
      }
    } catch (error) {
      return { error: { message: error.message } };
    }
  } };
  return { person, db, progress, review, requestCorrection, decideCorrection, correctionState, closeoutPractice };
}

export function mountDemo(root, { today, showStudent, leaveStudent }) {
  const { el, layout, button, field, badge, panel, message, versionList, diaryMinutes } = window.EorapPracticum;
  let demo = createDemo(today, diaryMinutes);
  let activeRole = "student";
  let switching = false;
  const roles = [["student", "실습생"], ["teacher", "실습지도자"], ["manager", "기관관리자"]];
  const nav = el("nav", null, "pr-row pr-demo-nav");
  nav.setAttribute("aria-label", "연습할 역할");
  const notice = el("p");
  notice.hidden = true;
  const body = el("div");
  body.tabIndex = -1;
  root.replaceChildren(panel(el("h2", "역할별 가상 체험"),
    el("p", "역할을 바꾸며 출결 정정, 일지·보고서 제출·보완·검토, 마감 확인과 인쇄를 연습하세요. 연습 기록은 실제 서버에 저장되지 않으며 화면을 닫으면 지워집니다.", "pr-note"),
    nav, notice), body);

  async function switchTo(role, reset = false) {
    if (switching || (!reset && role === activeRole)) return;
    switching = true;
    message(notice, "");
    try {
      if (activeRole === "student" && await leaveStudent() === false) return;
      if (reset) demo = createDemo(today, diaryMinutes);
      activeRole = role;
      render();
      body.focus();
    } catch (error) {
      message(notice, error.message, true);
    } finally {
      switching = false;
    }
  }

  function render() {
    nav.replaceChildren(...roles.map(([role, label]) => {
      const tab = button(label, () => switchTo(role), activeRole === role);
      tab.setAttribute("aria-pressed", String(activeRole === role));
      return tab;
    }), button("연습 기록 초기화", () => {
      if (window.confirm("작성한 연습 기록을 초기화하시겠습니까?")) switchTo("student", true);
    }));
    if (activeRole === "student") {
      const student = el("div");
      body.replaceChildren(correctionPanel(),student);
      showStudent(student, demo);
      return;
    }
    const items = demo.progress().items;
    const cards = items.map(work => {
      const review = activeRole === "teacher" ? reviewForm(work) : null;
      const heading = work.day ? work.title + " · " + work.day : work.title;
      return panel(layout("pr-row pr-between", el("h3", heading), badge(work.status)),
        work.version ? versionList(demo.db, work, notice, demo.person) : el("p", "실습생이 작성 중입니다.", "pr-muted"),
        ...(review ? [review] : []));
    });
    const count = status => items.filter(work => work.status === status).length + "건";
    const totals = activeRole === "manager" ? panel(el("h2", "연습용 차수 현황"), layout("pr-grid",
      ...[["검토 대기", "submitted"], ["보완 요청", "changes"], ["검토 완료", "reviewed"]].map(([label, status]) =>
        layout("pr-stat", el("span", label), el("strong", count(status)))))) : null;
    const title = activeRole === "teacher" ? "가상 제출물 검토" : "가상 차수 점검";
    body.replaceChildren(el("h2", title),
      el("p", [demo.person.institution, demo.person.cohort, demo.person.name].join(" · "), "pr-muted"),
      ...(totals ? [totals,correctionPanel(),closeoutPanel()] : []), ...cards);
  }

  function correctionPanel() {
    const data=demo.correctionState();
    const labels={missing:"퇴근 미기록",pending:"정정 승인 대기",approved:"정정 승인",rejected:"정정 반려"};
    const section=panel(el("h3","출결 정정 연습"),el("p","합성 출결 사례 · 실제 출석 기록과 별도입니다.","pr-muted"),
      el("p","출석 09:00 · 종료 "+(data.status==="approved"?data.requestedEnd:"미기록")),
      el("p","상태: "+labels[data.status],"pr-note"));
    if(data.requestedEnd)section.append(el("p","요청 종료 시각: "+data.requestedEnd),el("p","정정 사유: "+data.reason,"pr-safe-text"));
    if(data.note)section.append(el("p","기관 확인 의견: "+data.note,"pr-safe-text"));
    const feedback=el("p");feedback.hidden=true;
    if(activeRole==="student"&&["missing","rejected"].includes(data.status)){
      const end=el("input");end.type="time";end.value="18:00";
      const reason=el("textarea");reason.maxLength=500;
      section.append(field("정정할 종료 시각",end),field("정정 사유",reason),
        button("연습 정정 요청",()=>{
          try{demo.requestCorrection(end.value,reason.value);section.replaceWith(correctionPanel());message(notice,"정정 요청을 등록했습니다. 기관관리자 역할에서 확인하세요.");}
          catch(error){message(feedback,error.message,true);}
        },true));
    }
    if(activeRole==="manager"&&data.status==="pending"){
      const note=el("textarea");note.maxLength=500;
      const decide=(outcome,label)=>button(label,()=>{
        try{demo.decideCorrection(outcome,note.value);render();body.focus();message(notice,"연습 정정 처리를 완료했습니다.");}
        catch(error){message(feedback,error.message,true);}
      },outcome==="approved");
      section.append(field("정정 확인 의견",note),layout("pr-row",decide("approved","연습 정정 승인"),decide("rejected","연습 정정 반려")));
    }
    section.append(feedback);
    return section;
  }
  function closeoutPanel(){
    const {totals,outstanding,reasons}=demo.closeoutPractice();
    const {formatMinutes,showPrint}=window.EorapPracticum;
    return panel(el("h3","행정 마감 연습"),
      el("p","검토 완료 "+totals.days+"일 · "+formatMinutes(totals.minutes)+" / "+formatMinutes(totals.targetMinutes)),
      el("p","미완료 자료 "+outstanding+"건"),
      el("p",reasons.length?reasons.join(" · "):"추가 확인 사항 없음",reasons.length?"pr-alert":"pr-note"),
      el("p","이 연습에는 일부 실습일만 제공됩니다. 130시간 이수 또는 실제 행정처리를 인증하지 않습니다.","pr-muted"),
      button("연습 마감 점검표 인쇄",()=>{
        const sheet=layout("pr-attendance-print",el("h1","가상 현장실습 마감 점검표"),
          el("p","교육용 · 실제 평가서 또는 확인서가 아닙니다."),
          el("p",demo.person.name+" · "+formatMinutes(totals.minutes)),
          ...reasons.map(r=>el("p",r)),el("p","평가서 작성·발송 / 공식 이력 등록 / 확인서 발급: 담당자 확인 필요"));
        showPrint(layout("pr-print-only",sheet));
      }));
  }

  function reviewForm(work) {
    if (work.status !== "submitted") return null;
    const form = el("form", null, "pr-demo-review");
    const feedback = el("textarea");
    feedback.maxLength = 1200;
    const status = el("p");
    status.hidden = true;
    const decide = (outcome, label) => button(label, () => {
      try {
        demo.review(work.id, outcome, feedback.value);
        render();
        body.focus();
        message(notice, outcome === "changes" ? "보완을 요청했습니다. 실습생 역할에서 확인할 수 있습니다." : "검토를 완료했습니다.");
      } catch (error) {
        message(status, error.message, true);
        feedback.focus();
      }
    }, outcome === "reviewed");
    form.addEventListener("submit", event => event.preventDefault());
    form.append(field("지도 의견", feedback), layout("pr-row", decide("changes", "보완 요청"), decide("reviewed", "검토 완료")),
      status);
    return form;
  }

  render();
}

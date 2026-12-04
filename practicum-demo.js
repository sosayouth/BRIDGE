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
    { key: "learning", label: "배운 점과 느낀 점", required: true }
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

  function writable(work) {
    return work.status === "draft" || work.status === "changes";
  }

  function lookup(id) {
    const work = works.get(id);
    if (!work) throw new Error("연습용 기록을 찾지 못했습니다.");
    return work;
  }

  function item(work) {
    return structuredClone({ ...work, can_write: writable(work) });
  }

  function progress() {
    return { today, can_write: true, target_minutes: 7800, items: Array.from(works.values(), item) };
  }

  function save({ p_work: id, p_revision: revision, p_body: body, p_submit: submit }) {
    const work = lookup(id);
    if (!writable(work) || work.revision !== revision) throw new Error("목록을 다시 열어 최신 연습 기록을 확인해 주세요.");
    if (submit && work.fields.some(field => !body[field.key]?.trim())) throw new Error("필수 항목을 작성해 주세요.");
    const savedAt = new Date().toISOString();
    work.draft = structuredClone(body);
    work.revision += 1;
    if (submit) {
      work.version += 1;
      work.status = "submitted";
      work.minutes = work.day ? diaryMinutes(body.start_time, body.end_time, body.break_minutes) : null;
      work.versions.unshift({ number: work.version, submitted_at: savedAt, body: structuredClone(body), minutes: work.minutes });
    }
    return { revision: work.revision, saved_at: savedAt };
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
  return { person, db, progress, review };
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
    el("p", "역할을 바꾸며 일지와 보고서의 작성, 제출, 보완, 검토, 인쇄를 연습하세요. 기록은 이 화면을 닫으면 지워집니다.", "pr-note"),
    nav, notice), body);

  async function switchTo(role, reset = false) {
    if (switching || (!reset && role === activeRole)) return;
    switching = true;
    message(notice, "");
    try {
      if (activeRole === "student") await leaveStudent();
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
      showStudent(body, demo);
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
      ...(totals ? [totals] : []), ...cards);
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

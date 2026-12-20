(() => {
  "use strict";
  const labels = {
    missing: "미작성", draft: "임시저장", submitted: "검토 대기",
    changes: "보완 요청", reviewed: "검토 완료", unlinked: "미연결",
    registered: "초대 대기", invited: "초대 발급", scheduled: "예정", active: "연결 완료", revoked: "접근 중지"
  };
  const clock = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  const dateLabel = value => {
    if(value==null||value==="")return "—";
    const date=new Date(typeof value==="string"||typeof value==="number"?value:NaN);
    return Number.isFinite(date.getTime())?clock.format(date):"확인 필요";
  };
  const el = (tag, label, cls) => {
    const node = document.createElement(tag);
    if (label !== undefined && label !== null) node.textContent = label;
    if (cls) node.className = cls;
    return node;
  };
  function layout(cls, ...children) {
    const node = el("div", null, cls);
    node.append(...children);
    return node;
  }
  function button(label, onClick, primary = false) {
    const node = el("button", label, "pr-btn" + (primary ? " pr-primary" : ""));
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  // Presentation only: no route, authorization or business decisions are made here.
  const menuPaths = {
    summary:"M3 10 12 3l9 7v11H3z M9 21v-7h6v7",
    cohorts:"M4 6h16v14H4z M4 10h16 M8 3v6 M16 3v6 M8 14h3 M13 14h3",
    people:"M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-3a7 7 0 0 1 14 0v3 M17 5a3 3 0 0 1 0 6 M18 14a5 5 0 0 1 4 5v2",
    "foundation-overview":"M3 20h18 M5 17V9h3v8 M11 17V4h3v13 M17 17v-6h3v6",
    monthly:"M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h3 M14 15h2",
    instructors:"M3 4h18v12H3z M8 20h8 M12 16v4 M7 8h10 M7 11h6",
    manual:"M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3z M12 6v15",
    staff:"M8 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-3a6 6 0 0 1 10-4 M17 12v9 M13 16h8",
    audit:"M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h5 M8 18h3",
    security:"M12 3 4 6v6c0 5 3 8 8 10 5-2 8-5 8-10V6z M8 12l3 3 5-6",
    overview:"M3 3h8v8H3z M13 3h8v8h-8z M3 13h8v8H3z M13 13h8v8h-8z",
    attendance:"M4 5h16v16H4z M4 9h16 M8 2v6 M16 2v6 M8 15l3 3 5-5",
    progress:"M4 3h12l4 4v14H4z M16 3v5h4 M7 13l3 3 6-6",
    access:"M3 8h18v12H3z M7 8V6a5 5 0 0 1 10 0v2 M12 12v4",
    prepare:"M7 4h10v4H7z M7 6H4v15h16V6h-3 M8 12h8 M8 16h8",
    calendar:"M4 5h16v16H4z M4 9h16 M8 2v6 M16 2v6 M12 12v4l3 2",
    reports:"M4 3h12l4 4v14H4z M16 3v5h4 M8 12h8 M8 16h6",
    closeout:"M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M7 12l3 3 7-7",
    archive:"M3 4h18v5H3z M5 9v12h14V9 M9 13h6",
    today:"M4 5h16v16H4z M4 9h16 M8 2v6 M16 2v6 M9 13h6v5H9z",
    diaries:"M5 3h15v18H5z M3 7h4 M3 12h4 M3 17h4 M10 8h6 M10 12h6",
    surveys:"M4 3h16v18H4z M8 7h8 M8 12h8 M8 17h5",
    suggestions:"M3 4h18v13H10l-5 4v-4H3z M12 7v7 M8.5 10.5h7",
    feedback:"M3 4h18v13H10l-5 4v-4H3z M7 9h10 M7 13h7",
    individual:"M3 4h18v16H3z M7 9a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0z M5 16c0-4 9-4 9 0 M16 9h2 M16 13h2",
    print:"M7 8V3h10v5 M7 17H4V8h16v9h-3 M7 13h10v8H7z M17 10h1",
    defaults:"M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4",
    clone:"M9 3h12v13h-4 M3 8h14v13H3z M7 12h6 M7 16h6",
    shared:"M3 4h18v5H3z M5 9v12h14V9 M9 13h6",
    trash:"M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7"
  };
  function decorateMenu(control, key) {
    control.dataset.bridgeTask = key;
    const path = menuPaths[key];
    if (control.querySelector?.(":scope > .bridge-menu-icon")) return control;
    if (!path || typeof document.createElementNS !== "function") return control;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true"); svg.setAttribute("focusable","false");
    svg.setAttribute("class","bridge-menu-icon");
    const shape = document.createElementNS("http://www.w3.org/2000/svg", "path");
    shape.setAttribute("d",path); shape.setAttribute("fill","none");
    shape.setAttribute("stroke","currentColor"); shape.setAttribute("stroke-width","1.7");
    shape.setAttribute("stroke-linecap","round"); shape.setAttribute("stroke-linejoin","round");
    svg.append(shape); control.prepend(svg);
    return control;
  }
  function menuGroup(label, controls) {
    const group = layout("bridge-menu-group");
    group.setAttribute("role","group"); group.setAttribute("aria-label",label);
    const title = el("span",label,"bridge-menu-label");
    title.setAttribute("aria-hidden","true");
    group.append(title,layout("bridge-menu-items",...controls));
    return group;
  }
  function field(label, control) {
    const node = el("label", null, "pr-field");
    node.append(el("span", label), control);
    return node;
  }
  function input(type, value = "") {
    const node = el("input");
    node.type = type;
    node.value = value;
    return node;
  }
  function select(options, value) {
    const node = el("select");
    options.forEach(([id, label]) => {
      const option = el("option", label);
      option.value = id;
      node.append(option);
    });
    if (value != null && options.some(([id]) => id === value)) node.value = value;
    return node;
  }
  let qrLoading;
  function loadQrCode() {
    if (window.QRCode) return Promise.resolve(window.QRCode);
    if (qrLoading) return qrLoading;
    qrLoading = new Promise((resolve, reject) => {
      const script = el("script");
      script.src = new URL("./vendor/qrcode.min.js?v=1",document.baseURI).href;
      let timer;
      const fail = () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error("QR 생성 기능을 불러오지 못했습니다. 연결 상태를 확인하고 다시 시도해 주세요."));
      };
      script.onload = () => {
        clearTimeout(timer);
        if (typeof window.QRCode !== "function") { fail(); return; }
        resolve(window.QRCode);
      };
      script.onerror = fail;
      timer = setTimeout(fail,15000);
      document.head.append(script);
    }).catch(error => { qrLoading = undefined; throw error; });
    return qrLoading;
  }
  function badge(status) {
    const node = el("span", labels[status] || status, "pr-badge");
    node.dataset.state = status;
    return node;
  }
  function panel(...children) {
    const node = el("section", null, "pr-panel");
    node.append(...children);
    return node;
  }
  function message(target, value, error = false) {
    target.textContent = value;
    target.hidden = !value;
    target.className = error ? "pr-alert" : "pr-note";
    target.setAttribute("role", error ? "alert" : "status");
  }
  // Pure recovery decisions shared by editors and regression checks.
  // Only compare scalar fields and attachment identifiers, never cache bodies.
  function draftRecovery(current,{id,revision,body,attachmentKey=null,attachmentName=null}){
    const object=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
    if(current?.id!==id||!Number.isSafeInteger(revision)||!Number.isSafeInteger(current.revision)||
      current.revision<revision||typeof current.can_write!=="boolean"||
      !Array.isArray(current.fields)||!Array.isArray(current.versions)||!object(current.draft)||!object(body))
      return {kind:"invalid",differences:null};
    let differences=0;
    for(const key of new Set([...Object.keys(body),...Object.keys(current.draft)])){
      const left=body[key],right=current.draft[key];
      if([left,right].some(v=>v!=null&&typeof v!=="string"&&typeof v!=="number"))
        return {kind:"invalid",differences:null};
      if(String(left??"")!==String(right??""))differences++;
    }
    if((current.attachment_key??null)!==attachmentKey||(current.attachment_name??null)!==attachmentName)differences++;
    if(current.revision===revision&&current.can_write===true)return {kind:"retry",differences};
    if(differences===0)return {kind:current.can_write?"saved":"readonly",differences};
    return {kind:"conflict",differences};
  }
  function reviewRecovery(current,{id,version}){
    if(current?.id!==id||!Number.isSafeInteger(version)||!Number.isSafeInteger(current.version)||
      current.version<version||typeof current.can_review!=="boolean")return "invalid";
    return current.version===version&&current.status==="submitted"&&current.can_review===true?"retry":"changed";
  }
  function failureInfo(error, mode = "read") {
    const source = error?.cause || error || {};
    const code = String(source.code || "");
    const status = Number(source.status || source.context?.status || 0);
    if (code === "PGRST301" || code === "PGRST303" || status === 401)
      return { kind: "session", text: "인증 상태를 확인할 수 없습니다. 다시 로그인한 후 마지막 서버 기록을 확인해 주세요." };
    if (code === "42501" || status === 403)
      return { kind: "permission", text: "현재 계정의 접근 또는 처리 권한을 확인해 주세요. 기관 담당자에게 문의하세요." };
    if (status === 429 || code === "429")
      return { kind: "limited", text: "요청이 많습니다. 연속으로 누르지 말고 잠시 후 서버 처리 상태를 확인해 주세요." };
    if (code === "PT422" || code === "40001" || status === 409)
      return { kind: "conflict", text: "기록이 변경되었거나 현재 상태에서 처리할 수 없습니다. 최신 서버 기록을 먼저 확인해 주세요." };
    if (mode === "write" && (!code || status >= 500 || /^PGRST00[0-3]$/.test(code)))
      return { kind: "uncertain", text: "서버 처리 결과를 확인하지 못했습니다. 같은 내용을 다시 보내기 전에 마지막 서버 저장 상태를 확인해 주세요." };
    if (status >= 500 || /^PGRST00[0-3]$/.test(code))
      return { kind: "connection", text: "서버 연결 상태를 확인하지 못했습니다. 연결을 확인한 뒤 다시 조회해 주세요." };
    return { kind: "other", text: "요청을 완료하지 못했습니다. 입력 사항과 현재 처리 상태를 확인해 주세요." };
  }
  async function rpc(db, name, args) {
    const { data, error } = await db.rpc("practicum_" + name, args);
    if (error) {
      const mode = ["save","review"].includes(name) ? "write" : "read";
      const info = failureInfo(error, mode);
      const publicError = info.kind === "other" && error.message && /^[가-힣]/.test(error.message) ? error.message : info.text;
      throw new Error(publicError, { cause: error });
    }
    return data;
  }
  async function readAttachment(db, key) {
    const { data, error } = await db.storage.from("practicum-submissions").download(key);
    if (error) throw new Error("첨부파일을 열지 못했습니다.");
    return data;
  }

  async function download(db, key, name) {
    const data = await readAttachment(db, key);
    const url = URL.createObjectURL(data);
    const link = el("a");
    link.href = url;
    link.download = name || "실습보고서.pdf";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function formatMinutes(minutes) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (rest === 0) return hours + "시간";
    return (hours ? hours + "시간 " : "") + rest + "분";
  }

  const practiceStandards = Object.freeze({ days: 15, minutes: 130 * 60, minDayMinutes: 4 * 60, maxDayMinutes: 8 * 60 });

  function effectiveTargetMinutes(targetMinutes) {
    return Number.isSafeInteger(targetMinutes) && targetMinutes > 0
      ? Math.max(practiceStandards.minutes, targetMinutes) : practiceStandards.minutes;
  }
  function plannedPractice(days, targetMinutes) {
    const goalMinutes = effectiveTargetMinutes(targetMinutes);
    const unique = new Set((Array.isArray(days) ? days : []).filter(day => day && !day.cancelled && typeof day.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day.day)).map(day => day.day));
    const count = unique.size;
    const capacityMinutes = count * practiceStandards.maxDayMinutes;
    const requiredDays = Math.max(practiceStandards.days, Math.ceil(goalMinutes / practiceStandards.maxDayMinutes));
    return { days: count, targetMinutes: goalMinutes, capacityMinutes, requiredDays,
      missingDays: Math.max(0, requiredDays - count), missingMinutes: Math.max(0, goalMinutes - capacityMinutes) };
  }
  const taskCalendar = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
  });
  function traineeTasks(items, today, canWrite, now = Date.now()) {
    const groups = { overdue: [], corrections: [], today: [], soon: [], later: [], unknown: [] };
    if (!canWrite) return groups;
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || (item.day && item.day > today) ||
          !["missing", "draft", "changes"].includes(item.status)) continue;
      const due = typeof item.due_at === "string" ? Date.parse(item.due_at) : NaN;
      const days = Number.isFinite(due) ? Math.round((Date.parse(taskCalendar.format(new Date(due))) - Date.parse(today)) / 86400000) : NaN;
      const group = item.status === "changes" ? "corrections"
        : !Number.isFinite(days) ? "unknown"
        : due <= now || days < 0 ? "overdue"
        : item.day === today || days === 0 ? "today"
        : days <= 2 ? "soon" : "later";
      groups[group].push({item, due, days});
    }
    for (const entries of Object.values(groups)) entries.sort((a,b) =>
      (Number.isFinite(a.due) ? a.due : Infinity) - (Number.isFinite(b.due) ? b.due : Infinity) ||
      String(a.item.day || a.item.title || "").localeCompare(String(b.item.day || b.item.title || ""), "ko"));
    return groups;
  }

  function reviewQueue(items, now = Date.now()) {
    const pending = (Array.isArray(items) ? items : []).filter(item =>
      item && item.status === "submitted" && item.can_review === true && item.work_id);
    const entries = pending.map(item => {
      const submitted = typeof item.submitted_at === "string" ? Date.parse(item.submitted_at) : NaN;
      const valid = Number.isFinite(submitted) && Number.isFinite(now) && submitted <= now;
      const waitHours = valid ? Math.floor((now - submitted) / 3600000) : null;
      return { item, submitted: valid ? submitted : null, waitHours,
        longWait: waitHours !== null && waitHours >= 72, resubmitted: Number.isInteger(item.version) && item.version > 1 };
    });
    entries.sort((a,b) => (a.submitted ?? Infinity) - (b.submitted ?? Infinity) ||
      String(a.item.work_id).localeCompare(String(b.item.work_id)));
    return { entries, total: entries.length, longWait: entries.filter(e => e.longWait).length,
      resubmitted: entries.filter(e => e.resubmitted).length,
      unknown: entries.filter(e => e.waitHours === null).length,
      learners: new Set(entries.map(e => e.item.person_id).filter(Boolean)).size };
  }

  function confirmedPractice(items, today, targetMinutes = practiceStandards.minutes) {
    const goalMinutes = effectiveTargetMinutes(targetMinutes);
    const dates = new Map();
    for (const item of items) {
      if (item.status !== "reviewed" || !item.day || item.day > today) continue;
      const prior = dates.get(item.day);
      if (prior) prior.count += 1;
      else dates.set(item.day, { count: 1, minutes: Number.isInteger(item.minutes) ? item.minutes : 0 });
    }
    let days = 0;
    let minutes = 0;
    let checkDays = 0;
    let duplicateDays = 0;
    for (const record of dates.values()) {
      // Never count the arbitrary first copy when two reviewed diaries share one practice day.
      if (record.count > 1) {
        duplicateDays += 1;
        checkDays += 1;
        continue;
      }
      const value = record.minutes;
      if (value > 0) {
        days += 1;
        minutes += value;
      }
      if (value < practiceStandards.minDayMinutes || value > practiceStandards.maxDayMinutes) checkDays += 1;
    }
    const missingDays = Math.max(0, practiceStandards.days - days);
    const missingMinutes = Math.max(0, goalMinutes - minutes);
    const missing = [
      ...(missingDays ? [missingDays + "일"] : []),
      ...(missingMinutes ? [formatMinutes(missingMinutes)] : [])
    ];
    const shortfall = [
      ...(missing.length ? [missing.join(" · ") + " 부족"] : []),
      ...(duplicateDays ? ["중복 검토 완료 실습일 " + duplicateDays + "일 확인"] : [])
    ].join(" · ");
    return { days, minutes, checkDays, duplicateDays, shortfall, targetMinutes: goalMinutes };
  }

  // Read-only summary of the cohort board, not a certification or a cross-institution query.
  function cohortOverview(board, targetMinutes, now = Date.now()) {
    if (board?.can_manage !== true) return null;
    const today = board.today;
    const roster = Array.isArray(board.roster) ? board.roster.filter(person => person?.id) : [];
    const people = new Map(roster.map(person => [person.id, { person, items: [] }]));
    const goal = effectiveTargetMinutes(targetMinutes);
    for (const item of Array.isArray(board.items) ? board.items : []) {
      if (item && (!item.day || item.day <= today)) people.get(item.person_id)?.items.push(item);
    }
    const summary = { learners: people.size, connected: 0, reviewerMissing: 0,
      confirmedMinutes: 0, cappedMinutes: 0, targetMinutes: goal * people.size,
      shortfallMinutes: 0, numericReached: 0, needsReview: 0, overdue: 0,
      submitted: 0, expected: 0, reviewed: 0, pending: 0, changes: 0, longWait: 0, rows: [], reviewers: [] };
    const reviewers = new Map();
    for (const {person, items} of people.values()) {
      const totals = confirmedPractice(items, today, goal);
      const submitted = items.filter(item => item.version > 0).length;
      const reviewed = items.filter(item => item.status === "reviewed").length;
      const pendingItems = items.filter(item => item.status === "submitted");
      const changes = items.filter(item => item.status === "changes").length;
      const overdue = items.filter(item => ["missing","draft"].includes(item.status) &&
        typeof item.due_at === "string" && Number.isFinite(Date.parse(item.due_at)) && Date.parse(item.due_at) <= now).length;
      const longWait = pendingItems.filter(item => typeof item.submitted_at === "string" &&
        Number.isFinite(Date.parse(item.submitted_at)) && now - Date.parse(item.submitted_at) >= 72 * 3600000).length;
      const unknownWait = pendingItems.filter(item => typeof item.submitted_at !== "string" ||
        !Number.isFinite(Date.parse(item.submitted_at)) || Date.parse(item.submitted_at) > now).length;
      const remaining = Math.max(0, goal - totals.minutes);
      const reached = !totals.shortfall && totals.checkDays === 0;
      const flags = [
        ...(person.account !== "active" ? ["계정 연결 확인"] : []),
        ...(!person.reviewer_id ? ["지도자 미지정"] : []),
        ...(overdue ? ["기한 경과 " + overdue + "건"] : []),
        ...(changes ? ["보완 요청 " + changes + "건"] : []),
        ...(longWait ? ["장기 검토대기 " + longWait + "건"] : []),
        ...(unknownWait ? ["제출시각 확인 " + unknownWait + "건"] : []),
        ...(totals.checkDays ? ["일별 기록 확인 " + totals.checkDays + "일"] : []),
        ...(!items.length ? ["실습자료 배정 확인"] : []),
        ...(board.today >= board.end_date && !reached ? ["종료일 기준 실습시간 확인"] : [])
      ];
      const row = {person, totals, submitted, reviewed, pending:pendingItems.length, changes, overdue, longWait, unknownWait,
        expected:items.length, remaining, reached, flags};
      summary.rows.push(row);
      summary.connected += person.account === "active" ? 1 : 0;
      summary.reviewerMissing += person.reviewer_id ? 0 : 1;
      summary.confirmedMinutes += totals.minutes;
      summary.cappedMinutes += Math.min(goal,totals.minutes);
      summary.shortfallMinutes += remaining;
      summary.numericReached += reached ? 1 : 0;
      summary.needsReview += flags.length ? 1 : 0;
      summary.expected += items.length;
      summary.submitted += submitted;
      summary.reviewed += reviewed;
      summary.pending += pendingItems.length;
      summary.changes += changes;
      summary.overdue += overdue;
      summary.longWait += longWait;
      const primary = person.reviewer_id || "";
      const assigned = [{id:primary,label:person.reviewer_name}, ...(primary && Array.isArray(person.co_reviewers) ? person.co_reviewers : [])];
      for (const entry of new Map(assigned.map(r=>[r.id,r])).values()) {
        const key = entry.id;
        if (!reviewers.has(key)) reviewers.set(key,{id:key, name:entry.label ||
          (Array.isArray(board.reviewers) ? board.reviewers.find(r=>r.id===key)?.label : null) ||
          (key ? "지정된 지도자" : "미지정"), learners:0, pending:0, longWait:0, unknownWait:0});
        const reviewer = reviewers.get(key);
        reviewer.learners += 1;
        reviewer.pending += pendingItems.length;
        reviewer.longWait += longWait;
        reviewer.unknownWait += unknownWait;
      }
    }
    summary.rows.sort((a,b) => b.flags.length-a.flags.length || b.overdue-a.overdue ||
      b.longWait-a.longWait || String(a.person.name).localeCompare(String(b.person.name),"ko"));
    summary.reviewers = [...reviewers.values()].sort((a,b)=>b.pending-a.pending || b.longWait-a.longWait ||
      String(a.name).localeCompare(String(b.name),"ko"));
    return summary;
  }

  const aggregateFields = ["learners","connected","reviewerMissing","cappedMinutes","targetMinutes",
    "shortfallMinutes","numericReached","needsReview","expected","submitted","reviewed","pending","longWait","overdue","changes"];
  function foundationOverview(entries) {
    const blank=()=>Object.fromEntries(aggregateFields.map(key=>[key,0]));
    const totals={...blank(),cohorts:0,checked:0,unavailable:0};
    const institutions=new Map(),seen=new Set();
    for (const entry of Array.isArray(entries)?entries:[]) {
      const c=entry?.cohort;
      if(!c?.id||!c.institution_id||seen.has(c.id))continue;
      seen.add(c.id);
      if(!institutions.has(c.institution_id))institutions.set(c.institution_id,
        {...blank(),institutionId:c.institution_id,cohorts:0,checked:0,unavailable:0});
      const group=institutions.get(c.institution_id);
      const valid=entry.summary&&aggregateFields.every(key=>Number.isSafeInteger(entry.summary[key])&&entry.summary[key]>=0);
      for(const target of [totals,group]){
        target.cohorts++;
        if(!valid){target.unavailable++;continue;}
        target.checked++;
        for(const key of aggregateFields)target[key]+=entry.summary[key];
      }
    }
    return {totals,institutions:[...institutions.values()],partial:totals.unavailable>0};
  }
  function aggregateCohort(board,cohort,today,now=Date.now()) {
    if(board?.can_manage!==true||board.today!==today||!Array.isArray(board.roster)||
      !Array.isArray(board.items)||!cohort?.id||!Number.isSafeInteger(cohort.target_hours)||cohort.target_hours<1)return null;
    const summary=cohortOverview({...board,end_date:cohort.end_date},cohort.target_hours*60,now);
    return Object.fromEntries(aggregateFields.map(key=>[key,summary[key]]));
  }

  function diaryMinutes(start, end, rest) {
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    const pause = rest || "0";
    if (!clock.test(start) || !clock.test(end) || !/^\d{1,4}$/.test(pause)) return null;
    const toMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    const duration = toMinutes(end) - toMinutes(start);
    return duration > 0 && Number(pause) <= duration ? duration - Number(pause) : null;
  }

  function textFields(fields, body) {
    return fields.map(def => {
      const section = el("section", null, "pr-body-field");
      section.append(el("h3", def.label), el("p", body[def.key] || "—", "pr-safe-text"));
      return section;
    });
  }
  const paperDate = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric"
  });
  const formatPaperDate = value => value ? paperDate.format(new Date(value)) : "—";

  const defaultApprovalTitles = ["담당", "부장", "센터장"];
  function normalizePrintSettings(settings = {}) {
    const titles = Array.isArray(settings.titles) ? settings.titles.map(t => String(t).trim()).filter(Boolean) : defaultApprovalTitles;
    return {
      showApproval: settings.showApproval !== false,
      titles: titles.length ? titles.slice(0, 5).map(t => t.slice(0, 12)) : [...defaultApprovalTitles],
      showReportFeedback: settings.showReportFeedback !== false
    };
  }
  function printOptionsPanel(kinds = ["diary", "report"], defaults = null, editingDefaults = false) {
    const controls = new Map();
    const detail = el("details", null, "pr-detail pr-card");
    detail.append(el("summary", "출력 설정 (관리자)"),
      el("p", editingDefaults ? "저장한 설정은 같은 기관의 향후 출력 기본값으로 적용됩니다. 기존 제출 기록은 변경되지 않습니다." : "기관 기본값을 불러오며 여기서 변경한 값은 이번 출력에만 적용합니다. 기존 제출 기록은 변경되지 않습니다.", "pr-muted"));
    const checkboxField = (label, control) => {
      const wrapper = el("label", null, "pr-row");
      wrapper.append(control, el("span", label));
      return wrapper;
    };
    for (const kind of kinds) {
      const initial=normalizePrintSettings(defaults?.[kind]);
      const approval = input("checkbox"); approval.checked = initial.showApproval;
      const titles = input("text", initial.titles.join(", "));titles.disabled=!approval.checked;
      titles.maxLength = 65;
      approval.addEventListener("change", () => { titles.disabled = !approval.checked; });
      const fields = [checkboxField("결재란 포함", approval), field("결재라인 (쉼표로 구분, 최대 5명)", titles)];
      let feedback = null;
      if (kind === "report") {
        feedback = input("checkbox"); feedback.checked = initial.showReportFeedback;
        fields.push(checkboxField("지도자 피드백 포함", feedback));
      }
      detail.append(el("h4", kind === "diary" ? "실습일지" : "보고서"), layout("pr-grid", ...fields));
      controls.set(kind, {approval, titles, feedback});
    }
    return { element: detail, get(kind) {
      const controlsForKind = controls.get(kind);
      if (!controlsForKind) return normalizePrintSettings();
      return normalizePrintSettings({showApproval:controlsForKind.approval.checked,
        titles:controlsForKind.titles.value.split(","), showReportFeedback:controlsForKind.feedback?.checked});
    }};
  }

  function approvalTable(titles) {
    const table = el("table", null, "pr-approval");
    table.setAttribute("aria-label", "결재란");
    table.setAttribute("data-columns", String(titles.length));
    const header = el("tr");
    const caption = el("th", "결재");
    caption.rowSpan = 2;
    caption.scope = "rowgroup";
    header.append(caption);
    titles.forEach(title => {
      const cell = el("th", title);
      cell.scope = "col";
      header.append(cell);
    });
    const signatures = el("tr", null, "pr-approval-signatures");
    for (let column = 0; column < titles.length; column += 1) signatures.append(el("td"));
    const body = el("tbody");
    body.append(header, signatures);
    table.append(body);
    return table;
  }

  function printRow(fields) {
    const row = el("tr");
    fields.forEach(([label, ...values]) => {
      const title = el("th", label);
      title.scope = "row";
      const content = el("td");
      content.append(...values);
      row.append(title, content);
    });
    return row;
  }

  function printTable(rows, className = "") {
    const table = el("table", null, "pr-print-table " + className);
    const body = el("tbody");
    rows.forEach(entry => body.append(printRow([entry])));
    table.append(body);
    return table;
  }

  function printDiary(item, version, cohort) {
    const { start_date: start, end_date: end } = cohort || {};
    const period = start && end ? formatPaperDate(start) + " ~ " + formatPaperDate(end) : "____________________";
    const offset = start ? Date.parse(item.day) - Date.parse(start) : -1;
    const week = offset >= 0 ? " (" + (Math.floor(offset / 604800000) + 1) + "주차)" : "";
    const institution = [item.institution || cohort?.institution, item.cohort || cohort?.cohort]
      .filter(Boolean).join(" / ") || "—";
    const duration = version.outcome === "reviewed" && version.minutes != null
      ? formatMinutes(version.minutes) : "________ 시간";
    const submitted = formatPaperDate(version.submitted_at) + " · " + version.number + "차 제출";

    const metadata = el("table", null, "pr-print-table pr-print-meta pr-print-diary-meta");
    metadata.setAttribute("aria-label", "실습일지 기본정보");
    const columns = el("colgroup");
    columns.append(el("col"), el("col"), el("col"), el("col"));
    const body = el("tbody");
    body.append(
      printRow([["기관·차수", institution], ["실습생", item.person_name]]),
      printRow([["실습기간", period + week], ["실습일", formatPaperDate(item.day)]]),
      printRow([["제출일", submitted], ["실습시간", duration]])
    );
    metadata.append(columns, body);
    const activityKeys = new Set(["goal", "activities", "observation"]);
    const activity = item.fields.filter(def => activityKeys.has(def.key));
    const interview = item.fields.find(def => def.key === "mentor_interview");
    const reflection = item.fields.filter(def => !activityKeys.has(def.key) && def.key !== "mentor_interview");
    const rows = [
      ["실습내용", ...textFields(activity, version.body)],
      ["소감 및 자기평가", ...textFields(reflection, version.body)]
    ];
    if (interview) rows.push(["지도자 면담 및 피드백 기록 (실습생 작성)", el("p", version.body[interview.key] || "—", "pr-safe-text")]);
    rows.push(["확인", layout("pr-print-signatures",
      el("span", "실습생 " + item.person_name + " __________ (서명/인)"),
      el("span", "실습지도자 __________ (서명/인)"))]);
    return [metadata, printTable(rows, "pr-print-diary")];
  }

  function printReport(item, version, settings) {
    const metadata = printTable([
      ["실습기관 / 차수", [item.institution, item.cohort].filter(Boolean).join(" / ")],
      ["작성자", item.person_name],
      ["제출일", formatPaperDate(version.submitted_at) + " · " + version.number + "차 제출"]
    ], "pr-print-meta");
    const rows = item.fields
      .filter(def => !version.attachment_key || version.body[def.key]?.trim())
      .map(def => [def.label, el("p", version.body[def.key] || "—", "pr-safe-text")]);
    if (version.attachment_name) rows.push(["첨부 파일", el("p", version.attachment_name, "pr-safe-text")]);
    if (settings.showReportFeedback && version.feedback) rows.push(["지도자 피드백", el("p", version.feedback, "pr-safe-text")]);
    return [metadata, printTable(rows, "pr-print-report")];
  }

  function printDocument(item, version, cohort, options = {}) {
    const settings = normalizePrintSettings(options);
    const block = el("article", null, "pr-print-document");
    const formNumber = item.title.match(/\[서식 \d+\]$/)?.[0];
    const headline = formNumber ? item.title.slice(0, -formNumber.length).trim() : item.title;
    const header = el("header", null, "pr-print-header");
    const top = layout("pr-print-top");
    if (formNumber) top.append(el("span", formNumber, "pr-form-number"));
    if (settings.showApproval) top.append(approvalTable(settings.titles));
    if (formNumber || settings.showApproval) header.append(top);
    header.append(el("h1", headline));
    block.append(header, ...(item.day ? printDiary(item, version, cohort) : printReport(item, version, settings)));
    return block;
  }

  let clearPrint;
  function showPrint(block, release = () => {}) {
    clearPrint?.();
    document.body.append(block);
    document.body.classList.add("pr-printing");
    clearPrint = () => {
      window.removeEventListener("afterprint", clearPrint);
      block.remove();
      release();
      document.body.classList.remove("pr-printing");
      clearPrint = undefined;
    };
    window.addEventListener("afterprint", clearPrint, { once: true });
    try { window.print(); }
    catch (error) {
      clearPrint?.();
      throw error;
    }
  }
  function printVersion(item, version, cohort, options) {
    showPrint(layout("pr-print-only", printDocument(item, version, cohort, options)));
  }

  const pdfDist = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/";
  async function printAttachment(blob, objectUrls) {
    const pdf = await import(pdfDist + "legacy/build/pdf.min.mjs");
    pdf.GlobalWorkerOptions.workerSrc = pdfDist + "legacy/build/pdf.worker.min.mjs";
    const loading = pdf.getDocument({
      data: new Uint8Array(await blob.arrayBuffer()),
      cMapUrl: pdfDist + "cmaps/", cMapPacked: true,
      standardFontDataUrl: pdfDist + "standard_fonts/", wasmUrl: pdfDist + "wasm/",
      isEvalSupported: false
    });
    try {
      const documentPdf = await loading.promise;
      const sheets = [];
      for (let n = 1; n <= documentPdf.numPages; n += 1) {
        const page = await documentPdf.getPage(n);
        const pageSize = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 1400 / pageSize.width, 2000 / pageSize.height);
        const viewport = page.getViewport({ scale });
        const canvas = el("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvas, viewport, intent: "print" }).promise;
        const imageBlob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.93));
        canvas.width = canvas.height = 0;
        page.cleanup();
        if (!imageBlob) throw new Error("PDF 페이지를 인쇄용으로 만들지 못했습니다.");
        const image = el("img");
        const url = URL.createObjectURL(imageBlob);
        objectUrls.push(url);
        image.alt = "첨부 PDF " + n + "쪽";
        image.src = url;
        await image.decode();
        sheets.push(layout("pr-print-attachment", image));
      }
      return sheets;
    } finally {
      await loading.destroy();
    }
  }

  async function printBundle(db, entries, cohort, printOptions) {
    if (!entries.length) throw new Error("모아 인쇄할 제출본이 없습니다.");
    const output = layout("pr-print-only");
    const objectUrls = [];
    const omitted = [];
    const release = () => objectUrls.splice(0).forEach(url => URL.revokeObjectURL(url));
    try {
      for (const { item, version } of entries) {
        const paper = printDocument(item, version, cohort, printOptions?.get(item.day ? "diary" : "report"));
        output.append(paper);
        if (!version.attachment_key) continue;
        try {
          const file = await readAttachment(db, version.attachment_key);
          const pages = await printAttachment(file, objectUrls);
          output.append(...pages);
        } catch {
          const name = version.attachment_name || item.title;
          omitted.push(name);
          paper.append(el("p", "첨부 원본을 이 출력에 불러오지 못했습니다. 제출 이력에서 PDF 원본을 내려받아 출력해 주세요."));
        }
      }
      showPrint(output, release);
      return omitted;
    } catch (error) {
      release();
      throw error;
    }
  }

  function versionList(db, item, notice, cohort, allowPrintSettings = false, defaults = null) {
    const section = el("section");
    if (item.versions.length === 0) return section;
    section.append(el("h3", "제출 및 검토 이력"));
    const printOptions = allowPrintSettings ? printOptionsPanel([item.day ? "diary" : "report"], defaults) : null;
    if (printOptions) section.append(printOptions.element);
    item.versions.forEach((version, index) => {
      const detail = el("details", null, "pr-detail pr-card");
      detail.open = index === 0;
      const state = version.outcome ? " · " + labels[version.outcome] : "";
      detail.append(el("summary", "제출 " + version.number + "차 · " + dateLabel(version.submitted_at) + state +
        (version.late ? " · 제출 당시 기한 후" : "")));
      if (version.feedback) {
        detail.append(el("p", labels[version.outcome] + " · " + dateLabel(version.reviewed_at), "pr-muted"),
          el("p", version.feedback, "pr-safe-text pr-note"));
      }
      if (item.day && version.minutes != null) detail.append(el("p",
        (version.outcome === "reviewed" ? "확인 실습시간 " : "입력 실습시간 ") + formatMinutes(version.minutes), "pr-note"));
      detail.append(...textFields(item.fields, version.body));
      if (version.attachment_key) detail.append(button("PDF 내려받기 · " + version.attachment_name, async event => {
        event.currentTarget.disabled = true;
        try { await download(db, version.attachment_key, version.attachment_name); }
        catch (error) { message(notice, error.message, true); }
        finally { detail.querySelector("button").disabled = false; }
      }));
      detail.append(button("인쇄 / PDF 저장", () => printVersion(item, version, cohort, printOptions?.get(item.day ? "diary" : "report"))));
      section.append(detail);
    });
    return section;
  }

  // Spreadsheet-safe CSV: never interpret a user-entered name or title as a formula.
  function csvText(headers, rows) {
    const cell=value=>{
      let text=String(value??"");
      if (/^[\s\u0000-\u001f\ufeff]*[=+\-@]/u.test(text)||/^[\t\r\n]/.test(text)) text="'"+text;
      return '"'+text.replaceAll('"','""')+'"';
    };
    return "\ufeff"+[headers,...rows].map(row=>row.map(cell).join(",")).join("\r\n");
  }
  async function exportCohortCsv(db, cohort, kind, headers, rows, control) {
    if (!rows.length) throw Error("다운로드할 조회 자료가 없습니다.");
    if (!["roster","progress","attendance","closeout"].includes(kind)) throw Error("다운로드 종류를 확인하세요.");
    const text=csvText(["기관","차수",...headers],rows.map(row=>[cohort.institution_id,cohort.name,...row]));
    const result=await db.rpc("bridge_cohort_export",{p_cohort:cohort.id,p_kind:kind});
    if(result.error)throw Error("다운로드 권한 또는 변경 기록을 확인하지 못했습니다.");
    if(!control?.isConnected)return;
    const blob=new Blob([text],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(blob),link=el("a");
    link.href=url;link.download="BRIDGE-"+kind+"-"+taskCalendar.format(new Date())+".csv";
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function operationDefaults(db, cohort, settings=null, expected=null) {
    const result=await db.rpc("bridge_operation_defaults",{p_cohort:cohort.id,p_settings:settings,p_expected:expected});
    if(result.error||!result.data)throw Error(result.error?.message||"기관 기본설정을 불러오지 못했습니다.");
    return result.data;
  }
  const exportDate = value => {
    if(!value)return "";
    const date=new Date(value);if(!Number.isFinite(date.getTime()))return "확인 필요";
    return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
  };
  function managerTasks(items,today,now=Date.now()) {
    const tasks=traineeTasks(items,today,true,now);
    const review=reviewQueue(items,now);
    return {overdue:tasks.overdue.map(x=>x.item),soon:[...tasks.today,...tasks.soon].map(x=>x.item),
      corrections:tasks.corrections.map(x=>x.item),unknown:tasks.unknown.map(x=>x.item),
      review:review.entries.map(x=>x.item),long:review.entries.filter(x=>x.longWait).map(x=>x.item)};
  }
  window.EorapPracticum = { csvText, exportCohortCsv, operationDefaults, managerTasks, exportDate, labels, el, layout, button, decorateMenu, menuGroup, field, input, select, badge, panel, message, rpc, failureInfo, draftRecovery, reviewRecovery, loadQrCode, dateLabel, download, versionList, formatMinutes, diaryMinutes, printOptionsPanel, normalizePrintSettings, printDocument, printBundle, showPrint, practiceStandards, confirmedPractice, plannedPractice, traineeTasks, reviewQueue, cohortOverview, foundationOverview, aggregateCohort };
})();


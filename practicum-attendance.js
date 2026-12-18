(() => {
  "use strict";

  const { el, layout, button, field, input, select, panel, message, rpc, dateLabel, formatMinutes, showPrint, loadQrCode } = window.EorapPracticum;
  const reader = window.EorapAttendanceReader;
  const tagFromUrl = new URLSearchParams(location.search).get("attendance");
  let tag = reader ? reader.parseTag(location.href) : null;
  let promptedTag = null;
  const adjustmentLabels = { pending: "수정 요청", approved: "수정 승인", rejected: "수정 반려" };

  async function run(task, control, notice) {
    if (control) control.disabled = true;
    message(notice, "");
    try { await task(); }
    catch (error) { message(notice, error.message || "입실 기록을 처리하지 못했습니다. 다시 시도해 주세요.", true); }
    finally { if (control) control.disabled = false; }
  }

  function getStatus(db, person, day = null) {
    return rpc(db, "attendance_status", { p_person: person, p_day: day, p_tag: tag });
  }

  async function findMembership(db, memberships) {
    if (!tag || memberships.length < 2) return memberships[0];
    const results = await Promise.allSettled(memberships.map(member => getStatus(db, member.id)));
    const selected = results.findIndex((result, i) =>
      result.value?.can_check && reader?.pending(memberships[i].id, result.value.day));
    const home = results.findIndex(result => result.value?.can_check && result.value?.home_tag);
    const available = results.findIndex(result => result.value?.can_check);
    const matching = results.findIndex(result => result.value?.matched_tag);
    return memberships[selected] ?? memberships[home] ?? memberships[available] ?? memberships[Math.max(0, matching)];
  }

  function correctionForm({ db, person, day, row, staff, canEdit, onSaved }) {
    if (!canEdit && !row.history.length) return [];
    const pending = row.history.find(change => change.status === "pending");
    const details = el("details", null, "pr-detail pr-attendance-correction");
    const title = pending ? (staff ? "수정 요청 확인" : "수정 요청 확인 중")
      : canEdit ? (staff ? "기록 수정" : "입실 기록 수정 요청") : "수정 기록";
    details.append(el("summary", title));

    const history = el("ul", null, "pr-attendance-history");
    for (const change of row.history) {
      const line = el("li");
      line.append(el("strong", adjustmentLabels[change.status] + " · " + dateLabel(change.requested_at)),
        el("p", "변경 전 " + (change.before_start || "—") + " / " + (change.before_end || "—") +
          " → 요청 " + (change.start_time || "유지") + " / " + (change.end_time || "유지"), "pr-muted"),
        el("p", change.reason, "pr-safe-text"));
      if (change.note) line.append(el("p", "처리 의견 " + change.note, "pr-safe-text"));
      history.append(line);
    }
    if (row.history.length) details.append(history);
    if (!canEdit || (!staff && pending)) return [details];

    const notice = el("p");
    notice.hidden = true;
    const start = input("time");
    const end = input("time");
    const reason = el("textarea");
    reason.maxLength = 500;
    async function save(action, control) {
      await run(async () => {
        if (!pending && !start.value && !end.value) throw new Error("수정할 입실 또는 퇴실 시각을 입력해 주세요.");
        if (action !== "approve" && !reason.value.trim()) throw new Error("수정 사유를 입력해 주세요.");
        const updated = await rpc(db, "attendance_adjust", {
          p_person: person, p_day: day, p_revision: row.revision, p_action: action,
          p_start: pending ? null : start.value || null, p_end: pending ? null : end.value || null,
          p_reason: reason.value, p_request: pending?.id || null
        });
        onSaved(updated, { request: "수정 요청을 저장했습니다.", manual: "수정 내용을 저장했습니다.",
          approve: "수정 요청을 승인했습니다.", reject: "수정 요청을 반려했습니다." }[action]);
      }, control, notice);
    }

    if (pending) {
      details.append(field("처리 의견 (반려 시 필수)", reason),
        layout("pr-row", button("수정 승인", event => save("approve", event.currentTarget), true),
          button("수정 반려", event => save("reject", event.currentTarget))), notice);
    } else {
      details.append(el("p", "수정할 시각만 입력해 주세요. 비워 둔 시각은 기존 기록을 사용합니다.", "pr-muted"),
        layout("pr-grid", field("바꿀 입실 시각", start), field("바꿀 퇴실 시각", end)),
        field("수정 사유 (필수)", reason),
        button(staff ? "수정 내용 저장" : "수정 요청 보내기", event => save(staff ? "manual" : "request", event.currentTarget), true),
        notice);
    }
    return [details];
  }

  function studentPanel({ db, person, day, todayView = false, importTimes, openDiary, refreshPage, renderFooter }) {
    const card = panel();
    card.classList.add("pr-attendance-card");
    card.hidden = true;
    const title = todayView ? "오늘 입실·퇴실" : "입실·퇴실 기록";
    const notice = el("p");
    const body = el("div");
    const heading = el(todayView ? "h2" : "h3", title);
    card.append(heading, body, notice);
    const footer = renderFooter ? el("div") : null;
    if (footer) card.append(footer);
    notice.hidden = true;


    function canRecord(status, kind) {
      return status.can_record && (kind === "in" ? !status.entry.start_time
        : status.entry.start_time && !status.entry.end_time);
    }

    function scan(status, kind, resume = null) {
      if (!reader) {
        message(notice, "입실 화면을 새로고침한 뒤 다시 시도해 주세요.", true);
        return;
      }
      const alreadyLinked = reader.isLinked(person);
      reader.open({
        person, day: status.day, kind, resume, arrivalTag: status.can_check ? tag : null,
        arrivalInstitution: status.tag_institution, testMode: status.test_mode === true,
        save: readTag => rpc(db, status.test_mode ? "attendance_test_stamp" : "attendance_stamp", {
          p_person: person, p_tag: readTag, p_day: status.day, p_kind: kind
        }),
        onSaved(recorded) {
          if (tag) {
            tag = null;
            const url = new URL(location.href);
            url.searchParams.delete("attendance");
            history.replaceState(history.state, "", url);
          }
          if (!card.isConnected) {
            refreshPage?.();
            return;
          }
          draw(recorded);
          const time = kind === "in" ? recorded.entry.start_time : recorded.entry.end_time;
          message(notice, (status.test_mode ? "점검 기록 · " : "") + time + (kind === "in" ? " 입실 완료" : " 퇴실 완료") +
            (!alreadyLinked && reader.isLinked(person) ? " · 이 휴대전화 브라우저 연결 완료" : ""));
        },
        onExternal: () => refresh().catch(error => message(notice, error.message, true))
      });
    }

    function draw(status) {
      heading.textContent = status.test_mode ? "점검용 입실·퇴실" : title;
      if (footer) {
        const content = status.test_mode ? null : renderFooter(status);
        footer.replaceChildren(...(content ? [content] : []));
      }
      card.hidden = !todayView && !status.configured;
      if (card.hidden) return;
      if (!status.available) {
        const reason = status.scheduled_day === false ? "오늘은 등록된 실습일이 아닙니다."
          : status.enabled === false ? "이 차수의 입실·퇴실 기능이 활성화되지 않았습니다."
          : "현재 입실·퇴실을 기록할 수 없습니다.";
        const disabled = ["입실하기", "퇴실하기"].map(label => { const b = button(label, () => {}); b.disabled = true; return b; });
        body.replaceChildren(el("strong", reason), el("p", "등록된 실습일에 NFC·QR 인증 후 입실·퇴실할 수 있습니다.", "pr-muted"),
          ...(todayView ? [layout("pr-row", ...disabled)] : []));
        return;
      }

      const row = status.entry;
      const marks = layout("pr-grid",
        layout("pr-stat", el("span", "입실"), el("strong", row.start_time || "미기록"), ...(row.checkin_institution ? [el("small", row.checkin_institution)] : [])),
        layout("pr-stat", el("span", "퇴실"), el("strong", row.end_time || "미기록"), ...(row.checkout_institution ? [el("small", row.checkout_institution)] : [])));
      const actions = layout("pr-row pr-attendance-actions");
      body.replaceChildren(el("p", status.test_mode ? status.day + " · 점검 전용 (실제 실습일과 관계없음)" : status.day + " · 예정 " + status.starts + "–" + status.ends +
        " · 기본 휴게 " + status.break_minutes + "분", "pr-muted"), marks, actions);
      if (status.test_mode) body.append(el("p", "점검 기록은 실제 출결, 실습일지 및 이수시간에 반영되지 않습니다.", "pr-note"),
        button("점검 기록 초기화", event => run(async () => {
          const cleared = await rpc(db, "attendance_test_reset", {p_person: person});
          tag = null; promptedTag = null;
          const url = new URL(location.href); url.searchParams.delete("attendance"); history.replaceState(history.state, "", url);
          draw(cleared); message(notice, "점검 기록을 초기화했습니다. NFC·QR을 다시 읽어 주세요.");
        }, event.currentTarget, notice)));

      if (todayView) {
        for (const [kind, label] of [["in", "입실하기"], ["out", "퇴실하기"]]) {
          const ready = !!tag && status.can_check && canRecord(status, kind);
          const action = button(label, () => scan(status, kind), ready);
          action.disabled = !ready;
          actions.append(action);
        }
        if (!tag || !status.matched_tag) {
          body.append(el("p", "NFC·QR 인증 없이는 입실·퇴실할 수 없습니다. 등록된 실습기관의 NFC 태그 또는 QR을 읽어 주세요.", "pr-muted"));
          const kind = row.start_time ? "out" : "in";
          if (canRecord(status, kind)) actions.append(button("NFC·QR 인증", () => scan(status, kind), true));
        } else if (status.tag_institution) {
          body.append(el("p", "인증 기관: " + status.tag_institution, "pr-muted"));
        } else if (status.can_record && !row.start_time) {
          body.append(el("p", "입실을 기록하면 퇴실하기 버튼을 사용할 수 있습니다.", "pr-muted"));
        } else if (!status.can_record && (!row.start_time || !row.end_time)) {
          body.append(el("p", "차수의 입실 사용 여부를 시설 담당자에게 확인해 주세요.", "pr-muted"));
        }
      }
      if (row.start_time && row.end_time && !status.test_mode) {
        if (openDiary) actions.append(button("오늘 실습일지 열기", event =>
          openDiary(event, { day: status.day, start: row.start_time, end: row.end_time })));
        if (importTimes) actions.append(button("입실·퇴실 기록 불러오기", () => {
          importTimes(row.start_time, row.end_time, status.break_minutes);
          message(notice, "입실·퇴실 시각을 일지에 입력했습니다. 실제 휴게시간을 확인해 주세요.");
        }, true));
      }
      if (!status.test_mode) body.append(...correctionForm({
        db, person, day: status.day, row, staff: false, canEdit: status.can_request,
        onSaved(entry, text) { draw({ ...status, entry }); message(notice, text); }
      }));
    }

    async function refresh() {
      let status = await getStatus(db, person, day);
      if (todayView && !status.can_record && !status.entry?.start_time) {
        const test = await rpc(db,"attendance_test_status",{p_person:person,p_tag:tag}).catch(()=>null);
        if (test?.test_mode === true) status = test;
      }
      draw(status);
      if (!todayView || !tag || !status.can_check || !card.isConnected) return;
      const intent = reader?.pending(person, status.day);
      if (intent && canRecord(status, intent.kind)) {
        promptedTag = tag;
        scan(status, intent.kind, intent);
      } else {
        const kind = status.entry.start_time ? "out" : "in";
        if (promptedTag !== tag && canRecord(status, kind)) {
          promptedTag = tag;
          scan(status, kind);
        }
      }
    }
    refresh().catch(error => {
      if (!tagFromUrl && !card.isConnected) return;
      card.hidden = false;
      message(notice, error.message || "입실 기록을 불러오지 못했습니다.", true);
      body.replaceChildren(button("입실 정보 다시 불러오기", event => run(refresh, event.currentTarget, notice)));
    });
    return card;
  }

  function markStatus(row, day, today, now, starts, ends) {
    if (day > today) return { label: "예정", needsReview: false };
    const corrections = row.history.some(change => change.status === "pending");
    const missingStart = !row.start_time && (day < today || now >= starts);
    const missingEnd = !!row.start_time && !row.end_time && (day < today || now >= ends);
    const exceptions = [];
    if (corrections) exceptions.push("수정 요청");
    if (missingStart) exceptions.push("입실 미기록");
    if (row.start_time && row.start_time > starts) exceptions.push("지각");
    if (row.end_time && row.end_time < ends) exceptions.push("조기 종료");
    if (missingEnd) exceptions.push("퇴실 미기록");
    const routine = row.end_time ? "기록 완료" : row.start_time ? "실습 중" : "입실 예정";
    return {
      label: exceptions.length ? exceptions.join(" · ") : routine,
      needsReview: exceptions.length > 0, missing: missingStart || missingEnd, corrections
    };
  }

  function attendanceLink(tagId) {
    const url = new URL("./trainee.html", location.href);
    url.searchParams.set("attendance", tagId);
    return url.href;
  }

  async function printQR(url, institution) {
    const QRCode = await loadQrCode();
    const code = el("div", null, "pr-attendance-qr");
    code.setAttribute("role", "img");
    code.setAttribute("aria-label", "어랍쇼 입실 기록 QR");
    new QRCode(code, { text: url, width: 256, height: 256, colorDark: "#000000", colorLight: "#ffffff",
      correctLevel: QRCode.CorrectLevel.M });
    const block = layout("pr-attendance-sign", el("h1", "어랍쇼 실습 입실·퇴실"),
      ...(institution ? [el("p", institution)] : []), code,
      el("p", "휴대전화로 QR을 읽고 입실 또는 퇴실을 선택해 주세요."), el("p", url, "pr-attendance-url"));
    showPrint(layout("pr-print-only", block));
  }

  function auditReport(report, cohort) {
    const audit = window.EorapAttendanceAudit;
    if (!audit) throw new Error("출결·일지 대조 기능을 불러오지 못했습니다. 화면을 새로고침해 주세요.");
    return audit.reconcile(report, { targetHours: cohort.target_hours });
  }

  function printReport(report, cohort, table) {
    const audit = auditReport(report, cohort);
    const outputRows = report.rows.map((row, index) => ({ ...row, auditRow: audit.rows[index] }));
    const record = table(["실습일", "입실", "퇴실", "검토 완료 일지시간", "대조"], outputRows,
      row => [
        row.day, row.entry?.start_time || "미기록", row.entry?.end_time || "미기록",
        row.minutes == null ? "검토 전" : formatMinutes(row.minutes),
        row.auditRow.flags.map(flag => flag.label).join(" · ") || "—"
      ]);
    const block = layout("pr-attendance-print", el("h1", "현장실습 출석부"),
      el("p", [report.institution, cohort.name, report.name].join(" · ")),
      record, el("p", "중복 일자 제외 검토 완료 일지시간 " + formatMinutes(audit.confirmedMinutes)),
      el("p", "출결·일지 대조: 확인 필요 " + audit.flaggedDays + "일 · " + audit.issues.length + "건"),
      el("p", "출결 시각과 승인 일지시간의 차이를 점검하기 위한 참고자료이며, 공식 실습이수 확정 문서가 아닙니다."));
    showPrint(layout("pr-print-only", block));
  }

  function managerPanel({ db, cohort, institution, roster, table, selection }) {
    const notice = el("p");
    notice.hidden = true;
    const area = el("div");
    const root = layout("", notice, area);
    const showListFirst = !!selection.task;
    let data;
    let readVersion = 0;

    async function read(day) {
      const version = ++readVersion;
      const result = await rpc(db, "attendance_manage", { p_cohort: cohort.id, p_day: day || null });
      if (version !== readVersion) return;
      data = result;
      draw();
    }

    function scheduleForm(day) {
      const isDefault = !day;
      const start = input("time", isDefault ? data.starts : data.day_starts);
      const end = input("time", isDefault ? data.ends : data.day_ends);
      const rest = input("number", isDefault ? data.break_minutes : data.day_break_minutes);
      start.required = end.required = rest.required = true;
      rest.min = "0";
      rest.max = "1439";
      rest.step = "1";
      const enabled = input("checkbox");
      enabled.checked = data.enabled;
      const form = el("form");
      const save = el("button", isDefault ? "차수 입실·퇴실 설정 저장" : "선택한 날짜의 시간 저장", "pr-btn pr-primary");
      save.type = "submit";
      const checkbox = el("label", null, "pr-row");
      checkbox.append(enabled, el("span", "이 차수에서 입실·퇴실 사용"));

      form.addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
          const changed = await rpc(db, "attendance_save_schedule", {
            p_cohort: cohort.id, p_day: day, p_start: start.value, p_end: end.value,
            p_break: Number(rest.value), p_enabled: isDefault ? enabled.checked : null
          });
          if (!isDefault || !selection.day || selection.day === changed.day) {
            data = changed;
            draw();
          } else {
            await read(selection.day);
          }
          message(notice, isDefault ? "차수의 입실 설정을 저장했습니다." : "선택한 날짜의 시간을 저장했습니다.");
        }, save, notice);
      });
      form.append(layout("pr-grid", field("예정 입실 (한국시간)", start), field("예정 퇴실 (한국시간)", end),
        field("기본 휴게시간 (분)", rest)), ...(isDefault ? [checkbox,button("기관 시간 기본값 불러오기",event=>run(async()=>{
        const result=await window.EorapPracticum.operationDefaults(db,cohort);
        if(!result.settings)throw Error("저장된 기관 공통 기준이 없습니다.");
        if(!start.isConnected)return;start.value=result.settings.starts;end.value=result.settings.ends;rest.value=result.settings.break_minutes;
        message(notice,"기관 기준을 입력했습니다. 확인 후 차수 입실·퇴실 설정을 저장하세요.");
      },event.currentTarget,notice))] : []), save);
      return form;
    }

    function tagPanel() {
      const url = attendanceLink(data.tag);
      const link = input("text", url);
      link.readOnly = true;
      const copy = button("NFC 주소 복사", event => run(async () => {
        try {
          await navigator.clipboard.writeText(url);
          message(notice, "NFC 태그에 기록할 주소를 복사했습니다.");
        } catch {
          link.focus();
          link.select();
          message(notice, "선택된 주소를 복사해 주세요.");
        }
      }, event.currentTarget, notice));
      const print = button("고정 QR 인쇄", event => run(() => printQR(url, institution), event.currentTarget, notice));
      return panel(el("h3", "기관 NFC 태그와 QR"),
        el("p", "복사한 주소를 기관 NFC 태그의 URL 항목에 기록하고 안내데스크에 비치합니다.", "pr-muted"),
        field("기관 고정 주소", link), layout("pr-row", copy, print));
    }

    function attendanceTable() {
      const chosenDay = data.day;
      const date = select(data.days.map(day => [day, day]), chosenDay);
      date.addEventListener("change", () => run(() => read(date.value), date, notice));
      const filter = select([["", "모든 기록"], ["needsReview", "확인 필요한 기록만 보기"],
        ["missing", "입실·퇴실 미기록"], ["corrections", "입실 기록 수정 요청"]], selection.task);
      const list = el("div");
      let exportRows=[];

      function drawList() {
        selection.task = filter.value;
        const rows = data.rows.map(row => ({ ...row,
          status: markStatus(row, data.day, data.today, data.local_time, data.day_starts, data.day_ends)
        })).filter(row => !selection.task || row.status[selection.task]);
        exportRows=rows;
        const captured = (actual, effective) => {
          if (actual === effective) return effective || "—";
          return layout("", el("strong", effective || "—"), el("small", "태그 기록 " + (actual || "—"), "pr-muted"));
        };
        list.replaceChildren(rows.length ? table(["실습생", "입실", "퇴실", "상태", "인정시간", "수정 요청"], rows, row => [
          row.name, layout("", captured(row.raw_start, row.start_time), ...(row.checkin_institution ? [el("small", row.checkin_institution, "pr-muted")] : [])), layout("", captured(row.raw_end, row.end_time), ...(row.checkout_institution ? [el("small", row.checkout_institution, "pr-muted")] : [])),
          row.status.label, row.minutes == null ? "검토 전" : formatMinutes(row.minutes),
          layout("", ...correctionForm({ db, person: row.id, day: chosenDay, row, staff: true,
            canEdit: data.day <= data.today, onSaved(entry, text) {
              const index = data.rows.findIndex(current => current.id === row.id);
              if (index >= 0 && data.day === chosenDay) {
                data.rows[index] = { ...data.rows[index], ...entry };
                drawList();
              }
              message(notice, text);
            }
          }))
        ]) : el("p", "조회 조건에 해당하는 입실 기록이 없습니다.", "pr-muted"));
      }

      filter.addEventListener("change", drawList);
      drawList();
      const override = el("details", null, "pr-detail");
      override.append(el("summary", "선택한 날짜의 예정 시각 변경"), scheduleForm(data.day));
      return panel(el("h3", "날짜별 입실·퇴실 기록"),
        layout("pr-grid", field("실습일", date), field("기록 상태", filter),
          button("현황 새로고침", event => run(() => read(chosenDay), event.currentTarget, notice)),
          button("선택 날짜 출결 CSV 저장",event=>run(()=>window.EorapPracticum.exportCohortCsv(db,cohort,"attendance",["실습일","실습생","입실","퇴실","입실 기관","퇴실 기관","상태","인정시간(분)"],exportRows.map(row=>[chosenDay,row.name,row.start_time,row.end_time,row.checkin_institution,row.checkout_institution,row.status.label,row.minutes]),event.currentTarget),event.currentTarget,notice))),
        el("p", "예정 " + data.day_starts + "–" + data.day_ends + " · 기본 휴게 " + data.day_break_minutes + "분", "pr-muted"),
        override, list);
    }

    function reportPanel() {
      const learner = select(roster.map(person => [person.id, person.name]), selection.learner);
      const findings = el("div");
      learner.addEventListener("change", () => {
        selection.learner = learner.value;
        findings.replaceChildren();
      });
      const inspect = button("출결·일지 불일치 점검", event => run(async () => {
        const expectedPerson = learner.value;
        const report = await rpc(db, "attendance_report", { p_cohort: cohort.id, p_person: expectedPerson });
        if (learner.value !== expectedPerson) return;
        if (!report.rows.length) throw new Error("점검할 실습일이 아직 없습니다.");
        const result = auditReport(report, cohort);
        const messageText = result.issues.length
          ? "확인 필요 " + result.flaggedDays + "일 · " + result.issues.length + "건"
          : "현재 출결·일지 대조에서 확인할 불일치가 없습니다.";
        const warnings = result.rows.filter(row => row.flags.length);
        const summary = panel(el("h4", "출결·일지 대조 결과"),
          el("p", "검토 완료 일지 " + result.confirmedDays + "일 · " + formatMinutes(result.confirmedMinutes)
            + " (같은 날짜 중복기록 제외)"),
          el("p", messageText, result.issues.length ? "pr-alert" : "pr-note"),
          el("p", "출결 누락·불일치·정정 대기 여부를 점검하는 안내입니다. 공식 이수 확정이 아닙니다.", "pr-muted"));
        if (warnings.length) summary.append(table(["실습일", "검토 완료 일지시간", "확인 사유"],
          warnings, row => [
            row.day || "날짜 오류", row.minutes == null ? "미검토" : formatMinutes(row.minutes),
            row.flags.map(flag => flag.label).join(" · ")
          ]));
        findings.replaceChildren(summary);
      }, event.currentTarget, notice));
      const print = button("출석부 인쇄 / PDF 저장", event => run(async () => {
        const report = await rpc(db, "attendance_report", { p_cohort: cohort.id, p_person: learner.value });
        if (!report.rows.length) throw new Error("출력할 실습일이 아직 없습니다.");
        printReport(report, cohort, table);
      }, event.currentTarget, notice));
      return panel(el("h3", "개인별 출석부"), field("실습생", learner),
        layout("pr-row", inspect, print), findings);
    }

    function draw() {
      selection.day = data.day;
      const setup = el("details", null, "pr-detail");
      setup.open = !data.enabled;
      setup.append(el("summary", "차수 기본 시간과 사용 설정"),
        el("p", data.active_from ? data.active_from + "부터 적용 · " + (data.enabled ? "사용 중" : "사용 중지")
          : "입실을 사용하도록 저장한 날부터 등록된 실습일에 적용합니다.", "pr-muted"), scheduleForm(null));
      const settings = [panel(el("h3", "NFC·QR 입실·퇴실 설정"), setup), ...(data.tag ? [tagPanel()] : [])];
      const overview = data.available ? attendanceTable() : panel(el("p",
        data.active_from ? "입실 설정이 적용되는 실습일이 없습니다. ‘실습일·일지 마감’에서 날짜를 확인해 주세요."
          : "차수에서 입실 사용을 저장하면 실습일별 기록을 확인할 수 있습니다.", "pr-muted"));
      area.replaceChildren(...(showListFirst ? [overview, ...settings] : [...settings, overview]),
        ...(data.active_from && roster.length ? [reportPanel()] : []));
    }

    area.append(el("p", "입실·퇴실 기록을 불러오고 있습니다.", "pr-muted"));
    read(selection.day).catch(error => {
      message(notice, error.message, true);
      area.replaceChildren(button("다시 불러오기", event => run(() => read(selection.day), event.currentTarget, notice)));
    });
    return root;
  }

  window.EorapPracticumAttendance = Object.freeze({ findMembership, studentPanel, managerPanel });
})();

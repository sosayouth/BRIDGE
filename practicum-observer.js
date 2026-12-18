(() => {
  "use strict";
  const { el, layout, button, field, input, panel, message, rpc } = window.EorapPracticum;
  const pages = {
    dashboard: { title: "실습 운영 현황", url: "./admin.html" },
    trainee: { title: "가상 업무 체험", url: "./trainee.html" }
  };
  const invalid = "운영 점검 ID 또는 비밀번호를 확인해 주세요.";
  const offline = "운영 점검 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.";
  const scopeDenied = "운영 점검 권한을 확인해 주세요.";
  const enabled = () => new URLSearchParams(location.search).get("mode") === "observer";

  function link(label, url) {
    const node = el("a", label, "pr-btn");
    node.href = url;
    return node;
  }


  // Guest reporting uses a fixed example, never calls production observer statistics.
  function guestOverview(filters) {
    const now = new Date();
    const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
    const institution_options = [{id:"demo-a",name:"가상 청소년기관 A"},{id:"demo-b",name:"가상 청소년기관 B"}];
    const cohort_options = institution_options.map(i=>({id:i.id+"-cohort",institution_id:i.id,name:"2027년 1차 (예시)"}));
    const inRange=(!filters.p_from||filters.p_from<=today)&&(!filters.p_to||filters.p_to>=today);
    const institutions=institution_options.filter(i=>(!filters.p_institution||filters.p_institution===i.id)&&(!filters.p_cohort||filters.p_cohort===i.id+"-cohort")).map(i=>{
      const n=i.id==="demo-a"?8:5;
      return {name:i.name,arrivals:inRange?n:0,departures:inRange?n-1:0,corrections_pending:inRange?1:0,diaries_submitted:inRange?n:0,diaries_pending:inRange?2:0,diaries_changes:inRange?1:0,diaries_reviewed:inRange?n-3:0,reports_submitted:inRange?3:0,reports_pending:inRange?1:0,reports_changes:0,reports_reviewed:inRange?2:0};
    });
    return {today,as_of:now.toISOString(),institution_options,cohort_options,institutions};
  }

  async function start(root, config, mode, preview, guestView) {
    const db = window.supabase.createClient(config.url, config.publishableKey, {
      auth: { storageKey: "eorapshow-observer-session", detectSessionInUrl: false }
    });
    const notice = el("p");
    notice.hidden = true;
    const view = el("div");
    root.replaceChildren(notice, view);
    root.removeAttribute("aria-busy");
    let accessIdentity = null;
    let accessUserId = null;
    let accessLocked = false;
    let accessChecking = false;
    let accessEpoch = 0;

    async function run(task, control) {
      if (control) control.disabled = true;
      message(notice, "");
      try { await task(); }
      catch (error) { message(notice, error?.message && /^[가-힣]/.test(error.message) ? error.message : offline, true); }
      finally { if (control) control.disabled = false; }
    }

    function showLogin() {
      guestView?.clear?.();
      const loginId = input("text");
      loginId.name = "username";
      loginId.autocomplete = "username";
      loginId.autocapitalize = "none";
      loginId.spellcheck = false;
      loginId.required = true;
      loginId.maxLength = 32;
      const password = input("password");
      password.name = "password";
      password.autocomplete = "current-password";
      password.required = true;
      password.maxLength = 72;
      const guestEntry = new URLSearchParams(location.search).get("guest") === "1";
      const submit = el("button", guestEntry?"게스트 로그인":"운영 점검 로그인", "pr-btn pr-primary");
      submit.type = "submit";
      const form = el("form");
      const regular = mode === "dashboard" ? "담당자 로그인" : "실습생 로그인";
      form.append(field(guestEntry?"게스트 ID":"운영 점검 ID", loginId), field("비밀번호", password),
        layout("pr-row", submit, link(regular, pages[mode].url)));
      form.addEventListener("submit", event => {
        event.preventDefault();
        run(async () => {
          const login = loginId.value.trim().toLowerCase();
          if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(login)) throw new Error(invalid);
          const response = await db.functions.invoke("practicum-observer-login", { body: { login, password: password.value } })
            .finally(() => { password.value = ""; });
          if (response.error) {
            const status = response.error.context?.status;
            if (status === 429) throw new Error("로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.");
            throw new Error([400, 401, 403].includes(status) ? invalid : offline);
          }
          const { access_token, refresh_token } = response.data || {};
          if (!access_token || !refresh_token) throw new Error(offline);
          const session = await db.auth.setSession({ access_token, refresh_token });
          if (session.error) throw new Error(offline);
          await connected();
        }, submit);
      });
      const card = panel(el("h1", guestEntry?"게스트 로그인":"운영 점검 로그인"), el("p", (guestEntry ? (mode==="dashboard"?"기관관리자 공간":"실습생 공간") : pages[mode].title) + " · 조회 전용", "pr-muted"), ...(guestEntry?[el("p","성과보고용 게스트는 실제 기록과 분리된 가상 자료만 열람할 수 있습니다. (2026.12.31.까지)","pr-note")]:[]), form);
      card.classList.add("pr-start");
      view.replaceChildren(card);
    }

    async function connected() {
      const epoch = accessEpoch;
      const verified = await db.auth.getUser();
      if (verified.error || !verified.data?.user?.id) throw new Error(offline);
      const identity = await rpc(db, "observer_access", {});
      if (epoch !== accessEpoch) return; // A concurrent sign-out must never repaint private data.
      if (!identity) {
        denyAccess();
        void db.auth.signOut({ scope: "local" });
        throw new Error(scopeDenied);
      }
      accessUserId = verified.data.user.id;
      accessIdentity = { login_id: identity.login_id, scope_name: identity.scope_name };
      accessLocked = false;
      if(identity.login_id==="guest" && guestView){
        const active = () => epoch === accessEpoch && accessIdentity?.login_id === "guest" && !accessLocked;
        const logout = () => run(async()=>{const result=await db.auth.signOut({scope:"local"});if(result.error)throw new Error(offline);showLogin();});
        const content=el("div");
        view.replaceChildren(content);
        await guestView.mount(content,{active,logout});
        return;
      }
      const heading = el("h1", pages[mode].title);
      heading.tabIndex = -1;
      const other = mode === "dashboard" ? "trainee" : "dashboard";
      const logout = button("로그아웃", event => run(async () => {
        const result = await db.auth.signOut({ scope: "local" });
        if (result.error) throw new Error(offline);
        showLogin();
      }, event.currentTarget));
      const header = panel(layout("pr-row pr-between",
        layout("", heading, el("p", identity.login_id + " · 조회 전용 · " + identity.scope_name, "pr-muted")),
        layout("pr-row", link(pages[other].title, pages[other].url + "?mode=observer"), logout)));
      const content = el("div");
      view.replaceChildren(header, content);
      heading.focus();
      if (identity.login_id === "guest") content.append(panel(el("p","성과보고용 게스트 · 예시 자료만 사용합니다. 실제 운영 기록은 열람하거나 변경할 수 없습니다.","pr-note")));
      if (mode === "trainee") await preview(content);
      else await mountOverview(content, db, run, identity.login_id === "guest");
    }

    function denyAccess() {
      accessEpoch += 1;
      accessIdentity = null;
      accessUserId = null;
      accessLocked = false;
      view.replaceChildren(); // Immediately clear all previously visible observer data.
      showLogin();
      message(notice, scopeDenied, true);
    }

    function lockAccess() {
      accessLocked = true;
      guestView?.clear?.();
      const retry = button("권한 다시 확인", () => run(checkObserverAccess, retry));
      view.replaceChildren(panel(
        el("h1", "운영 점검 권한 확인 필요"),
        el("p", "계정 권한을 확인할 수 없어 화면을 잠갔습니다. 연결을 확인한 뒤 다시 시도해 주세요."),
        retry
      ));
      message(notice, offline, true);
    }

    async function checkObserverAccess() {
      if (!accessIdentity || accessChecking || document.hidden) return;
      accessChecking = true;
      const epoch = accessEpoch;
      try {
        const current = await db.auth.getUser();
        if (epoch !== accessEpoch) return;
        if (current.error) throw new Error(offline);
        if (!current.data?.user?.id || current.data.user.id !== accessUserId) {
          denyAccess();
          void db.auth.signOut({ scope: "local" });
          return;
        }
        const identity = await rpc(db, "observer_access", {});
        if (epoch !== accessEpoch) return;
        if (!identity || identity.login_id !== accessIdentity.login_id ||
            identity.scope_name !== accessIdentity.scope_name) {
          denyAccess();
          void db.auth.signOut({ scope: "local" });
          return;
        }
        if (accessLocked) {
          // Rebuild from server data only; never restore a stale DOM snapshot.
          await connected();
          if (epoch === accessEpoch) message(notice, "계정 권한을 다시 확인했습니다.");
        }
      } catch {
        if (epoch === accessEpoch) lockAccess();
      } finally {
        accessChecking = false;
      }
    }

    window.addEventListener("focus", checkObserverAccess);
    document.addEventListener("visibilitychange", checkObserverAccess);
    window.setInterval(checkObserverAccess, 60000);
    db.auth.onAuthStateChange(event => {
      if (event === "TOKEN_REFRESHED") setTimeout(checkObserverAccess, 0);
      if (event === "SIGNED_OUT") {
        accessEpoch += 1;
        accessIdentity = null;
        accessUserId = null;
        accessLocked = false;
        showLogin();
      }
    });
    showLogin();
    await run(async () => {
      const session = await db.auth.getSession();
      if (session.error) throw new Error(offline);
      if (session.data.session) await connected();
    });
  }

  async function mountOverview(root, db, run, guest = false) {
    const form = el("form", null, "pr-overview-filters");
    const institution = el("select");
    const cohort = el("select");
    const from = input("date");
    const to = input("date");
    const submit = el("button", "조회", "pr-btn pr-primary");
    submit.type = "submit";
    const clear = button("초기화", event => {
      if (submit.disabled) return;
      institution.value = "";
      fillCohorts();
      from.value = "";
      to.value = "";
      run(refresh, submit);
    });
    let institutions = [];
    let cohorts = [];
    const result = el("div");
    const status = el("p", "", "pr-muted");
    status.setAttribute("role", "status");

    function setOptions(control, options, value) {
      control.replaceChildren(...options.map(([id, name]) => {
        const option = el("option", name);
        option.value = id;
        return option;
      }));
      control.value = options.some(([id]) => id === value) ? value : "";
    }

    function fillCohorts(value = "") {
      const names = new Map(institutions.map(({ id, name }) => [id, name]));
      const options = cohorts.filter(row => !institution.value || row.institution_id === institution.value)
        .map(row => [row.id, institution.value ? row.name : names.get(row.institution_id) + " · " + row.name]);
      setOptions(cohort, [["", "전체 차수"], ...options], value);
    }

    async function refresh() {
      if (from.value && to.value && from.value > to.value) {
        from.focus();
        throw new Error("조회 시작일은 종료일보다 늦을 수 없습니다.");
      }
      const filters = {
        p_institution: institution.value || null, p_cohort: cohort.value || null,
        p_from: from.value || null, p_to: to.value || null
      };
      const controls = [institution, cohort, from, to, clear];
      controls.forEach(control => { control.disabled = true; });
      status.textContent = "운영 현황을 불러오고 있습니다.";
      result.setAttribute("aria-busy", "true");
      try {
        const snapshot = guest ? guestOverview(filters) : await rpc(db, "observer_overview", filters);
        if (!snapshot) throw new Error(scopeDenied);
        institutions = snapshot.institution_options;
        cohorts = snapshot.cohort_options;
        setOptions(institution, [["", "조회 가능한 전체 기관"], ...institutions.map(row => [row.id, row.name])],
          filters.p_institution);
        fillCohorts(filters.p_cohort);
        drawOverview(result, snapshot, filters);
      } finally {
        status.textContent = "";
        result.removeAttribute("aria-busy");
        controls.forEach(control => { control.disabled = false; });
      }
    }

    setOptions(institution, [["", "조회 가능한 전체 기관"]], "");
    fillCohorts();
    institution.addEventListener("change", () => fillCohorts(cohort.value));
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!submit.disabled) run(refresh, submit);
    });
    form.append(layout("pr-grid",
      field("기관", institution), field("차수", cohort), field("조회 시작일", from), field("조회 종료일", to)),
      layout("pr-row", submit, clear));
    root.append(panel(el("h2", "기관·차수별 운영 현황"), form, status, result));
    await run(refresh, submit);
  }

  const groups = [
    ["출석", [["arrivals", "출석"], ["departures", "퇴근"], ["corrections_pending", "정정 대기"]]],
    ["실습일지", [["diaries_submitted", "제출"], ["diaries_pending", "검토 대기"],
      ["diaries_changes", "보완 요청"], ["diaries_reviewed", "검토 완료"]]],
    ["보고서", [["reports_submitted", "제출"], ["reports_pending", "검토 대기"],
      ["reports_changes", "보완 요청"], ["reports_reviewed", "검토 완료"]]]
  ];

  function drawOverview(container, snapshot, filters) {
    const { p_institution: institution, p_cohort: cohort, p_from: from, p_to: to } = filters;
    const institutionName = snapshot.institution_options.find(row => row.id === institution)?.name || "조회 가능한 전체 기관";
    const cohortName = snapshot.cohort_options.find(row => row.id === cohort)?.name || "전체 차수";
    const dates = from || to ? [from || "최초 기록", to || "종료일 미지정"].join(" ~ ") : "";
    const dateNote = dates
      ? dates + " · 출석은 실습일, 일지·보고서는 최근 제출일 기준"
      : "출석·퇴근 " + snapshot.today + " · 출석 정정 요청과 제출은 전체 기간";
    const updated = new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short"
    }).format(new Date(snapshot.as_of));
    const rows = snapshot.institutions;
    const summary = el("p", [institutionName, cohortName, dateNote].join(" · "), "pr-note");
    const time = el("p", "조회 시각 " + updated, "pr-muted");
    if (!rows.length) {
      container.replaceChildren(summary, el("p", "선택한 조건에 해당하는 기관이 없습니다.", "pr-muted"), time);
      return;
    }
    const keys = groups.flatMap(([, counts]) => counts.map(([key]) => key));
    const totals = Object.fromEntries(keys.map(key => [key, rows.reduce((sum, row) => sum + Number(row[key]), 0)]));
    container.replaceChildren(summary, time,
      ...(rows.length > 1 ? [overviewCard("합계", totals)] : []),
      ...rows.map(row => overviewCard(row.name, row)));
  }

  function overviewCard(name, row) {
    const card = el("section", null, "pr-card pr-overview-card");
    card.append(el("h3", name));
    const sections = groups.map(([heading, counts]) => {
      const data = el("dl", null, "pr-overview-counts");
      for (const [key, label] of counts) {
        data.append(layout("pr-stat", el("dt", label), el("dd", Number(row[key]).toLocaleString("ko-KR"))));
      }
      return layout("pr-overview-section", el("h4", heading), data);
    });
    card.append(layout("pr-overview-groups", ...sections));
    return card;
  }

  window.EorapPracticumObserver = Object.freeze({ enabled, start });
})();

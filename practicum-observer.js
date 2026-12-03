(() => {
  "use strict";
  const { el, layout, button, field, input, panel, message, rpc } = window.EorapPracticum;
  const pages = {
    dashboard: { title: "실습 운영 현황", url: "./admin.html" },
    trainee: { title: "실습생 화면 점검", url: "./trainee.html" }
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

  async function start(root, config, mode, preview) {
    const db = window.supabase.createClient(config.url, config.publishableKey, {
      auth: { storageKey: "eorapshow-observer-session", detectSessionInUrl: false }
    });
    const notice = el("p");
    notice.hidden = true;
    const view = el("div");
    root.replaceChildren(notice, view);
    root.removeAttribute("aria-busy");

    async function run(task, control) {
      if (control) control.disabled = true;
      message(notice, "");
      try { await task(); }
      catch (error) { message(notice, error?.message && /^[가-힣]/.test(error.message) ? error.message : offline, true); }
      finally { if (control) control.disabled = false; }
    }

    function showLogin() {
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
      const submit = el("button", "운영 점검 로그인", "pr-btn pr-primary");
      submit.type = "submit";
      const form = el("form");
      const regular = mode === "dashboard" ? "담당자 로그인" : "실습생 로그인";
      form.append(field("운영 점검 ID", loginId), field("비밀번호", password),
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
      const card = panel(el("h1", "운영 점검 로그인"), el("p", pages[mode].title + " · 조회 전용", "pr-muted"), form);
      card.classList.add("pr-start");
      view.replaceChildren(card);
    }

    async function connected() {
      const identity = await rpc(db, "observer_access", {});
      if (!identity) {
        await db.auth.signOut({ scope: "local" });
        showLogin();
        throw new Error(scopeDenied);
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
      if (mode === "trainee") {
        header.append(el("p", "조회 전용 가상 실습생 화면입니다.", "pr-note"));
        preview(content);
      } else {
        const result = el("div");
        const reload = button("새로고침", event => run(refresh, event.currentTarget));
        content.append(panel(layout("pr-row pr-between", el("h2", "기관별 실습 운영 현황"), reload), result));
        await run(refresh, reload);

        async function refresh() {
          result.replaceChildren(el("p", "운영 현황을 불러오고 있습니다.", "pr-muted"));
          try {
            const snapshot = await rpc(db, "observer_snapshot", {});
            if (!snapshot) throw new Error(scopeDenied);
            drawSnapshot(result, snapshot);
          } catch (error) {
            result.replaceChildren();
            throw error;
          }
        }
      }
    }

    db.auth.onAuthStateChange(event => {
      if (event === "SIGNED_OUT") showLogin();
    });
    showLogin();
    await run(async () => {
      const session = await db.auth.getSession();
      if (session.error) throw new Error(offline);
      if (session.data.session) await connected();
    });
  }

  function drawSnapshot(container, snapshot) {
    const headers = ["기관", "출석", "퇴근", "출석 수정 요청 대기", "일지 제출 / 검토 대기 / 완료", "보고서 제출 / 검토 대기 / 완료"];
    const table = el("table", null, "pr-table");
    const heads = el("thead");
    const header = el("tr");
    headers.forEach(label => {
      const cell = el("th", label);
      cell.scope = "col";
      header.append(cell);
    });
    heads.append(header);
    const body = el("tbody");
    const rows = snapshot.institutions;
    const numbers = ["arrivals", "departures", "corrections_pending", "diaries_submitted", "diaries_pending",
      "diaries_reviewed", "reports_submitted", "reports_pending", "reports_reviewed"];
    const totals = Object.fromEntries(numbers.map(key => [key, rows.reduce((sum, row) => sum + Number(row[key]), 0)]));
    function entry(row, name) {
      const line = el("tr");
      const label = el("th", name);
      label.scope = "row";
      line.append(label);
      for (const value of [
        row.arrivals, row.departures, row.corrections_pending,
        [row.diaries_submitted, row.diaries_pending, row.diaries_reviewed].join(" / "),
        [row.reports_submitted, row.reports_pending, row.reports_reviewed].join(" / ")
      ]) line.append(el("td", value));
      return line;
    }
    rows.forEach(row => body.append(entry(row, row.name)));
    const footer = el("tfoot");
    footer.append(entry(totals, "합계"));
    table.append(heads, body, footer);
    container.replaceChildren(el("p", snapshot.today + " · 출석·퇴근은 오늘 기록, 출석 수정 요청·일지·보고서는 등록 차수 누계", "pr-muted"),
      layout("pr-scroll", table));
  }

  window.EorapPracticumObserver = Object.freeze({ enabled, start });
})();

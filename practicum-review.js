(() => {
  "use strict";
  const ui = window.EorapPracticum;
  const { el, layout, button, field, input, select, badge, panel, message, rpc, dateLabel, versionList,
    printBundle, showPrint, formatMinutes, practiceStandards, confirmedPractice, plannedPractice, reviewQueue, cohortOverview, reviewRecovery } = window.EorapPracticum;
  const names = {
    missing: "미작성", draft: "임시저장", submitted: "검토 대기",
    changes: "보완 요청", reviewed: "검토 완료", scheduled: "예정"
  };
  const rowStatus = (row, today) => row.day && row.day > today && !row.work_id ? "scheduled" : row.status;
  function formSubmit(label, callback) {
    const submit = el("button", label, "pr-btn pr-primary");
    submit.type = "submit";
    const form = el("form");
    form.addEventListener("submit", event => {
      event.preventDefault();
      callback(submit);
    });
    return { form, submit };
  }
  function table(headers, rows, toCells) {
    const node = el("table", null, "pr-table");
    const head = el("thead");
    const header = el("tr");
    headers.forEach(title => {
      const th = el("th", title);
      th.scope = "col";
      header.append(th);
    });
    head.append(header);
    const body = el("tbody");
    rows.forEach(row => {
      const line = el("tr");
      toCells(row).forEach(value => {
        const td = el("td");
        td.append(value ?? "—");
        line.append(td);
      });
      body.append(line);
    });
    node.append(head, body);
    const scroll = layout("pr-scroll", node);
    scroll.tabIndex = 0;
    scroll.setAttribute("role","region");
    scroll.setAttribute("aria-label",headers.slice(0,3).join(" · ")+" 표 (가로 스크롤 가능)");
    return scroll;
  }

  const cohortFields = "id,institution_id,year,name,start_date,end_date,target_hours";
  const minimumLabel = "공식 최소 기준은 " + practiceStandards.days + "일 · " + formatMinutes(practiceStandards.minutes) + "입니다.";

  function cohortForm({ centers, institution, record, label, onSave }) {
    const center = select(centers, institution);
    center.disabled = !!record;
    const name = input("text", record?.name || "");
    name.required = true;
    name.maxLength = 80;
    const start = input("date", record?.start_date || "");
    const end = input("date", record?.end_date || "");
    start.required = end.required = !record;
    const hours = input("number", String(record?.target_hours ?? practiceStandards.minutes / 60));
    hours.min = "1";
    hours.step = "1";
    hours.required = true;
    const { form, submit } = formSubmit(label, control => onSave({
      institution_id: record?.institution_id || center.value,
      year: record?.year ?? Number(start.value.slice(0, 4)), name: name.value.trim(),
      start_date: start.value || null, end_date: end.value || null, target_hours: hours.valueAsNumber
    }, control));
    const goalNote = el("p");
    const updateGoalNote = () => {
      const belowMinimum = hours.valueAsNumber > 0 && hours.valueAsNumber * 60 < practiceStandards.minutes;
      goalNote.className = belowMinimum ? "pr-alert" : "pr-muted";
      goalNote.textContent = belowMinimum ? "입력한 목표시간이 " + formatMinutes(practiceStandards.minutes)
        + "보다 적습니다. 공식 현장실습 차수의 목표시간을 확인해 주세요." : minimumLabel;
    };
    hours.addEventListener("input", updateGoalNote);
    updateGoalNote();
    form.append(layout("pr-grid", field("기관", center), field("차수명", name),
      field("시작일", start), field("종료일", end), field("목표 실습시간 (시간)", hours)), goalNote, submit);
    return form;
  }

  async function saveCohort(db, values, record) {
    if (!values.institution_id || !values.name || (!record && (!values.start_date || !values.end_date)) ||
      (values.start_date && values.end_date && values.start_date > values.end_date) ||
      !Number.isInteger(values.target_hours) || values.target_hours < 1) {
      throw new Error("기관, 차수명, 실습기간과 목표시간을 확인해 주세요.");
    }
    const records = db.from("cohorts");
    const action = record ? records.update(values).eq("id", record.id) : records.insert(values);
    const { data, error } = await action.select(cohortFields).single();
    if (error?.code === "23505") throw new Error("같은 기관과 연도에 같은 이름의 차수가 있습니다. 실습 목록에서 해당 차수를 선택해 주세요.");
    if (error || !data) throw new Error("차수를 저장하지 못했습니다. 기관과 기간을 확인해 주세요.");
    return data;
  }

  function create({ db, box, centers, institution, onBack }) {
    const notice = el("p");
    notice.hidden = true;
    const form = cohortForm({
      centers, institution, label: "실습 만들기", onSave: async (values, control) => {
        control.disabled = true;
        message(notice, "");
        try {
          const data = await saveCohort(db, values);
          mount({ db, box, cohort: data, onBack, centers, initialTab: "prepare" });
        } catch (error) { message(notice, error.message, true); }
        finally { control.disabled = false; }
      }
    });
    box.replaceChildren(layout("pr-app",
      layout("pr-row pr-between", el("h2", "새 실습 만들기"), button("실습 목록", onBack)), notice,
      panel(el("h3", "차수와 실습기간"), form)));
  }

  function parseRoster(value, today) {
    return value.split(/\r?\n/).flatMap((line, index) => {
      if (!line.trim()) return [];
      const columns = line.includes("\t") ? line.split("\t") :
        line.includes(",") ? line.split(",") : line.trim().match(/^(.+?)\s+(\S+)$/)?.slice(1);
      const [name, contact] = (columns || []).map(cell => cell.trim());
      if (/^(이름|성명)$/.test(name) && /^(이메일|휴대전화|연락처)/.test(contact)) return [];
      if (columns?.length !== 2 || !contact)
        throw new Error((index + 1) + "번째 줄에 이름과 이메일 또는 휴대전화 번호를 입력해 주세요.");
      const { entry, issues } = window.EorapPracticumRoster.validate({
        name, [contact.includes("@") ? "email" : "mobile"]: contact
      }, today);
      if (issues.length) throw new Error((index + 1) + "번째 줄 · " + issues.join(" "));
      return [entry];
    });
  }

  function mount({ db, box, cohort, onBack, centers = [], initialTab = "progress", initialLearner = "", initialTask, attendanceDay, backLabel = "실습 목록" }) {
    const notice = el("p");
    notice.hidden = true;
    const body = el("div");
    const heading = el("h2");
    heading.tabIndex = -1;
    const root = layout("pr-app", layout("pr-row pr-between", heading,
      button(backLabel, onBack)), notice, body);
    box.replaceChildren(root);
    const assignedDiaries = initialTask === "diaries";
    const state = {
      board: null, tab: initialTab, individual: initialLearner, printDefaults: null, printReady: false, learner: "", kind: assignedDiaries ? "diary" : "",
      filter: assignedDiaries ? "submitted" : "", reviewOnly: assignedDiaries, taskFilter:"", page: 0,
      link: null, issuingLink: false, changingAccess: false, accessRefreshRequired: false, calendarDates: "", rosterText: "", invitee: "",
      rosterMode: "direct", rosterProfile: null, profileRequest: null, rosterSearch: "", rosterStatus: "", closeoutFilter: "all", closeoutLearner: ""
    };
    const attendanceSelection = initialTab === "attendance" ? { day: attendanceDay, task: initialTask } : {};
    const attendance = window.EorapPracticumAttendance;
    const say = (text, error) => message(notice, text, error);
    async function run(task, control) {
      if (control) control.disabled = true;
      say("");
      try { return await task(); }
      catch (error) { say(error.message || "작업을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.", true); }
      finally { if (control) control.disabled = false; }
    }
    async function fetchBoard() {
      state.board = await rpc(db, "board", { p_cohort: cohort.id });
      if(state.board.can_manage){
        try {
          const result=await db.rpc("bridge_print_defaults",{p_org:cohort.institution_id,p_settings:null,p_expected:null});
          if(!result.error&&result.data){state.printDefaults=result.data.settings;state.printRevision=result.data.revision;state.printReady=true;}
          else state.printReady=false;
        }catch{state.printReady=false;}
      }
      if(root.isConnected)render();
    }
    function render() {
      const daily = [["progress", "일지·보고서 검토"]];
      if (state.board.can_manage) {
        daily.unshift(["overview", "차수 운영현황"]);
        daily.splice(1,0,["individual","실습생 개인 관리"]);
        if (attendance) daily.splice(1,0,["attendance","입실·퇴실 기록"]);
        daily.push(["access","실습생 등록·계정"]);
      }
      const settings = state.board.can_manage ? [["prepare","실습 준비"],["calendar","실습일·일지 마감"],["reports","보고서 양식과 제출기한"],["print","기관 출력 설정"],["defaults","기관 운영 기본설정"],["clone","차수 설정 복제"]] : [];
      const closing = state.board.can_manage ? [["closeout","실습 마감 확인"],["archive","중단·보관 자료"]] : [];
      const groups = [["일상 운영",daily],["준비·설정",settings],["종료·보관",closing]];
      const tabs = groups.flatMap(([,items])=>items);
      if (!tabs.some(([key]) => key === state.tab)) state.tab = "progress";
      heading.textContent = cohort.name + " · " + tabs.find(([key]) => key === state.tab)[1];
      const nav = el("nav", null, "pr-row pr-nav bridge-grouped-nav");
      nav.setAttribute("aria-label", "실습 운영 메뉴");
      for(const [group,items] of groups){
        if(!items.length)continue;
        const controls=items.map(([key,title])=>{
          const item = button(title, () => {
            state.tab = key;
            state.taskFilter="";
            state.link = null;
            state.rosterProfile = null;
            state.profileRequest = null;
            say("");
            render();
            heading.focus();
          }, state.tab === key);
          item.dataset.bridgeTask = key;
          if (state.tab === key) item.setAttribute("aria-current", "page");
          ui.decorateMenu?.(item,key);
          return item;
        });
        if(ui.menuGroup)nav.append(ui.menuGroup(group,controls));else nav.append(...controls);
      }
      const view = { overview, individual, progress, prepare, access, calendar, reports, closeout, archive, print: printDefaults, defaults: operationsDefaults, clone: cloneCohort,
        attendance: () => attendance.managerPanel({ db, cohort, table, roster: state.board.roster,
          institution: centers.find(([id]) => id === cohort.institution_id)?.[1], selection: attendanceSelection })
      }[state.tab];
      body.replaceChildren(nav, view());
    }

    function individual(){
      const {roster,items,today}=state.board;
      if(!roster.length)return panel(el("p","등록된 실습생이 없습니다.","pr-muted"));
      const person=roster.find(p=>p.id===state.individual)||roster[0];state.individual=person.id;
      const chooser=select(roster.map(p=>[p.id,p.name]),person.id);
      chooser.addEventListener("change",()=>{state.individual=chooser.value;render();heading.focus();});
      const records=items.filter(i=>i.person_id===person.id);
      const totals=confirmedPractice(records,today,cohort.target_hours*60);
      const go=(tab,kind="",filter="")=>{Object.assign(state,{tab,learner:person.id,kind,filter,taskFilter:"",reviewOnly:false,page:0,invitee:person.id,closeoutLearner:person.id});render();heading.focus();};
      const metrics=[["확인 실습시간",formatMinutes(totals.minutes)+" / "+formatMinutes(totals.targetMinutes)],
        ["실습일지 제출",records.filter(i=>i.day&&i.version>0).length+" / "+records.filter(i=>i.day).length+"건"],
        ["보고서 제출",records.filter(i=>!i.day&&i.version>0).length+" / "+records.filter(i=>!i.day).length+"건"],
        ["검토 대기",records.filter(i=>i.status==="submitted").length+"건"],["보완 요청",records.filter(i=>i.status==="changes").length+"건"]];
      const progressMeter=el("progress");progressMeter.max=totals.targetMinutes;progressMeter.value=Math.min(totals.minutes,totals.targetMinutes);progressMeter.setAttribute("aria-label","확인 실습시간 진행률");
      const audit=el("div");audit.setAttribute("role","status");
      const summary=panel(el("h3","실습생 개인 관리"),field("실습생 선택",chooser),el("h4",person.name),
        el("p","지도자: "+([person.reviewer_name,...(person.co_reviewers||[]).map(x=>x.label)].filter(Boolean).join(" · ")||"미지정")+" · 계정 "+(ui.labels[person.account]||person.account),"pr-muted"),
        layout("pr-grid",...metrics.map(([label,value])=>layout("pr-stat",el("span",label),el("strong",value)))),progressMeter,
        el("p","확인된 시간은 검토 완료 일지 기준이며 공식 수료 판정이 아닙니다.","pr-muted"),
        layout("pr-row",button("일지 보기",()=>go("progress","diary")),button("보고서 보기",()=>go("progress","report")),
          button("검토 대기",()=>go("progress","","submitted")),button("계정·지도자",()=>go("access")),button("마감 확인",()=>go("closeout")),
          button("출결 교차점검",event=>run(async()=>{
            const report=await rpc(db,"attendance_report",{p_cohort:cohort.id,p_person:person.id});
            if(!audit.isConnected)return;
            const check=window.EorapAttendanceAudit?.crossCheck(report,{items:records,days:state.board.days,today,targetHours:cohort.target_hours});
            if(!check?.available){audit.replaceChildren(el("p",check?.reason||"출결 자료를 확인할 수 없습니다.","pr-alert"));return;}
            audit.replaceChildren(el("p","출결 조회 "+check.attendanceDays+"일 · 확인 필요 "+check.flaggedDays+"일", "pr-note"),
              ...(check.issues.length?[table(["실습일","확인사항"],check.issues,x=>[x.day||"—",x.label])]:[]));
          },event.currentTarget))),audit);
      summary.append(table(["일지·보고서","기한","상태","제출본"],records,record=>[
        record.day?record.day+" 일지":record.title,dateLabel(record.due_at),badge(rowStatus(record,today)),
        record.can_review&&record.work_id?button("열람",event=>run(()=>open(record.work_id,records.filter(i=>i.can_review&&i.work_id).map(i=>i.work_id)),event.currentTarget)):"—"]));
      return summary;
    }
    function operationsDefaults(){
      const section=panel(el("h3","기관 운영 기본설정"),el("p","기관 공통 기준을 저장합니다. 기존 차수·입실 설정·제출기한은 자동 변경되지 않습니다. 각 차수 설정 화면에서 불러와 확인 후 저장하세요.","pr-muted"));
      const form=el("form"),notice=el("p","설정을 조회하고 있습니다.","pr-muted");notice.setAttribute("role","status");
      section.append(notice,form);
      const load=async()=>{
        const data=await ui.operationDefaults(db,cohort);
        if(!section.isConnected)return;
        const settings=data.settings||{starts:"09:00",ends:"18:00",break_minutes:60,delay_days:state.board.diary_deadline.delay_days,cutoff:state.board.diary_deadline.cutoff.slice(0,5)};
        const start=input("time",settings.starts),end=input("time",settings.ends),rest=input("number",settings.break_minutes),delay=input("number",settings.delay_days),time=input("time",settings.cutoff);
        for(const c of [start,end,rest,delay,time])c.required=true;
        rest.min="0";rest.max="1439";rest.step="1";delay.min="0";delay.max="30";delay.step="1";
        const submit=el("button","기관 기본설정 저장","pr-btn pr-primary");submit.type="submit";
        form.replaceChildren(layout("pr-grid",field("기본 입실 (한국시간)",start),field("기본 퇴실 (한국시간)",end),field("기본 휴게시간 (분)",rest),field("일지 제출까지 (일)",delay),field("일지 마감 시각 (한국시간)",time)),submit);
        notice.textContent=data.settings?"기관에 저장된 공통 기준입니다.":"아직 저장된 기준이 없습니다. 아래 예시값을 확인하고 저장하세요.";
        form.onsubmit=event=>{
          event.preventDefault();
          run(async()=>{
            const minutes=ui.diaryMinutes(start.value,end.value,rest.value);
            if(!Number.isInteger(minutes)||minutes<=0||!Number.isInteger(delay.valueAsNumber)||delay.valueAsNumber<0||delay.valueAsNumber>30)throw Error("실습시간과 휴게시간, 일지 마감 일수를 확인하세요.");
            if(!window.confirm("기관 공통 기준만 저장하시겠습니까? 기존 차수에는 자동 적용하지 않습니다."))return;
            await ui.operationDefaults(db,cohort,{starts:start.value,ends:end.value,break_minutes:rest.valueAsNumber,delay_days:delay.valueAsNumber,cutoff:time.value},data.revision);
            if(section.isConnected){await load();say("기관 운영 기본설정을 저장했습니다.");}
          },submit);
        };
      };
      // Start after mounting; an obsolete view must never receive the result.
      queueMicrotask(()=>load().catch(error=>{if(section.isConnected)notice.textContent=error.message;}));
      return section;
    }
    function printDefaults(){
      const section=panel(el("h3","기관 출력 기본설정"),el("p","같은 기관의 관리자에게 적용됩니다. 제출 내용이나 결재 권한에는 영향을 주지 않습니다.","pr-muted"));
      if(!state.printReady){section.append(el("p","출력 설정을 조회하지 못했습니다.","pr-alert"),button("다시 불러오기",event=>run(fetchBoard,event.currentTarget)));return section;}
      const settings=ui.printOptionsPanel(["diary","report"],state.printDefaults,true);
      settings.element.open=true;
      section.append(settings.element,button("기관 기본값 저장",event=>run(async()=>{
        const payload={diary:settings.get("diary"),report:settings.get("report")};
        if(!window.confirm("이 기관의 기본 출력 설정을 저장할까요?"))return;
        const result=await db.rpc("bridge_print_defaults",{p_org:cohort.institution_id,p_settings:payload,p_expected:state.printRevision??null});
        if(result.error)throw result.error;
        await fetchBoard();say("기관 출력 기본값을 저장했습니다.");
      },event.currentTarget),true));
      return section;
    }
    function cloneCohort(){
      const name=input("text",cohort.name+" (복제)");name.required=true;name.maxLength=80;
      const start=input("date","");start.required=true;
      const preview=el("p",null,"pr-note");
      const describe=()=>{const oldStart=Date.parse(cohort.start_date),oldEnd=Date.parse(cohort.end_date),next=Date.parse(start.value);
        preview.textContent=Number.isFinite(oldStart)&&Number.isFinite(oldEnd)&&Number.isFinite(next)?"새 실습기간: "+start.value+" ~ "+new Date(next+oldEnd-oldStart).toISOString().slice(0,10):"원본 기간 및 새 시작일을 확인하세요.";};
      start.addEventListener("change",describe);describe();
      let attempted=false;
      const {form,submit}=formSubmit("설정만 새 차수로 복제",control=>run(async()=>{
        if(attempted)throw new Error("처리 결과가 불확실합니다. 실습 목록에서 새 차수를 먼저 확인하세요.");
        if(!window.confirm("같은 기관에 새 차수를 만들고 일정·일지 마감·차수 전체 보고서 설정만 복제할까요? 실습생, 계정, 출결, 제출, 검토 기록은 복제하지 않습니다."))return;
        attempted=true;
        const result=await db.rpc("bridge_clone_cohort",{p_source:cohort.id,p_name:name.value.trim(),p_start:start.value});
        if(result.error)throw result.error;
        say("설정 복제 완료 · 실습일 "+result.data.days+"일 · 보고서 "+result.data.reports+"개 · 제외된 양식 "+result.data.skipped_reports+"개. 실습 목록에서 새 차수를 확인하세요.");
        form.inert=true;
      },control));
      form.append(field("새 차수 이름",name),field("새 시작일",start),preview,submit);
      return panel(el("h3","차수 설정 복제"),el("p","같은 기관의 활성 보고서 양식 최신 버전, 차수 전체 배정과 안내, 취소하지 않은 실습일 및 마감 기준을 새 시작일 기준으로 이동합니다. 개인별 배정 및 모든 실습생·인증·제출·출결·검토 이력은 복제하지 않습니다. 새 차수의 날짜와 휴무일을 확인하세요.","pr-muted"),form);
    }
    function multiChoices(rows,label){
      const controls=rows.map(r=>{const check=input("checkbox");const wrap=field(label(r),check);return {row:r,check,wrap};});
      const region=layout("pr-grid",...controls.map(x=>x.wrap));
      const selected=()=>controls.filter(x=>x.check.checked).map(x=>x.row);
      return {region,selected};
    }
    function bulkReviewers(roster,reviewers){
      const detail=el("details",null,"pr-detail");detail.append(el("summary","주지도자 일괄 지정"));
      if(!reviewers.length){detail.append(el("p","지정 가능한 활성 지도자가 없습니다."));return detail;}
      const options=multiChoices(roster.filter(p=>p.account!=="unlinked"&&!(p.co_reviewers||[]).length),p=>p.name+" · "+(p.reviewer_name||"미지정"));
      const reviewer=select(reviewers.map(r=>[r.id,r.label]));
      detail.append(el("p","공동 지도자가 지정된 실습생은 기존 개별 설정에서 관리하세요. 최대 50명까지 선택하며 기존 검토 이력은 보존합니다.","pr-muted"),field("지정할 주지도자",reviewer),options.region,
        button("선택 실습생 지도자 저장",event=>run(async()=>{
          const rows=options.selected();if(!rows.length||rows.length>50)throw Error("1~50명을 선택하세요.");
          if(!window.confirm(rows.length+"명의 주지도자를 "+reviewer.options[reviewer.selectedIndex].text+"로 변경할까요?"))return;
          const result=await db.rpc("bridge_bulk_reviewers",{p_cohort:cohort.id,p_reviewer:reviewer.value,p_rows:rows.map(p=>({person_id:p.id,expected:p.reviewer_id||null}))});
          if(result.error)throw result.error;await fetchBoard();say(result.data+"명 지도자 지정을 저장했습니다.");
        },event.currentTarget),true));
      return detail;
    }
    function bulkDue(assignments){
      const detail=el("details",null,"pr-detail");detail.append(el("summary","보고서 제출기한 일괄 변경"));
      const rows=multiChoices(assignments.filter(r=>!r.excluded),r=>r.title+" · "+(r.individual?r.person_name:"차수 전체")+" · "+dateLabel(r.due_at));
      const due=input("datetime-local",(cohort.end_date||state.board.today)+"T18:00");
      detail.append(el("p","선택 보고서의 제출기한만 변경합니다. 제외 상태, 작성 안내, 과거 제출 이력은 유지합니다.","pr-muted"),field("새 제출기한 (한국시간)",due),rows.region,
        button("선택 보고서 기한 저장",event=>run(async()=>{
          const selected=rows.selected();if(!selected.length||selected.length>50||!due.value)throw Error("1~50개 보고서와 제출기한을 선택하세요.");
          if(!window.confirm(selected.length+"건의 제출기한을 "+due.value.replace("T"," ")+"으로 변경할까요?"))return;
          const result=await db.rpc("bridge_bulk_report_due",{p_cohort:cohort.id,p_due:due.value+"+09:00",p_rows:selected.map(r=>({assignment_id:r.assignment_id,expected_due:r.due_at,expected_note:r.instructions,expected_excluded:r.excluded}))});
          if(result.error)throw result.error;await fetchBoard();say(result.data+"건 제출기한을 변경했습니다.");
        },event.currentTarget),true));
      return detail;
    }

    function archive() {
      const results = el("div");
      const detail = el("div");
      detail.tabIndex = -1;
      const reload = button("보관 명단 조회", event => run(async () => {
        const rows = await rpc(db, "archive_list", { p_cohort: cohort.id });
        if (!results.isConnected) return;
        detail.replaceChildren();
        results.replaceChildren(el("p", "중단·보관 실습생 " + rows.length + "명", "pr-muted"));
        if (!rows.length) {
          results.append(el("p", "이 차수에 중단·보관된 실습생이 없습니다.", "pr-muted"));
          return;
        }
        results.append(table(["실습생","최종 제출 일지","최종 제출 보고서","출결 기록","관리"], rows, entry =>
          [entry.name, String(entry.diaries), String(entry.reports), String(entry.attendance),
            button("보관 자료 열람", event => run(async () => {
              const request = Symbol();
              detail.archiveRequest = request;
              detail.replaceChildren(el("p", "보관 자료를 조회하고 있습니다.", "pr-muted"));
              const data = await rpc(db, "archive_records", { p_cohort: cohort.id, p_person: entry.id });
              if (!detail.isConnected || detail.archiveRequest !== request) return;
              detail.replaceChildren(el("h3", entry.name + " · 보관 자료"),
                el("p", "최종 제출본과 검토 의견만 읽기 전용으로 표시합니다. 임시저장 문서, 이전 제출본, 첨부파일 원문은 이 화면에서 제공하지 않습니다.", "pr-muted"));
              if (!data.documents.length) detail.append(el("p", "제출된 일지·보고서가 없습니다.", "pr-muted"));
              for (const doc of data.documents) {
                const section = el("details", null, "pr-note");
                section.append(el("summary", [doc.day, doc.title || "제출 문서", doc.version + "차 제출"].filter(Boolean).join(" · ")),
                  el("p", "제출일시: " + dateLabel(doc.submitted_at)));
                const fields = Array.isArray(doc.fields) ? doc.fields : [];
                for (const f of fields) {
                  const value = doc.body?.[f.key];
                  section.append(el("h4", f.label || f.key), el("p", value == null ? "—" : typeof value === "string" ? value : JSON.stringify(value)));
                }
                if (doc.feedback) section.append(el("h4", "검토 의견"), el("p", doc.feedback));
                if (doc.has_attachment) section.append(el("p", "첨부파일 기록 있음 (원문 열람 미지원)", "pr-muted"));
                detail.append(section);
              }
              detail.append(el("h3", "출결 기록"));
              detail.append(data.attendance.length ? table(["실습일","입실","퇴실","정정 입실","정정 퇴실"], data.attendance,
                row => [row.day,dateLabel(row.checked_in),dateLabel(row.checked_out),row.corrected_in || "—",row.corrected_out || "—"])
                : el("p", "보관된 출결 기록이 없습니다.", "pr-muted"));
              detail.focus();
            }, event.currentTarget))]));
      }, event.currentTarget), true);
      return panel(el("h3", "중단·보관 실습생 자료"),
        el("p", "실습 중단·보관은 삭제가 아닙니다. 진행 중인 명단에서 제외되며 실습생의 공간 접근은 제한됩니다. 기존 제출·출결 자료는 권한이 있는 관리자만 조회할 수 있습니다.", "pr-muted"),
        reload, results, detail);
    }

    function overview() {
      const data = cohortOverview({...state.board, end_date:cohort.end_date}, cohort.target_hours * 60);
      if (!data) return panel(el("p", "운영현황 조회 권한이 없습니다.", "pr-muted"));
      const pct = (n,d) => d > 0 ? (n/d*100).toFixed(1) + "%" : "—";
      const go = (tab, learner = "", filter = "") => {
        Object.assign(state,{tab, learner, kind:"", filter, taskFilter:"", reviewOnly:false, page:0});
        render();
        heading.focus();
      };
      const stats = [
        ["계정 연결", data.connected + " / " + data.learners + "명"],
        ["지도자 미지정", data.reviewerMissing + "명"],
        ["개인별 목표시간 달성률", pct(data.cappedMinutes,data.targetMinutes)],
        ["개인별 부족시간 합계", formatMinutes(data.shortfallMinutes)],
        ["제출 이력 비율", pct(data.submitted,data.expected)],
        ["검토 완료 비율", pct(data.reviewed,data.expected)],
        ["검토대기 / 장기대기", data.pending + " / " + data.longWait + "건"],
        ["확인 필요 실습생", data.needsReview + "명"]
      ];
      const summary = panel(el("h3","차수 운영현황"),
        el("p","조회 시점의 등록 자료 기준입니다. 제출·검토 비율의 분모는 당일까지 등록된 일지와 배정 보고서이며, 초과 실습시간은 다른 실습생의 부족시간을 상쇄하지 않습니다.", "pr-muted"),
        layout("pr-grid",...stats.map(([title,value])=>layout("pr-stat",el("span",title),el("strong",value)))),
        el("p","시간·일수 수치 기준 도달 " + data.numericReached + " / " + data.learners +
          "명 · 기한 경과 " + data.overdue + "건 · 보완 요청 " + data.changes + "건", "pr-note"),
        layout("pr-row",button("현황 새로고침",event=>run(fetchBoard,event.currentTarget)),
          button("계정·지도자 관리",()=>go("access")),button("전체 검토대기",()=>go("progress","","submitted")),
          button("실습 마감 점검",()=>go("closeout")),
          ...(attendance ? [button("출결·정정 확인",()=>go("attendance"))] : [])));
      const priority = panel(el("h3","실습생별 확인사항"),
        el("p","확인사항이 많은 실습생부터 표시합니다. 진행 중인 실습의 목표시간 미달 자체는 이상으로 분류하지 않습니다. 출결 및 공식 행정증빙은 별도 확인이 필요합니다.", "pr-muted"));
      const flagged = data.rows.filter(row=>row.flags.length);
      if (flagged.length) priority.append(table(["실습생","확인 시간 / 목표","확인사항","업무"],flagged,row=>[
        row.person.name,formatMinutes(row.totals.minutes)+" / "+formatMinutes(row.totals.targetMinutes),
        row.flags.join(" · "),button("개인 관리",()=>{state.individual=row.person.id;go("individual");})
      ]));
      else priority.append(el("p",data.learners ? "현재 집계 기준에서 별도 확인사항이 없습니다." : "등록된 실습생이 없습니다.", "pr-muted"));
      const workload = panel(el("h3","지도자별 검토대기"),
        el("p","주·공동 지도자별 배정 건수입니다. 같은 실습생의 검토대기가 여러 지도자에게 중복 집계될 수 있으며 개인별 처리 실적은 아닙니다. 72시간은 내부 점검용 안내 기준입니다.", "pr-muted"));
      if(data.reviewers.length) workload.append(table(["지도자","배정 실습생","검토대기","72시간 이상","제출시각 확인"],data.reviewers,row=>[
        row.name,row.learners+"명",row.pending+"건",row.longWait+"건",row.unknownWait+"건"
      ]));
      else workload.append(el("p","배정된 실습생이 없습니다.","pr-muted"));
      const integrityResult=el("div");
      integrityResult.setAttribute("role","status");
      const integrity=panel(el("h3","운영 통계 정합성 확인"),
        el("p","점검용 실습생도 현재 운영현황에 포함됩니다. 아래 조회에서 일반 실습생과 점검용 실습생을 구분하여 확인할 수 있습니다. 보관 인원은 운영현황의 분모에서 제외합니다.","pr-muted"),
        button("서버 집계 확인",event=>run(async()=>{
          const d=await rpc(db,"integrity_summary",{p_cohort:cohort.id});
          if(!integrityResult.isConnected)return;
          const keys=["active_people","archived_people","training_people","reviewer_missing","reviewer_invalid","link_errors","version_errors"];
          if(!d||!keys.every(k=>Number.isSafeInteger(d[k])&&d[k]>=0)||d.training_people>d.active_people)throw new Error("서버 집계 결과를 확인하지 못했습니다.");
          const counts=[["운영 대상",d.active_people+"명"],["일반 실습생",(d.active_people-d.training_people)+"명"],["점검용 실습생",d.training_people+"명"],["중단·보관",d.archived_people+"명"],["지도자 미지정",d.reviewer_missing+"명"],["유효하지 않은 지도자",d.reviewer_invalid+"명"],["명단 연결 오류",d.link_errors+"건"],["최신 제출본 누락",d.version_errors+"건"]];
          integrityResult.replaceChildren(layout("pr-grid",...counts.map(([label,value])=>layout("pr-stat",el("span",label),el("strong",value)))),
            el("p",d.active_people!==data.learners||d.reviewer_missing!==data.reviewerMissing?"화면과 서버의 조회 시점이 다르거나 집계가 일치하지 않습니다. 현황 새로고침 후 다시 확인하세요.":"화면의 운영 인원·지도자 미지정 수와 서버 집계가 일치합니다.","pr-note"),
            el("p","지도자 미지정은 배정 업무가 남아 있다는 뜻이며, 연결·제출본 오류와 구분합니다. 이 검사는 전체 법정 수료 요건 충족을 판정하지 않습니다.","pr-muted"));
        },event.currentTarget)),integrityResult);
      return layout("",summary,priority,workload,integrity);
    }

    function prepare() {
      const centerName = centers.find(([id]) => id === cohort.institution_id)?.[1] || cohort.institution_id;
      const available = [[cohort.institution_id, centerName]];
      const period = cohortForm({
        centers: available, institution: cohort.institution_id, record: cohort, label: "차수 저장",
        onSave: (values, control) => run(async () => {
          if (state.board.days.some(date => !date.cancelled &&
            ((values.start_date && date.day < values.start_date) || (values.end_date && date.day > values.end_date))))
            throw new Error("기간을 변경하려면 차수 밖에 남는 실습일을 먼저 조정해 주세요.");
          cohort = await saveCohort(db, values, cohort);
          await fetchBoard();
          say("차수와 목표 실습시간을 저장했습니다.");
        }, control)
      });
      return layout("", panel(el("h3", "차수와 실습기간"), period), calendar(), reports(), access());
    }

    function closeout() {
      const { roster, items, today } = state.board;
      const learnerItems = new Map(roster.map(person => [person.id, []]));
      for (const item of items) learnerItems.get(item.person_id)?.push(item);
      const rows = roster.map(person => {
        const records = learnerItems.get(person.id);
        const totals = confirmedPractice(records, today, cohort.target_hours * 60);
        const outstanding = records.filter(item => (!item.day || item.day <= today) && item.status !== "reviewed").length;
        return { person, totals, outstanding };
      });
      const guide = el("a", "공식 이력 등록·확인서 안내", "pr-btn");
      guide.href = "./index.html#official";
      const controls = layout("pr-row", guide);
      const summary = panel(el("h3", "실습생별 마감 확인"),
        el("p", minimumLabel + " 차수 적용 목표: " + formatMinutes(Math.max(practiceStandards.minutes, (cohort.target_hours || 0) * 60)) + ". 검토 완료 일지에 기록된 일수와 시간을 모았습니다.", "pr-note"),
        el("p", "하루 인정시간은 원칙적으로 4~8시간입니다. 범위를 벗어나거나 시간이 비어 있는 기록은 운영계획과 대조해 주세요.", "pr-muted"),
        controls);
      if (!rows.length) {
        summary.append(el("p", "이 차수에 등록된 실습생이 없습니다.", "pr-muted"));
        return summary;
      }

      const status = ({ shortfall, checkDays }) =>
        [shortfall, checkDays ? "일별 시간 확인 " + checkDays + "일" : ""].filter(Boolean).join(" · ") || "최소 일수·적용 목표시간 도달";
      const needsRecords=row=>window.EorapCloseout?.administrativeChecklist(row,null,today,cohort.end_date)?.[0]?.status!=="교차점검 미확인";
      const pendingCount=rows.filter(needsRecords).length;
      const filterOptions=[["all","전체 실습생"],["pending","기록 보완·집계 확인 필요"],["numeric","수치·자료 기준 충족 (교차점검 별도)"]];
      const filterControl=select(filterOptions,state.closeoutFilter);
      const scope=()=>state.closeoutFilter==="pending"?rows.filter(needsRecords):state.closeoutFilter==="numeric"?rows.filter(row=>!needsRecords(row)):rows;
      const resultArea=el("div");
      const scopeNotice=el("p",null,"pr-muted");
      scopeNotice.setAttribute("role","status");
      function drawScope(){
        const shown=scope();
        scopeNotice.textContent="전체 "+rows.length+"명 · 기록 확인 필요 "+pendingCount+"명 · 현재 표시 "+shown.length+"명";
        resultArea.replaceChildren(shown.length?table(
          ["실습생", "확인 일수", "확인 시간", "기준 점검", "미완료 일지·보고서", "기록"],
          shown, ({ person, totals, outstanding }) => [
            person.name, totals.days + "일", formatMinutes(totals.minutes), status(totals), outstanding + "건",
            layout("pr-row",button("일지·보고서 보기", () => {
              Object.assign(state, { tab: "progress", learner: person.id, kind: "", filter: "", taskFilter:"", reviewOnly: false, page: 0 });
              render();
              heading.focus();
            }),button("개인별 교차점검 선택",()=>{
              selected.value=person.id;
              selected.dispatchEvent(new Event("change"));
              inspect.focus();
            }))
          ]):el("p","선택 범위에 해당하는 실습생이 없습니다.","pr-muted"));
      }
      filterControl.addEventListener("change",()=>{state.closeoutFilter=filterControl.value;drawScope();});
      summary.append(field("마감 목록 표시 범위",filterControl),scopeNotice,
        el("p","수치·자료 기준 충족은 출결 교차점검, 종료 일정 또는 공식 이수·행정 처리 완료를 의미하지 않습니다.","pr-muted"),resultArea);
      controls.append(button("마감 현황 CSV 저장",event=>run(()=>ui.exportCohortCsv(db,cohort,"closeout",
        ["조회 기준일","실습생","확인 일수","확인 시간(분)","기준 점검","미완료 자료(건)"],scope().map(({person,totals,outstanding})=>[today,person.name,totals.days,totals.minutes,status(totals),outstanding]),event.currentTarget),event.currentTarget)));
      controls.append(button("마감 점검표 인쇄", event => run(() => {
        const institution = centers.find(([id]) => id === cohort.institution_id)?.[1] || cohort.institution_id;
        const shown=scope();
        if(!shown.length)throw new Error("인쇄할 실습생이 없습니다. 표시 범위를 변경해 주세요.");
        const record = table(["실습생", "일수", "시간", "기준 점검", "미완료 자료", "평가서 발송일", "이력 등록일", "확인서 발급일"],
          shown, ({ person, totals, outstanding }) => [
            person.name, totals.days + "일", formatMinutes(totals.minutes), status(totals), outstanding+"건", "", "", ""
          ]);
        const sheet = layout("pr-attendance-print", el("h1", "현장실습 마감 점검표"),
          el("p", [institution, cohort.name, today].join(" · ")),
          el("p","출력 범위: "+filterOptions.find(([key])=>key===state.closeoutFilter)[1]+" · "+shown.length+" / "+rows.length+"명"),
          el("p", "검토 완료 일지 집계입니다. 개인별 출결 교차점검과 실제 평가·발송·등록·발급 증빙을 확인하세요."),
          record,el("p","개인정보 포함 내부 업무자료 · 공식 실습확인서가 아닙니다."));
        showPrint(layout("pr-print-only", sheet));
      }, event.currentTarget)));
      const selected = select(rows.map(row=>[row.person.id,row.person.name]),rows.some(row=>row.person.id===state.closeoutLearner)?state.closeoutLearner:rows[0].person.id);
      const findings = el("div");
      findings.setAttribute("aria-live","polite");
      let request = 0;
      let checked = null;
      selected.addEventListener("change",()=>{state.closeoutLearner=selected.value;request++;checked=null;findings.replaceChildren();});
      const inspect = button("출결·일지·보고서 교차점검",event=>run(async()=>{
        const token=++request;
        const person=selected.value;
        const snapshot=state.board;
        checked=null;
        findings.replaceChildren(el("p","선택한 실습생의 출결기록을 확인 중입니다.","pr-muted"));
        try {
          const report=await rpc(db,"attendance_report",{p_cohort:cohort.id,p_person:person});
          if(token!==request||selected.value!==person||state.board!==snapshot||!findings.isConnected)return;
          const audit=window.EorapAttendanceAudit;
          if(!audit?.crossCheck)throw new Error("교차점검 기능을 불러오지 못했습니다. 화면을 새로고침해 주세요.");
          const result=audit.crossCheck(report,{items:learnerItems.get(person),days:snapshot.days,today:snapshot.today,targetHours:cohort.target_hours});
          if(!result.available){findings.replaceChildren(el("p",result.reason,"pr-alert"));return;}
          checked={person,snapshot,result,at:new Date().toISOString()};
          const stats=result.reportStats;
          const resultPanel=panel(el("h4","개인별 교차점검 결과"),
            el("p","등록 실습일 "+result.expectedDays+"일 · 출결 조회일 "+result.attendanceDays+"일 · 확인 필요 "+result.flaggedDays+"일"),
            el("p","미완료 일지 "+result.diaryOutstanding+"건 · 보고서 "+stats.reviewed+" / "+stats.total+"건 검토 완료"),
            el("p","보고서 미작성·임시저장 "+stats.missing+"건 · 검토대기 "+stats.pending+"건 · 보완 요청 "+stats.changes+"건","pr-muted"),
            el("p",result.needsVerification?"추가 확인이 필요합니다.":"현재 조회 자료의 교차점검에서 추가 경고가 없습니다.",result.needsVerification?"pr-alert":"pr-note"),
            el("p","보고서 미배정·출결 조회 범위 부족도 확인 대상입니다. 현재 조회 결과는 공식 이수 확정이나 행정 처리 승인으로 저장되지 않습니다.","pr-muted"));
          if(!stats.total)resultPanel.append(el("p","배정된 보고서가 없습니다. 차수 운영계획을 확인해 주세요.","pr-note"));
          if(result.issues.length)resultPanel.append(table(["실습일","확인사항"],result.issues,issue=>[issue.day||"날짜 확인",issue.label]));
          findings.replaceChildren(resultPanel);
        } catch(error) {
          if(token!==request||!findings.isConnected)return;
          findings.replaceChildren(el("p","교차점검을 완료하지 못했습니다. 출결 설정·조회 권한 및 연결 상태를 확인하고 다시 시도해 주세요.","pr-alert"));
        }
      },event.currentTarget));
      const printIndividual=button("개인별 행정 마감 체크리스트 인쇄",event=>run(()=>{
        const row=rows.find(entry=>entry.person.id===selected.value);
        const helper=window.EorapCloseout?.administrativeChecklist;
        if(!row||!helper)throw new Error("개인별 마감 자료를 확인할 수 없습니다.");
        const current=checked?.person===row.person.id&&checked.snapshot===state.board?checked:null;
        const checks=helper(row,current?.result,today,cohort.end_date);
        const institution=centers.find(([id])=>id===cohort.institution_id)?.[1]||cohort.institution_id;
        const record=table(["단계","조회·확인 상태","확인 근거","처리일·증빙번호","담당 확인"],checks,(entry)=>[
          entry.title,entry.status,entry.evidence,"",""
        ]);
        record.classList.add("pr-closeout-checklist");
        const sheet=layout("pr-attendance-print",el("h1","개인별 현장실습 행정 마감 체크리스트"),
          el("p",[institution,cohort.name,row.person.name,today].join(" · ")),
          el("p","검토 완료 일지 "+row.totals.days+"일 · "+formatMinutes(row.totals.minutes)+" / 적용 목표 "+formatMinutes(row.totals.targetMinutes)),
          el("p","교차점검 조회시각: "+(current?new Date(current.at).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"}):"미확인")),
          el("p","이 출력물은 담당자의 검토용이며 공식 평가서·실습확인서가 아닙니다. 실제 행정 처리 증빙을 확인한 후 수기로 기록하세요."),
          record,el("p","검토자: ____________________    승인자: ____________________"),
          el("p","개인정보 포함 내부 업무자료 · 기관 기록관리 및 보존·파기 기준에 따라 관리"));
        showPrint(layout("pr-print-only",sheet));
      },event.currentTarget));
      summary.append(panel(el("h3","출결·일지·보고서 교차점검"),
        el("p","실습생을 선택하여 조회할 때만 기존 출석부 RPC를 호출합니다. 출결 설정 이전 기록이나 조회 실패는 정상으로 판정하지 않습니다.","pr-muted"),
        field("교차점검 대상 실습생",selected),layout("pr-row",inspect,printIndividual),findings));
      drawScope();
      summary.append(el("p", "종료 처리 후 평가서 발송일, 공식 이력 등록일, 확인서 발급일을 점검표에 기재할 수 있습니다.", "pr-muted"));
      if (window.EorapCloseout) summary.append(window.EorapCloseout.mount({ db, cohort, rows }));
      return summary;
    }

    function progress() {
      const { roster, items, today, can_manage: canManage } = state.board;
      const student = select([["", "전체 실습생"], ...roster.map(person => [person.id, person.name])], state.learner);
      const kind = select([["", "일지·보고서"], ["diary", "일지"], ["report", "보고서"]], state.kind);
      const status = select([["", "전체 상태"], ...Object.entries(names)], state.filter);
      [[student, "learner"], [kind, "kind"], [status, "filter"]].forEach(([control, key]) =>
        control.addEventListener("change", () => {
          state[key] = control.value;
          if(key==="filter")state.taskFilter="";
          state.page = 0;
          render();
        }));
      const mine = input("checkbox");
      mine.checked = state.reviewOnly;
      mine.addEventListener("change", () => {
        state.reviewOnly = mine.checked;
        state.page = 0;
        render();
      });
      const mineLabel = el("label", null, "pr-row");
      mineLabel.append(mine, el("span", "내가 검토할 항목만 보기"));
      const relevant = items.filter(item => (!state.learner || item.person_id === state.learner) &&
        (!state.kind || state.kind === (item.day ? "diary" : "report")) &&
        (!state.reviewOnly || item.can_review));
      const due = relevant.filter(i => !i.day || i.day <= today);
      const stats = [
        ["제출 이력", due.filter(i => i.version > 0).length + " / " + due.length + "건"],
        ["검토 대기", due.filter(i => i.status === "submitted").length + "건"],
        ["보완 요청", due.filter(i => i.status === "changes").length + "건"],
        ["검토 완료", due.filter(i => i.status === "reviewed").length + "건"]
      ];
      const queue = reviewQueue(relevant);
      const queueByWork = new Map(queue.entries.map(entry => [entry.item.work_id, entry]));
      const taskGroups=ui.managerTasks(relevant,today);
      const taskMatches=state.taskFilter?new Set(taskGroups[state.taskFilter]||[]):null;
      const matching = relevant.filter(i => (!state.filter || rowStatus(i, today) === state.filter)&&(!taskMatches||taskMatches.has(i)));
      if (state.filter === "submitted") {
        const rank = new Map(queue.entries.map((entry,index) => [entry.item.work_id,index]));
        matching.sort((a,b) => (rank.get(a.work_id) ?? Infinity) - (rank.get(b.work_id) ?? Infinity));
      }
      const size = 30;
      const count = Math.ceil(matching.length / size);
      state.page = Math.min(state.page, Math.max(0, count - 1));
      const shown = matching.slice(state.page * size, (state.page + 1) * size);
      const content = panel(el("h3", "실습생별 진행 상황"),
        el("p", "본문과 검토 의견은 배정된 지도자가 제출 후 확인할 수 있습니다.", "pr-muted"),
        layout("pr-grid", field("실습생", student), field("종류", kind), field("상태", status)),
        mineLabel,
        layout("pr-grid", ...stats.map(([title, value]) =>
          layout("pr-stat", el("span", title), el("strong", value)))));
      const taskFilter=select([["","전체 업무"],["overdue","제출기한 경과"],["soon","오늘·2일 이내 마감"],["corrections","보완 요청"],["review","내 검토 대기"],["long","72시간 이상 내 검토대기"],["unknown","기한 확인 필요"]],state.taskFilter);
      taskFilter.addEventListener("change",()=>{state.taskFilter=taskFilter.value;state.filter="";state.page=0;render();});
      content.append(panel(el("h4","마감·검토 업무 알림"),el("p","현재 실습생 및 종류 조회 범위입니다. 버튼을 선택하면 해당 업무의 목록만 표시됩니다.","pr-muted"),
        layout("pr-row",...[[ "overdue","기한 경과"],["soon","오늘·2일 이내"],["corrections","보완 요청"],["review","내 검토 대기"],["long","72시간 이상"]].map(([key,label])=>button(label+" "+taskGroups[key].length+"건",()=>{state.taskFilter=key;state.filter="";state.page=0;render();},state.taskFilter===key))),
        field("업무 구분",taskFilter)));
      if(canManage)content.append(button("조회 일지·보고서 현황 CSV 저장",event=>run(()=>ui.exportCohortCsv(db,cohort,"progress",
        ["실습생","일지·보고서","기한 (한국시간)","상태","최근 제출 (한국시간)","제출 버전"],matching.map(item=>[item.person_name,item.day?item.day+" 일지":item.title,ui.exportDate(item.due_at),names[rowStatus(item,today)]||rowStatus(item,today),ui.exportDate(item.submitted_at),item.version||0]),event.currentTarget),event.currentTarget)));
      const queueStats = [["검토 가능 대기", queue.total + "건"], ["72시간 이상 대기", queue.longWait + "건"],
        ["재제출", queue.resubmitted + "건"], ["대상 실습생", queue.learners + "명"]];
      const queuePanel = panel(el("h4", "나의 검토 업무"),
        el("p", "현재 실습생·종류 조회 조건 기준입니다. 대기기간은 최신 제출시각부터 계산하며, 72시간은 내부 점검용 안내 기준입니다.", "pr-muted"),
        layout("pr-grid", ...queueStats.map(([title,value]) => layout("pr-stat", el("span",title), el("strong",value)))),
        button("내 검토대기 전체 보기", () => {
          Object.assign(state, {learner:"", kind:"", filter:"submitted", reviewOnly:true, taskFilter:"", page:0});
          render();
          heading.focus();
        }, state.filter === "submitted" && state.reviewOnly && !state.learner && !state.kind));
      if (queue.unknown) queuePanel.append(el("p", "제출시각 확인 필요 " + queue.unknown + "건", "pr-note"));
      content.append(queuePanel);
      if (state.learner && items.some(item => item.person_id === state.learner && item.can_review)) {
        const printOptions = canManage ? ui.printOptionsPanel(["diary","report"],state.printDefaults) : null;
        if (printOptions) content.append(printOptions.element);
        content.append(layout("pr-row pr-print-actions", button("일지·보고서 모아 인쇄", event => run(async () => {
          say("선택한 실습생의 제출본과 첨부 PDF를 준비하고 있습니다.");
          const entries = await rpc(db, "print_bundle", { p_person: state.learner });
          const omitted = await printBundle(db, entries, cohort, printOptions);
          say(omitted.length ? "첨부 PDF " + omitted.length + "건을 불러오지 못했습니다. 제출 이력에서 원본을 내려받아 주세요."
            : "제출본을 날짜순으로 묶었습니다. 인쇄 또는 PDF로 저장해 주세요.", omitted.length > 0);
        }, event.currentTarget))));
      }
      if (!matching.length) {
        content.append(el("p", roster.length
          ? "조회 조건에 해당하는 항목이 없습니다." : canManage
            ? "등록된 실습생이 없습니다. ‘실습생 등록·계정’에서 명단을 등록해 주세요."
            : "이 차수에 배정된 실습생이 없습니다.", "pr-muted"));
        return content;
      }
      content.append(table(["실습생", "일지·보고서", "기한", "상태", "최근 제출·대기", "제출본"], shown, item => [
        item.person_name,
        item.day ? item.day + " 일지" : item.title + (item.individual ? " · 개별" : ""),
        dateLabel(item.due_at),
        layout("pr-row", badge(rowStatus(item, today)), ...(item.late ? [el("small", "제출 당시 기한 후")] : [])),
        (() => {
          const entry = queueByWork.get(item.work_id);
          if (!entry) return "—";
          const wait = entry.waitHours === null ? "제출시각 확인 필요" : entry.waitHours < 1 ? "1시간 미만 대기"
            : Math.floor(entry.waitHours / 24) + "일 " + (entry.waitHours % 24) + "시간 대기";
          return layout("", el("span", entry.submitted === null ? "—" : dateLabel(item.submitted_at)),
            el("small", wait + (entry.longWait ? " · 장기대기" : ""), entry.longWait ? "pr-alert" : "pr-muted"),
            ...(entry.resubmitted ? [el("small", "재제출 · " + item.version + "차")] : []));
        })(),
        item.can_review ? button(item.status === "submitted" ? "검토하기" : "이력 보기", event =>
          run(() => open(item.work_id,matching.filter(i=>i.can_review&&i.work_id).map(i=>i.work_id)), event.currentTarget), item.status === "submitted") : "—"
      ]));
      if (count > 1) {
        const move = delta => {
          state.page += delta;
          render();
        };
        const prev = button("이전", () => move(-1));
        const next = button("다음", () => move(1));
        prev.disabled = state.page === 0;
        next.disabled = state.page >= count - 1;
        content.append(layout("pr-row", prev, el("span", state.page + 1 + " / " + count + "쪽 · " + matching.length + "건"), next));
      }
      return content;
    }

    let openSequence=0;
    async function open(workId, sequenceIds = []) {
      const sequence=++openSequence,view=body.firstChild;
      const item = await rpc(db, "item", { p_work: workId });
      if(!root.isConnected||sequence!==openSequence||body.firstChild!==view)return;
      if(item?.id!==workId||!Array.isArray(item.fields)||!Array.isArray(item.versions))
        throw new Error("최신 제출본을 확인하지 못했습니다.");
      const overview = panel(layout("pr-row pr-between",
        el("h3", item.person_name + " · " + item.title + (item.day ? " · " + item.day : "")),
        button("현황으로", () => { if(overview.dataset.dirty==="true"&&!window.confirm("미저장 검토 의견을 버리고 목록으로 돌아갈까요?"))return; say(""); render(); })),
        layout("pr-row", badge(item.status), el("span", "제출기한 " + dateLabel(item.due_at), "pr-muted")));
      const index=sequenceIds.indexOf(workId);
      if(index>=0&&sequenceIds.length>1){
        const move=delta=>event=>run(async()=>{
          if(!overview.isConnected)return;
          if(overview.dataset.dirty==="true"&&!window.confirm("아직 저장하지 않은 검토 의견이 있습니다. 다른 문서를 여시겠습니까?"))return;
          await open(sequenceIds[index+delta],sequenceIds);
        },event.currentTarget);
        const previous=button("이전 문서",move(-1)),next=button("다음 문서",move(1));
        previous.disabled=index===0;next.disabled=index===sequenceIds.length-1;
        overview.append(layout("pr-row",previous,el("span",(index+1)+" / "+sequenceIds.length+"건"),next));
      }
      body.replaceChildren(overview, panel(versionList(db, item, notice, cohort, state.board.can_manage,state.printDefaults)));
      overview.querySelector("button").focus();
      const correctionHistory=panel(el("h3","검토 정정 이력"));
      const currentReview=item.versions.find(v=>v.number===item.version);
      if(item.status==="reviewed"&&currentReview?.reviewed_at){
        overview.append(button("검토 재개·정정",event=>run(async()=>{
          const reason=window.prompt("검토 재개 사유 (500자 이내). 기존 결과와 제출 원본은 정정 이력으로 보존됩니다.");
          if(!reason?.trim())return;
          if(reason.trim().length>500)throw new Error("정정 사유는 500자 이내로 입력해 주세요.");
          if(!window.confirm("검토 완료를 검토 대기로 되돌리고 다시 검토하시겠습니까?"))return;
          const result=await db.rpc("bridge_review_reopen",{p_work:item.id,p_version:item.version,p_expected:currentReview.reviewed_at,p_reason:reason.trim()});
          if(result.error)throw result.error;
          await fetchBoard();say("검토 대기로 되돌렸습니다. 다시 열어 검토 결과를 저장하세요.");
        },event.currentTarget)));
      }
      try{
        const result=await db.rpc("bridge_review_history",{p_work:item.id});
        if(!result.error&&Array.isArray(result.data)&&result.data.length&&overview.isConnected){
          for(const row of result.data){
            const prior=row.previous_review||{};
            correctionHistory.append(panel(el("strong",row.version+"차 제출 · "+dateLabel(row.corrected_at)),
              el("p","이전 결과: "+((prior.outcome==="reviewed"?"검토 완료":prior.outcome==="changes"?"보완 요청":prior.outcome)||"—")),
              el("p",prior.feedback||"의견 없음"),el("p","정정 사유: "+row.reason)));
          }
          body.append(correctionHistory);
        }
      }catch{/* 기존 검토 화면은 이력 조회 일시 실패에도 유지 */}
      if(!overview.isConnected)return;
      if (!item.can_review) return;
      body.append(panel(el("h3","검토 업무 안내"),el("p","검토 완료는 현재 제출본에 대한 확인이며 실습 수료 확정을 의미하지 않습니다. 보완 요청에는 구체적인 수정사항을 입력해야 합니다. 검토 중 재제출이나 담당자 변경이 발생하면 최신 제출본을 확인하세요.","pr-muted")));
      const outcome = select([["reviewed", "검토 완료"], ["changes", "보완 요청"]]);
      const note = el("textarea");
      note.maxLength = 4000;
      note.addEventListener("input",()=>overview.dataset.dirty="true");outcome.addEventListener("change",()=>overview.dataset.dirty="true");
      let reviewPaused = false;
      const { form, submit } = formSubmit("검토 결과 저장", control => run(async () => {
        if (reviewPaused) throw new Error("검토 결과를 다시 보내기 전에 최신 제출 상태를 확인해 주세요.");
        if (outcome.value === "changes" && !note.value.trim()) throw new Error("실습생이 보완할 내용을 입력해 주세요.");
        try {
          await rpc(db, "review", {
            p_work: item.id, p_version: item.version, p_outcome: outcome.value, p_feedback: item.day && outcome.value === "reviewed" ? "" : note.value
          });
        } catch(error) {
          reviewPaused = true;
          checkReview.hidden = false;
          throw error;
        }
        reviewPaused = true;
        checkReview.hidden = false;
        try { await fetchBoard(); }
        catch { say("검토 저장 응답은 확인했으나 최신 목록을 불러오지 못했습니다. 다시 저장하지 말고 현재 처리 상태를 확인해 주세요.", true); return; }
        say("검토 결과를 저장했습니다. 실습생 화면에 반영됩니다.");
      }, control));
      const checkReview = button("검토 처리 상태 확인", event=>run(async()=>{
        const current = await rpc(db,"item",{p_work:item.id});
        if (!form.isConnected) return;
        const decision=reviewRecovery(current,{id:item.id,version:item.version});
        if(decision==="invalid")throw new Error("최신 제출 상태를 확인하지 못했습니다.");
        if(decision==="retry"){
          reviewPaused = false;
          checkReview.hidden = true;
          openLatest.hidden=true;
          say("같은 제출본이 검토 대기 중입니다. 의견을 확인한 뒤 저장해 주세요.");
        } else {
          openLatest.hidden=false;
          say("제출 또는 검토 상태가 변경되었습니다. 현재 의견을 확인하고 최신 제출본을 다시 열어 주세요.",true);
        }
      },event.currentTarget));
      const openLatest=button("최신 제출본 열기",event=>run(async()=>{
        if(!form.isConnected)return;
        if(note.value.trim()&&!window.confirm("현재 작성한 미저장 의견이 없어질 수 있습니다. 최신 제출본을 여시겠습니까?"))return;
        await open(item.id);
      },event.currentTarget));
      checkReview.hidden=true;
      openLatest.hidden=true;
      if (item.day) {
        form.append(el("p", "일지의 지도자 피드백은 구두 면담으로 진행하고 실습생이 일지에 직접 기록합니다. 이 화면에서는 검토 완료 또는 온라인 보완 요청만 처리하세요.", "pr-muted"));
        const noteLabel = field("보완 요청 사항 (필요 시)", note);
        const sync = () => { noteLabel.hidden = outcome.value !== "changes"; noteLabel.style.display = noteLabel.hidden ? "none" : ""; note.disabled = noteLabel.hidden; if (noteLabel.hidden) note.value = ""; };
        outcome.addEventListener("change", sync); sync();
        form.append(field("검토 결과", outcome), noteLabel, submit,layout("pr-row",checkReview,openLatest));
      } else {
        form.append(field("검토 결과", outcome), field("실습생에게 남길 의견", note), submit,layout("pr-row",checkReview,openLatest));
      }
      body.append(panel(el("h3", "검토 의견 작성"), form));
    }

    async function registerStudents(rows, reviewer) {
      const result = await rpc(db, "register_roster", { p_cohort: cohort.id, p_reviewer: reviewer || null, p_rows: rows });
      state.rosterText = "";
      await fetchBoard();
      say(result.added + "명을 등록했습니다. 기존 등록 " + result.existing + "명은 건너뛰었습니다. 명단에서 초대할 실습생을 선택해 주세요.");
    }

    function registrationPanel(roster, reviewers) {
      const modes = [["direct", "직접 입력"], ["excel", "엑셀 업로드"], ["paste", "명단 붙여넣기"]];
      const modeBar = layout("pr-row");
      modes.forEach(([key, title]) => {
        const tab = button(title, () => {
          state.rosterMode = key;
          state.rosterProfile = null;
          state.profileRequest = null;
          say("");
          render();
        }, state.rosterMode === key);
        tab.setAttribute("aria-pressed", String(state.rosterMode === key));
        modeBar.append(tab);
      });
      const { directForm, excelForm } = window.EorapPracticumRoster;
      let form;
      if (state.rosterMode === "excel") {
        form = excelForm({ cohort, reviewers, people: roster, today: state.board.today, table, run, save: registerStudents });
      } else if (state.rosterMode === "paste") {
        form = rosterForm(reviewers);
      } else {
        form = directForm({
          today: state.board.today, profile: state.rosterProfile, reviewers, run,
          cancel: () => {
            state.rosterProfile = null;
            state.profileRequest = null;
            render();
          },
          save: async (values, reviewer, profile) => {
            if (!profile) {
              await registerStudents([values], reviewer);
              return;
            }
            await rpc(db, "update_roster_profile", {
              p_cohort: cohort.id, p_person: profile.person_id, p_reviewer: reviewer, p_profile: values
            });
            state.rosterProfile = null;
            state.profileRequest = null;
            try {
              await fetchBoard();
            } catch {
              state.accessRefreshRequired = true;
              render();
              say("기본정보 저장은 완료되었으나 최신 명단을 불러오지 못했습니다. 가입 상태 새로고침으로 확인해 주세요.", true);
              return;
            }
            say("기본정보를 저장했습니다.");
          }
        });
      }
      const region = layout("pr-roster-registration", el("h3", "실습생 등록·기본정보"), modeBar, form);
      region.id = "pr-roster-registration";
      region.tabIndex = -1;
      return region;
    }

    async function editProfile(person) {
      const request = { person: person.id };
      state.profileRequest = request;
      const profile = await rpc(db, "roster_profile", { p_cohort: cohort.id, p_person: person.id });
      if (state.profileRequest !== request) return;
      state.rosterProfile = profile;
      state.rosterMode = "direct";
      render();
      body.querySelector("#pr-roster-registration")?.focus();
    }

    function rosterForm(reviewers) {
      const area = el("textarea");
      area.value = state.rosterText;
      area.required = true;
      area.placeholder = "김실습, 01012345678";
      area.addEventListener("input", () => { state.rosterText = area.value; });
      const reviewer = window.EorapPracticumRoster.reviewerInput(reviewers);
      const { form, submit } = formSubmit("명단 등록", control => run(async () => {
        const rows = parseRoster(area.value, state.board.today);
        if (!rows.length) throw new Error("등록할 실습생 명단을 입력해 주세요.");
        await registerStudents(rows, reviewer.value);
      }, control));
      form.append(el("h4", "실습생 명단 등록"),
        el("p", "이름과 개인·학교 이메일 또는 휴대전화 번호를 한 줄에 한 명씩 입력하세요.", "pr-muted"),
        field("명단 붙여넣기", area), field("실습지도자", reviewer), submit);
      return form;
    }

    function accountGuide() {
      const guide = el("section", null, "pr-note");
      guide.setAttribute("aria-labelledby", "pr-account-guide-title");
      const title = el("h3", "실습생 가입 및 계정 관리 안내");
      title.id = "pr-account-guide-title";
      const definitions = el("dl");
      const statuses = [
        ["unlinked", "가입 연락처가 연결되지 않은 상태입니다. 기본정보와 수신 이메일을 확인해 주세요."],
        ["registered", "가입 연락처가 등록된 상태입니다. 가입 메일 발송을 눌러 안내메일을 보내 주세요."],
        ["invited", "가입 절차가 시작되었으나 아직 연결 완료 조건을 충족하지 않은 상태입니다. 실습생에게 가입 완료 여부를 확인하고, 링크가 만료되었으면 재발급하세요."],
        ["active", "이메일 인증 및 비밀번호 설정이 완료된 연결 상태입니다. 실제 실습생 공간에 접속하여 사용할 수 있는 상태이며, 출석 또는 실습 완료 여부를 뜻하지 않습니다."],
        ["revoked", "관리자가 실습생 공간 접근을 중지한 상태입니다. 기존 작성 기록은 유지됩니다. 접근 재개 후 기존 계정으로 로그인하거나 미가입자는 가입 절차를 진행하세요."]
      ];
      for (const [status, description] of statuses) {
        const term = el("dt");
        term.append(badge(status));
        definitions.append(term, el("dd", description));
      }
      const steps = el("ol");
      [
        "명단 등록 및 기본정보 확인: 이름과 가입에 사용할 이메일 또는 휴대전화 번호를 확인합니다.",
        "가입 메일 발송: 등록된 실습생 이메일로 개인 가입 링크가 포함된 안내메일을 보냅니다.",
        "실습생 가입: 실습생이 개별 링크에서 본인 비밀번호를 설정합니다. 일반 실습생의 신규·재설정 비밀번호는 10자 이상이며 공통 초기 비밀번호는 필요하지 않습니다.",
        "가입 상태 새로고침: 실습생의 가입 완료 후 최신 연결 상태를 확인합니다.",
        "실습지도자 지정: 하단에서 실습생을 선택한 다음 실습지도자를 선택하고 지도자 지정 저장을 누릅니다."
      ].forEach(step => steps.append(el("li", step)));
      const actions = el("ul");
      [
        "기본정보 수정: 실습생의 이름, 생년월일, 성별, 연락처를 수정합니다. 인증에 연결된 이메일 등은 수정이 제한될 수 있습니다.",
        "비밀번호 초기화: 연결 완료 계정의 개별 비밀번호 재설정 링크를 발급합니다. 기존 비밀번호는 실습생이 새 비밀번호를 저장할 때 교체됩니다.",
        "접근 중지·재개: 접속 가능 여부를 관리합니다. 중지는 실습생 삭제가 아니며 기존 일지·보고서·출석 기록은 보존됩니다."
      ].forEach(action => actions.append(el("li", action)));
      guide.append(title,
        el("p", "이 화면은 실습생의 계정 가입과 접근 권한을 관리하는 화면입니다. 상단 인원 수를 클릭하면 해당 상태의 실습생만 조회할 수 있으며, 가입 상태는 실습 진행 상태와 별개입니다."),
        el("h4", "가입 상태별 의미와 처리 방법"), definitions,
        el("h4", "처음 이용하는 담당자의 업무 순서"), steps,
        el("h4", "관리 버튼 사용 방법"), actions,
        el("p", "유의사항: 개별 가입·재설정 링크와 개인정보는 해당 실습생에게만 안전하게 전달하고, 단체 대화방에 공개하지 마세요. 상태가 변경되지 않거나 처리 결과가 불확실한 경우 가입 상태 새로고침으로 먼저 확인하세요."));
      return guide;
    }

    function access() {
      const { roster, reviewers } = state.board;
      const content = panel(el("h3", "실습생 등록·계정"),
        el("p", "명단에서 접근 중지·재개와 가입 메일 발송, 비밀번호 초기화를 관리할 수 있습니다. 가입 상태는 실제 인증 연결에 따라 표시됩니다.", "pr-muted"));
      content.append(registrationPanel(roster, reviewers));
      if (!roster.length) { content.append(accountGuide()); return content; }
      const search = input("search", state.rosterSearch);
      const accounts = select([["", "전체 가입 상태"], ["unlinked", "미연결"], ["registered", "초대 대기"],
        ["invited", "초대 발급"], ["active", "연결 완료"], ["revoked", "접근 중지"]], state.rosterStatus);
      const summary = layout("pr-row");
      const statusLabels = [["","전체 실습생"],["unlinked","미연결"],["registered","초대 대기"],["invited","초대 발급"],["active","연결 완료"],["revoked","접근 중지"]];
      for (const [value,label] of statusLabels) {
        const count = value ? roster.filter(entry => entry.account === value).length : roster.length;
        const filter = button(label + " " + count + "명", () => { accounts.value = value; drawRoster(); });
        filter.dataset.accountFilter = value;
        summary.append(filter);
      }
      const rosterBox = el("div");
      let rosterExportRows=[];
      const refreshAccounts = button("가입 상태 새로고침", event => run(async () => {
        if (state.changingAccess || state.issuingLink) return;
        await fetchBoard();
        state.accessRefreshRequired = false;
        render();
        say("최신 가입 상태를 확인했습니다.");
      }, event.currentTarget));
      const rosterCount = el("p", null, "pr-muted");
      rosterCount.setAttribute("role", "status");
      content.append(layout("pr-grid", field("이름으로 검색", search), field("가입 상태", accounts)),
        summary, layout("pr-row pr-between", rosterCount, refreshAccounts,
          button("조회 명단 CSV 저장",event=>run(()=>ui.exportCohortCsv(db,cohort,"roster",["실습생","주·공동 지도자","가입 상태","실습 상태"],rosterExportRows.map(entry=>[entry.name,[entry.reviewer_name,...(entry.co_reviewers||[]).map(x=>x.label)].filter(Boolean).join(" · "),ui.labels[entry.account]||entry.account,entry.practice_status||""]),event.currentTarget),event.currentTarget))), rosterBox);
      search.addEventListener("input", drawRoster);
      accounts.addEventListener("change", drawRoster);

      function drawRoster() {
        state.rosterSearch = search.value;
        state.rosterStatus = accounts.value;
        for (const control of summary.querySelectorAll("button")) {
          control.setAttribute("aria-pressed", String(control.dataset.accountFilter === accounts.value));
        }
        const match = search.value.trim().normalize().toLowerCase();
        const shown = roster.filter(entry => entry.name.normalize().toLowerCase().includes(match) &&
          (!accounts.value || entry.account === accounts.value));
        rosterExportRows=shown;
        rosterCount.textContent = shown.length + "명 표시 · 전체 " + roster.length + "명";
        rosterBox.replaceChildren(shown.length ? table(["실습생", "가입 연락처", "지도자", "가입 상태", "관리"], shown, entry => {
          const actions = layout("pr-row", button("개인 관리",()=>{state.individual=entry.id;state.tab="individual";render();heading.focus();}),button("기본정보 수정", event => run(() => editProfile(entry), event.currentTarget)));
          if (state.changingAccess || state.accessRefreshRequired) actions.inert = true;
          if (["bwyf11","bwyf22","bwyf33","bwyf44","bwyf55"].includes((entry.email||"").split("@")[0]) &&
              (entry.email||"").endsWith("@training.eorapshow.invalid") &&
              entry.name==="점검용 실습생 ("+entry.email.split("@")[0]+")") {
            async function cleanTestFiles(person) {
              for(let attempt=0;attempt<100;attempt++){
                const batch=await db.rpc("bridge_training_cleanup_batch",{p_person:person});
                if(batch.error||!Array.isArray(batch.data))throw Error("첨부 정리 목록을 확인하지 못했습니다.");
                if(!batch.data.length)return;
                const removed=await db.storage.from("practicum-submissions").remove(batch.data);
                if(removed.error)throw Error("첨부 정리를 완료하지 못했습니다.");
                const next=await db.rpc("bridge_training_cleanup_batch",{p_person:person});
                if(next.error||!Array.isArray(next.data)||next.data.some(x=>batch.data.includes(x)))throw Error("첨부 정리가 대기 중입니다.");
                if(!next.data.length)return;
              }
              throw Error("첨부 정리가 대기 중입니다.");
            }
            actions.append(button("첨부 정리 재시도",event=>run(async()=>{
              await cleanTestFiles(entry.id);
              say("이 계정의 대기 중인 첨부 정리를 확인했습니다.");
            },event.currentTarget)));
            actions.append(button("테스트 기록 초기화",event=>run(async()=>{
              const control=event.currentTarget;
              const {data:impact,error}=await db.rpc("bridge_training_reset_preview",{p_person:entry.id});
              if(error||!impact||impact.person_id!==entry.id)throw Error("본인 기관의 지정된 점검 계정만 초기화할 수 있습니다.");
              const detail=[
                "일지·보고서 "+impact.documents+"건 / 제출본 "+impact.submissions+"건 / 검토 "+impact.reviews+"건",
                "설문 응답 "+impact.surveys+"건 / 출결 "+impact.attendance+"건 / 출결 정정 "+impact.corrections+"건",
                "보태기 "+impact.suggestions+"건 / 출결 점검 "+impact.attendance_test+"건 / 첨부 "+impact.files+"개"
              ];
              const phrase="초기화 "+impact.login_id;
              const approved=await new Promise(resolve=>{
                const dialog=el("dialog",null,"pr-reset-dialog");
                dialog.style.cssText="width:min(92vw,480px);border:1px solid #cbd5e1;border-radius:14px;padding:24px;color:#172033;background:white";
                const title=el("h3",impact.login_id+" 테스트 기록 초기화");
                const details=el("ul");detail.forEach(item=>details.append(el("li",item)));
                const note=el("p","계정, 차수, 지도자, 배정 및 서약·동의 기록은 유지됩니다. 삭제한 기록은 복구할 수 없습니다.");
                const entryField=input("text");entryField.autocomplete="off";entryField.placeholder=phrase;
                const confirm=button("영구 초기화",()=>{if(entryField.value===phrase){dialog.close();resolve(true);}});
                confirm.disabled=true;
                entryField.addEventListener("input",()=>{confirm.disabled=entryField.value!==phrase;});
                const cancel=button("취소",()=>dialog.close());
                dialog.append(title,details,note,field("확인 문구를 입력해 주세요 · "+phrase,entryField),layout("pr-row",cancel,confirm));
                dialog.addEventListener("close",()=>{dialog.remove();resolve(false);},{once:true});
                document.body.append(dialog);dialog.showModal();entryField.focus();
              });
              if(!approved)return;
              const result=await db.rpc("bridge_training_reset",{p_person:entry.id,p_expected:impact,p_confirmation:phrase});
              if(result.error||result.data?.reset!==true)throw Error(result.error?.message||"초기화 결과를 확인하지 못했습니다. 새로고침 후 확인해 주세요.");
              let filesPending=false;
              if(impact.files>0){try{await cleanTestFiles(entry.id);}catch{filesPending=true;}}
              await fetchBoard();
              say(impact.login_id+" 테스트 기록을 초기화했습니다."+(filesPending?" 첨부파일은 정리 대기 중입니다.":""),filesPending);
            },event.currentTarget)));
          }

          if (entry.account === "active" || canInvite(entry)) {
            const label = entry.account === "active" ? "비밀번호 초기화" : "가입 메일 발송";
            actions.append(button(label, event => run(() => quickIssue(entry), event.currentTarget)));
          }
          if (["planned", "in_progress"].includes(entry.practice_status)) {
            if (["active", "invited", "registered"].includes(entry.account)) actions.append(button("접근 중지", event => run(() => changeAccess(entry, false), event.currentTarget)));
            if (entry.account === "revoked") actions.append(button("접근 재개", event => run(() => changeAccess(entry, true), event.currentTarget), true));
          }
          const guide = entry.reviewer_name || reviewers.find(r => r.id === entry.reviewer_id)?.label || "지정됨";
          return [entry.name, [entry.email, entry.mobile].filter(Boolean).join(" · ") || "—",
            entry.reviewer_id ? [guide, ...(entry.co_reviewers || []).map(r=>r.label)].join(" · ") : "추후 지정", badge(entry.account), actions];
        }) : el("p", "검색 조건에 해당하는 실습생이 없습니다.", "pr-muted"));
      }
      const person = select(roster.map(p => [p.id, p.name]), state.link?.person || state.invitee);
      const email = input("email");
      email.maxLength = 254;
      const mobile = input("tel");
      mobile.readOnly = true;
      const emailField = field("실습생 이메일", email);
      const mobileField = field("등록 휴대전화", mobile);
      const reviewer = window.EorapPracticumRoster.reviewerInput(reviewers);
      const reviewerNote = el("p",null,"pr-muted");
      const coFields = el("fieldset",null,"pr-account-controls");
      coFields.append(el("legend","공동 실습지도자 (추가 지정)"));
      const coOptions = layout("pr-grid");
      coFields.append(el("p","주지도자 저장 후 공동 지도자를 선택하세요. 최대 9명이며 동일한 제출물을 열람·검토할 수 있습니다.","pr-muted"),coOptions);
      const coSave = button("공동 지도자 지정 저장",event=>run(async()=>{
        const selected=current();
        if (!selected.reviewer_id || reviewer.value!==selected.reviewer_id) throw new Error("주지도자 변경을 먼저 저장해 주세요.");
        const previous=(selected.co_reviewers||[]).map(r=>r.id).sort();
        const next=[...coOptions.querySelectorAll('input[type="checkbox"]:checked')].map(r=>r.value).sort();
        if(next.length>9)throw new Error("공동 지도자는 최대 9명까지 지정할 수 있습니다.");
        if(JSON.stringify(previous)===JSON.stringify(next)){say("변경된 공동 지도자가 없습니다.");return;}
        if(!window.confirm(selected.name+" 실습생의 공동 지도자 "+next.length+"명을 저장할까요? 기존 제출·검토 기록은 유지됩니다."))return;
        state.changingAccess=true;state.accessRefreshRequired=true;accountFields.disabled=true;rosterBox.inert=true;
        try{
          await rpc(db,"assign_co_reviewers_checked",{p_cohort:cohort.id,p_person:selected.id,p_reviewers:next,p_expected_primary:selected.reviewer_id,p_expected_reviewers:previous});
          state.invitee=selected.id;await fetchBoard();state.accessRefreshRequired=false;
          say(selected.name+" 실습생의 공동 지도자 지정을 저장했습니다.");
        }catch{
          say("공동 지도자 변경 결과를 확인하지 못했습니다. 가입 상태 새로고침으로 최신 배정을 확인하세요.",true);
        }finally{
          state.changingAccess=false;
          if(root.isConnected&&(state.tab==="access"||state.tab==="prepare"))render();
        }
      },event.currentTarget));
      coFields.append(coSave);
      const saveReviewer = button("지도자 지정 저장", event => run(async () => {
        const selected=current();
        const previous=selected.reviewer_id||null;
        const next=reviewer.value||null;
        if(previous===next){say("변경된 지도자 배정이 없습니다.");return;}
        const oldLabel=selected.reviewer_name||reviewers.find(r=>r.id===previous)?.label||(previous?"기존 지정 지도자":"미지정");
        const newLabel=reviewers.find(r=>r.id===next)?.label||"미지정";
        if(!window.confirm(selected.name+" 실습생의 주지도자를 "+oldLabel+" → "+newLabel+"으로 변경할까요? "+(!next&&selected.co_reviewers?.length?"모든 공동 지도자 배정도 해제됩니다. ":"")+"기존 검토 이력은 유지됩니다."))return;
        state.changingAccess=true;
        state.accessRefreshRequired=true;
        accountFields.disabled=true;
        rosterBox.inert=true;
        try{
          await rpc(db,"assign_reviewer_checked",{p_cohort:cohort.id,p_person:selected.id,p_reviewer:next,p_expected_reviewer:previous});
          state.invitee=selected.id;
          await fetchBoard();
          state.accessRefreshRequired=false;
          say(selected.name+" 실습생의 지도자 지정을 저장했습니다.");
        }catch{
          say("지도자 변경 결과를 확인하지 못했습니다. 가입 상태 새로고침으로 최신 배정을 확인하세요.",true);
        }finally{
          state.changingAccess=false;
          if(root.isConnected&&(state.tab==="access"||state.tab==="prepare"))render();
        }
      }, event.currentTarget));
      async function changeAccess(entry, restore) {
        if (!state.board.can_manage || state.changingAccess || state.accessRefreshRequired || state.issuingLink || !["planned", "in_progress"].includes(entry.practice_status)) return;
        if (!window.confirm(entry.name + " 실습생의 접근을 " + (restore ? "재개" : "중지") + "하시겠습니까? 기존 작성 기록과 비밀번호는 유지됩니다.")) return;
        state.changingAccess = true;
        rosterBox.inert = true;
        accountFields.disabled = true;
        try {
          state.accessRefreshRequired = true;
          try {
            await rpc(db, restore ? "restore_access" : "revoke", restore ? { p_cohort: cohort.id, p_person: entry.id } : { p_person: entry.id });
          } catch {
            say("처리 결과를 확인하지 못했습니다. 중복 변경하지 말고 가입 상태 새로고침으로 확인해 주세요.", true);
            return;
          }
          state.invitee = entry.id;
          state.link = null;
          state.rosterStatus = "";
          try { await fetchBoard(); }
          catch { say("변경 응답은 확인했으나 최신 목록을 불러오지 못했습니다. 가입 상태 새로고침으로 확인해 주세요.", true); return; }
          state.accessRefreshRequired = false;
          say(entry.name + (restore ? " 실습생의 접근 중지를 해제했습니다. 미가입 실습생은 가입 메일을 발송해 주세요." : " 실습생의 접근을 중지했습니다."));
        } finally {
          state.changingAccess = false;
          rosterBox.inert = false;
          accountFields.disabled = false;
          if (root.isConnected && state.tab === "access") render();
        }
      }
      const disable = button("접근 중지", event => run(() => changeAccess(current(), false), event.currentTarget));
      const enable = button("접근 재개", event => run(() => changeAccess(current(), true), event.currentTarget), true);
      const linkResult = layout("pr-note");
      linkResult.id = "pr-account-link";
      linkResult.tabIndex = -1;
      const accountFields = el("fieldset", null, "pr-account-controls");
      const current = () => roster.find(p => p.id === person.value);
      const canInvite = entry => ["planned", "in_progress"].includes(entry.practice_status) && !["active", "revoked"].includes(entry.account);
      function sync() {
        const selected = current();
        email.value = selected.email || "";
        mobile.value = selected.mobile || "";
        emailField.hidden = false;
        mobileField.hidden = !selected.mobile;
        emailField.style.display = emailField.hidden ? "none" : "";
        mobileField.style.display = mobileField.hidden ? "none" : "";
        email.required = canInvite(selected);
        email.readOnly = ["active", "revoked"].includes(selected.account) && !!selected.email;
        for(const option of [...reviewer.options])if(option.dataset.currentOnly==="true")option.remove();
        if(selected.reviewer_id&&!reviewers.some(item=>item.id===selected.reviewer_id)){
          const option=el("option",(selected.reviewer_name||"기존 지도자")+" (현재 선택 목록 외)");
          option.value=selected.reviewer_id;option.dataset.currentOnly="true";reviewer.append(option);
        }
        reviewer.value=selected.reviewer_id||"";
        coFields.hidden = !state.board.multi_reviewer_enabled || !selected.reviewer_id || selected.account==="unlinked";
        coFields.style.display = coFields.hidden ? "none" : "";
        coOptions.replaceChildren();
        if(!coFields.hidden){
          const saved=selected.co_reviewers||[];
          const all=new Map([...reviewers,...saved.filter(r=>!reviewers.some(x=>x.id===r.id)).map(r=>({...r,label:r.label+" (현재 선택 목록 외)"}))].map(r=>[r.id,r]));
          for(const guide of all.values()){
            if(guide.id===selected.reviewer_id)continue;
            const check=input("checkbox");check.value=guide.id;check.checked=saved.some(r=>r.id===guide.id);
            const label=el("label",null,"pr-row"); label.append(check,el("span",guide.label));coOptions.append(label);
          }
          if(!coOptions.children.length)coOptions.append(el("p","추가 선택 가능한 활성 지도자가 없습니다.","pr-muted"));
        }
        reviewerNote.textContent=reviewers.length?"주지도자를 변경하면 새 지도자가 기존 제출물을 검토할 수 있습니다. 주지도자를 미지정으로 변경하면 모든 공동 지도자 배정도 해제됩니다.":"선택 가능한 활성 지도자가 없습니다. 직원 계정의 승인·기관·역할을 확인하세요.";
        saveReviewer.hidden = selected.account === "unlinked";
        submit.hidden = !canInvite(selected);
        submit.style.display = submit.hidden ? "none" : "";
        submit.disabled = submit.hidden;
        reset.hidden = selected.account !== "active";
        reset.style.display = reset.hidden ? "none" : "";
        reset.disabled = reset.hidden;
        email.disabled = submit.hidden;
        disable.hidden = !["planned", "in_progress"].includes(selected.practice_status) || !["active", "invited", "registered"].includes(selected.account);
        enable.hidden = !["planned", "in_progress"].includes(selected.practice_status) || selected.account !== "revoked";
        linkResult.hidden = state.link?.person !== selected.id;
        if (linkResult.hidden) linkResult.replaceChildren();
      }
      function choose(selected) {
        person.value = selected.id;
        state.invitee = selected.id;
        state.link = null;
        sync();
      }
      person.addEventListener("change", () => {
        choose(current());
        say("");
      });

      const invite = () => issueLink({ action: "send_invite", email: email.value.trim(), reviewerId: reviewer.value || null });
      const resetPassword = () => issueLink({ action: "reset", cohortId: cohort.id });
      async function quickIssue(selected) {
        if (state.issuingLink || state.changingAccess || state.accessRefreshRequired) return;
        choose(selected);
        if (selected.account === "active") return resetPassword();
        if (!email.value.trim()) {
          email.focus();
          say("가입 메일을 보내려면 수신 이메일을 입력해 주세요.");
          return;
        }
        if (!canInvite(selected)) return;
        if (form.reportValidity()) return invite();
      }

      async function issueLink(payload) {
        if (state.issuingLink || state.changingAccess || state.accessRefreshRequired) return;
        const selected = current();
        if (payload.action === "reset" ? selected.account !== "active" : !canInvite(selected)) return;
        if (payload.action === "send_invite" && !window.confirm(selected.name + " 실습생의 " + payload.email + " 주소로 가입 메일을 보내시겠습니까?")) return;
        state.issuingLink = true;
        state.invitee = selected.id;
        state.link = null;
        accountFields.disabled = true;
        rosterBox.inert = true;
        linkResult.hidden = true;
        linkResult.replaceChildren();
        say(selected.name + (payload.action === "send_invite" ? " 실습생의 가입 메일 발송을 요청하고 있습니다." : " 실습생의 개별 링크를 발급하고 있습니다."));
        try {
          const { data, error } = await db.functions.invoke("practicum-invite", {
            body: { personId: selected.id, ...payload }
          });
          if (error) {
            const details = await error.context?.json?.().catch(() => null);
            throw new Error(details?.error || "계정 링크를 발급하지 못했습니다. 다시 시도해 주세요.");
          }
          if (payload.action === "send_invite") {
            if (data?.sent !== true) throw new Error("가입 메일 발송 결과를 확인하지 못했습니다. 중복 발송 전에 상태를 확인해 주세요.");
            try { await fetchBoard(); } catch { say("발송 요청은 완료됐습니다. 가입 상태 새로고침으로 목록을 확인해 주세요."); return; }
            if (root.isConnected) { render(); say(selected.name + " 실습생의 가입 메일 발송을 요청했습니다. 실제 수신 여부는 별도로 확인해 주세요."); }
            return;
          }
          const url = new URL(data.url);
          if (url.origin !== location.origin || url.pathname !== new URL("./trainee.html", location.href).pathname)
            throw new Error("실습생 링크 주소를 확인해 주세요.");
          if (!form.isConnected) return;
          const issued = { person: selected.id, url: url.href, setup: data.setup === true, reset: data.reset === true };
          state.link = issued;
          let refreshed = true;
          try { await fetchBoard(); }
          catch {
            refreshed = false;
            if (form.isConnected) render();
          }
          if (state.link === issued && root.isConnected) {
            body.querySelector("#pr-account-link")?.focus();
            say(selected.name + (issued.reset ? " 실습생의 비밀번호 재설정 링크를 발급했습니다." : " 실습생의 가입 링크를 발급했습니다.") +
              (refreshed ? "" : " 최신 가입 상태는 화면을 다시 열어 확인해 주세요."));
          }
        } finally {
          state.issuingLink = false;
          accountFields.disabled = false;
          rosterBox.inert = false;
        }
      }

      const { form, submit } = formSubmit("가입 메일 발송", control => run(invite, control));
      const reset = button("비밀번호 초기화", event => run(resetPassword, event.currentTarget), true);
      sync();
      drawRoster();
      if (!linkResult.hidden) {
        const issued = state.link;
        const name = current().name;
        const link = input("text", issued.url);
        link.readOnly = true;
        const title = issued.reset ? "비밀번호 재설정" : "어랍쇼 가입";
        const needsPassword = issued.reset || issued.setup;
        const instructions = el("textarea");
        instructions.readOnly = true;
        instructions.rows = 6;
        instructions.value = [
          name + " 실습생님, " + title + " 안내입니다.",
          "아래 개별 링크를 열어 주세요.", issued.url,
          needsPassword
            ? "개별 링크에서 새 비밀번호를 10자 이상으로 설정해 주세요. 공통 초기 비밀번호는 필요하지 않습니다."
            : "등록한 이메일 또는 휴대전화 번호로 로그인해 주세요.",
          ...(needsPassword ? ["설정 후에는 등록한 이메일 또는 휴대전화 번호와 새 비밀번호로 로그인해 주세요."] : [])
        ].join("\n");
        const instructionsField = field("복사할 안내문", instructions);
        instructionsField.hidden = true;
        function copy(label, control) {
          return button(label, event => run(async () => {
            try {
              await navigator.clipboard.writeText(control.value);
              say("클립보드에 복사했습니다.");
            } catch {
              if (control === instructions) instructionsField.hidden = false;
              control.focus();
              control.select();
              say("선택된 내용을 복사해 주세요.");
            }
          }, event.currentTarget));
        }
        if (needsPassword)
          linkResult.append(el("p", name + " 실습생에게 개별 링크를 안전하게 전달하세요. 공통 초기 비밀번호는 필요하지 않습니다."));
        if (issued.reset)
          linkResult.append(el("p", "실습생이 새 비밀번호를 저장하면 기존 비밀번호가 교체됩니다.", "pr-muted"));
        linkResult.append(field(issued.reset ? "비밀번호 재설정 링크" : "개별 가입 링크", link),
          layout("pr-row", copy("링크 복사", link), copy("안내문 복사", instructions)), instructionsField);
      }
      accountFields.disabled = state.changingAccess || state.accessRefreshRequired;
      accountFields.append(layout("pr-grid", field("실습생 선택", person), emailField, mobileField, field("실습지도자", reviewer)),
        reviewerNote,layout("pr-row", submit, reset, saveReviewer, disable, enable),coFields);
      form.append(accountFields, linkResult);
      content.append(bulkReviewers(roster,reviewers),form, accountGuide());
      return content;
    }

    function calendar() {
      const { days, diary_deadline: deadline } = state.board;
      const dates = el("textarea");
      dates.required = true;
      dates.placeholder = "YYYY-MM-DD";
      dates.value = state.calendarDates;
      const delay = input("number", String(deadline.delay_days));
      delay.required = true;
      delay.min = "0";
      delay.step = "1";
      const time = input("time", deadline.cutoff.slice(0, 5));
      time.required = true;

      const toDates = () => [...new Set(dates.value.trim().split(/[\s,]+/).filter(Boolean))];
      const saveDates = (cancel, control) => run(async () => {
        const listed = toDates();
        if (!listed.length || listed.length > 150 || listed.some(value => !/^\d{4}-\d{2}-\d{2}$/.test(value)))
          throw new Error("실습일을 YYYY-MM-DD 형식으로 최대 150개까지 입력해 주세요.");
        await rpc(db, "set_days", { p_cohort: cohort.id, p_dates: listed, p_time: null, p_cancel: cancel });
        state.calendarDates = "";
        await fetchBoard();
        say(cancel ? "선택한 실습일을 취소했습니다." : "실습일을 저장했습니다. 각 날짜에 이 차수의 일지 마감 기준을 적용했습니다.");
      }, control);
      const { form: dateForm, submit: dateSubmit } = formSubmit("실습일 저장", control => saveDates(false, control));

      function fillDates(firstWeekday, lastWeekday) {
        const first = new Date(cohort.start_date + "T00:00:00Z");
        const last = new Date(cohort.end_date + "T00:00:00Z");
        if (!Number.isFinite(first.valueOf()) || !Number.isFinite(last.valueOf()) || first > last) {
          say("차수의 시작일과 종료일을 확인하거나 실습일을 직접 입력해 주세요.", true);
          return;
        }
        const values = [];
        for (const day = first; day <= last && values.length <= 150; day.setUTCDate(day.getUTCDate() + 1)) {
          const weekday = day.getUTCDay();
          if (weekday >= firstWeekday && weekday <= lastWeekday) values.push(day.toISOString().slice(0, 10));
        }
        if (values.length > 150) {
          say("실습일이 150개를 넘습니다. 기간을 나눠 날짜를 입력해 주세요.", true);
          return;
        }
        dates.value = state.calendarDates = values.join("\n");
        say(values.length
          ? "실습일 " + values.length + "개를 채웠습니다. 실제 휴무일을 목록에서 조정한 뒤 저장해 주세요."
          : "차수 기간에 선택한 요일의 날짜가 없습니다.");
      }
      dates.addEventListener("input", () => { state.calendarDates = dates.value; });
      const fill = layout("pr-row", button("화~토요일 날짜 채우기", () => fillDates(2, 6)),
        button("월~금요일 날짜 채우기", () => fillDates(1, 5)));
      fill.hidden = !cohort.start_date || !cohort.end_date;
      dateForm.append(fill, field("실습 날짜 (한 줄에 하나)", dates),
        layout("pr-row", dateSubmit, button("입력한 실습일 취소", event => saveDates(true, event.currentTarget))));

      const { form: deadlineForm, submit: deadlineSubmit } = formSubmit("마감 기준 저장", control => run(async () => {
        const delayDays = delay.valueAsNumber;
        if (!Number.isInteger(delayDays) || delayDays < 0 || !time.value)
          throw new Error("마감 일수와 시각을 입력해 주세요. 당일 마감은 0일입니다.");
        await rpc(db, "set_diary_deadline", { p_cohort: cohort.id, p_delay_days: delayDays, p_cutoff: time.value });
        await fetchBoard();
        say("일지 마감 기준을 저장했습니다. 이 차수에 등록된 실습일의 마감이 갱신됐습니다.");
      }, control));
      deadlineForm.append(layout("pr-grid", field("실습일로부터 며칠 뒤", delay),
        field("일지 마감 시각 (한국시간)", time)), button("기관 마감 기본값 불러오기",event=>run(async()=>{
        const data=await ui.operationDefaults(db,cohort);if(!data.settings)throw Error("저장된 기관 공통 기준이 없습니다.");
        if(!delay.isConnected)return;delay.value=data.settings.delay_days;time.value=data.settings.cutoff;say("기관 기준을 입력했습니다. 확인 후 마감 기준 저장을 선택하세요.");
      },event.currentTarget)),deadlineSubmit);

      const plan = plannedPractice(days, cohort.target_hours * 60);
      const dayNote = "저장된 실습일 " + plan.days + "일 · 적용 목표 " + formatMinutes(plan.targetMinutes)
        + " · 하루 최대 8시간 기준 필요 " + plan.requiredDays + "일";
      const capacityNote = "하루 최대 인정시간 기준 예상 상한: " + formatMinutes(plan.capacityMinutes);
      const capacityStatus = plan.missingDays || plan.missingMinutes
        ? "현재 일정으로는 적용 기준 충족이 어렵습니다. 최소 " + plan.missingDays + "일 추가 · 시간 상한 " + formatMinutes(plan.missingMinutes) + " 부족"
        : "등록된 일수의 시간 상한은 적용 기준을 충족합니다. 실제 인정시간은 별도로 확인해야 합니다.";
      const schedule = panel(el("h3", "실습일 등록"),
        el("p", "센터 운영일인 화~토요일을 기준으로 채우거나, 실제 일정을 직접 입력할 수 있습니다.", "pr-muted"),
        el("p", dayNote, "pr-note"),
        el("p", capacityNote, "pr-muted"),
        el("p", capacityStatus, plan.missingDays || plan.missingMinutes ? "pr-alert" : "pr-note"),
        el("p", "일정 상한은 이수 판정이 아닙니다. 휴게시간을 제외한 실제 실습시간과 지도자 검토를 확인해 주세요.", "pr-muted"),
        dateForm);
      const settings = panel(el("h3", "일지 마감 기준"),
        el("p", "기본은 실습일 7일 뒤 오후 6시입니다. 0일은 실습일 당일을 뜻합니다. 기준을 바꾸면 이 차수에 등록된 실습일에도 적용됩니다.", "pr-muted"),
        deadlineForm);
      const content = layout("", schedule, settings);
      if (days.length) {
        const detail = el("details", null, "pr-detail");
        detail.append(el("summary", "등록한 실습일 " + days.length + "개"),
          table(["실습일", "일지 마감", "상태", "관리"], days, day => [day.day, dateLabel(day.due_at), day.cancelled ? "취소" : "등록",
            button(day.cancelled?"복원":"취소",event=>run(async()=>{
              if(!window.confirm(day.day+" 실습일을 "+(day.cancelled?"복원":"취소")+"하시겠습니까?"))return;
              await rpc(db,"set_days",{p_cohort:cohort.id,p_dates:[day.day],p_time:null,p_cancel:!day.cancelled});
              await fetchBoard();say(day.cancelled?"실습일을 복원했습니다.":"실습일을 취소했습니다.");
            },event.currentTarget))]));
        content.append(panel(detail));
      }
      return content;
    }

    function reports() {
      const { roster, templates, today, assignments, report_catalog: catalog } = state.board;
      const content = panel(el("h3", "보고서 양식과 제출기한"));
      const editor = layout("");
      const apply = (action, row, values = {}) => run(async () => {
        await rpc(db, "report_manage", {
          p_cohort: cohort.id, p_action: action, p_family: row?.family ?? null,
          p_expected: row?.revision ?? null, p_title: values.title ?? null,
          p_fields: values.fields ?? null, p_position: values.position ?? null
        });
        await fetchBoard();
        say("기관 보고서 양식을 저장했습니다.");
      }, values.control);
      function preview(row) {
        const sample = panel(el("h4", row.title), el("p", "양식 미리보기 · 실습생 입력 항목", "pr-muted"));
        row.fields.forEach(f => {
          const area = el("textarea");
          area.readOnly = true; area.rows = 3;
          sample.append(field(f.label + (f.required ? " (필수)" : " (선택)"), area));
        });
        sample.append(button("닫기", () => editor.replaceChildren()));
        editor.replaceChildren(sample); editor.scrollIntoView?.({ block: "nearest" });
      }
      function edit(row) {
        const title = input("text", row?.title || "");
        title.required = true; title.maxLength = 120;
        const fieldRows = layout("");
        const entries = [];
        let counter = 0;
        function addField(data) {
          if (entries.length >= 20) return;
          const name = input("text", data?.label || "");
          name.required = true; name.maxLength = 120;
          const required = input("checkbox");
          required.checked = data?.required ?? true;
          let key = data?.key;
          if (!key) { do { key = "field_" + (++counter); } while (entries.some(e => e.key === key)); }
          const entry = { key, name, required };
          const line = layout("pr-grid", field("작성 항목", name), field("필수 작성", required),
            button("항목 삭제", () => { if (entries.length > 1) { entries.splice(entries.indexOf(entry),1); line.remove(); } }));
          entries.push(entry); fieldRows.append(line);
        }
        (row?.fields?.length ? row.fields : [null]).forEach(addField);
        const { form, submit } = formSubmit("양식 저장", control => apply(row ? "edit" : "add", row, {
          title: title.value.trim(), fields: entries.map(e => ({key:e.key,label:e.name.value.trim(),required:e.required.checked})), control
        }));
        form.append(field("보고서 제목", title), fieldRows, layout("pr-actions",
          button("작성 항목 추가", () => addField()), submit, button("취소", () => editor.replaceChildren())));
        editor.replaceChildren(panel(el("h4", row ? "보고서 양식 수정" : "보고서 양식 추가"),
          el("p", "기존 작성 문서는 원래 양식을 유지합니다. 미작성 배정은 새 양식을 선택하여 다시 저장할 수 있습니다.", "pr-muted"), form));
        title.focus();
      }
      if (Array.isArray(catalog)) {
        const list = panel(el("h4", "기관별 보고서 양식 관리"),
          el("p", "기관 공통 설정입니다. 제외한 양식은 신규 배정 목록에서 숨겨집니다. 이미 배정한 보고서는 아래 배정 내역에서 별도로 관리합니다.", "pr-muted"),
          button("보고서 양식 추가", () => edit(null), true));
        if (catalog.length) list.append(table(["순서", "양식", "상태", "관리"], catalog, row => {
          const order = input("number", String(row.sort_order));
          order.min = "1"; order.max = "10000"; order.step = "1";
          order.setAttribute("aria-label", row.title + " 표시 순서");
          return [layout("pr-actions", order, button("순서 저장", event => {
            if (order.checkValidity() && order.value) apply("reorder",row,{position:Number(order.value),control:event.currentTarget});
          })), row.title, row.enabled ? "사용" : "제외",
          layout("pr-actions", button("미리보기", () => preview(row)), button("수정", () => edit(row)),
            ...(row.enabled ? [button("제외", event => {
              if (window.confirm("신규 배정에서 이 양식을 제외할까요? 기존 배정은 유지됩니다.")) apply("exclude",row,{control:event.currentTarget});
            })] : []),
            ...(row.is_default || !row.enabled ? [button(row.is_default ? "기본 양식 복원" : "사용 복원", event => {
              if (window.confirm("양식을 복원할까요? 기존 작성 문서는 변경되지 않습니다.")) apply("restore",row,{control:event.currentTarget});
            })] : []))];
        }));
        list.append(editor); content.append(list);
      } else content.append(el("p", "기관별 양식 관리 기능을 사용할 수 없습니다. 운영 DB 연결을 확인해 주세요.", "pr-note"));
      const person = select([["", "차수 전체"], ...roster.map(p => [p.id, p.name])]);
      const type = select(templates.map(t => [t.code, t.title]));
      const due = input("datetime-local", (cohort.end_date || today) + "T18:00");
      due.required = true;
      const instructions = el("textarea");
      instructions.maxLength = 2000;
      const { form, submit } = formSubmit("제출할 보고서 설정 저장", control => run(async () => {
        await rpc(db, "assign", {
          p_cohort: cohort.id, p_template: type.value, p_person: person.value || null,
          p_due: due.value + "+09:00", p_note: instructions.value
        });
        await fetchBoard();
        say("제출할 보고서 설정을 저장했습니다.");
      }, control));
      submit.disabled = !templates.length;
      form.append(layout("pr-grid", field("제출 대상", person), field("보고서 양식", type), field("제출기한 (한국시간)", due)),
        field("작성 안내", instructions), submit);
      const assignmentEditor = layout("");
      function editAssignment(row, excluded = row.excluded) {
        const date = input("datetime-local", new Date(new Date(row.due_at).getTime()+9*3600000).toISOString().slice(0,16));
        date.required = true;
        const note = el("textarea"); note.value = row.instructions || ""; note.maxLength = 2000;
        const { form, submit } = formSubmit(excluded ? "배정 제외 저장" : "제출기한·작성 안내 저장", control => run(async () => {
          await rpc(db,"report_assignment_edit",{
            p_cohort:cohort.id,p_assignment:row.assignment_id,p_due:date.value+"+09:00",p_note:note.value,
            p_excluded:excluded,p_expected_due:row.due_at,p_expected_note:row.instructions,p_expected_excluded:row.excluded
          });
          await fetchBoard(); say("보고서 배정 설정을 저장했습니다.");
        },control));
        form.append(field("제출기한 (한국시간)",date),field("작성 안내",note),layout("pr-actions",submit,button("취소",()=>assignmentEditor.replaceChildren())));
        assignmentEditor.replaceChildren(panel(el("h4",row.title+" · "+(row.individual?row.person_name:"차수 전체")),form));
        date.focus();
      }
      const assignmentPanel = panel(el("h4", "보고서 배정 및 제출기한"),
        el("p", "차수 전체 또는 개인에게 배정합니다. 작성 기록이 있는 배정은 제외할 수 없으며, 제출기한은 변경할 수 있습니다.", "pr-muted"), form);
      if (assignments.length) assignmentPanel.append(table(["배정 대상", "보고서", "제출기한", "상태", "관리"], assignments, report =>
        [report.individual ? report.person_name : "차수 전체", report.title, dateLabel(report.due_at), report.excluded ? "제외" : report.has_work ? "작성 기록 있음" : "배정",
          Array.isArray(catalog) ? layout("pr-actions",
            button("기한 수정", () => editAssignment(report)),
            ...(report.excluded ? [button("배정 복원",()=>editAssignment(report,false))] : !report.has_work ? [button("배정 제외",()=>editAssignment(report,true))] : [])) : "—"]));
      assignmentPanel.append(assignmentEditor,bulkDue(assignments)); content.append(assignmentPanel);
      return content;
    }

    body.append(el("p", "일지·보고서 제출 내역을 불러오고 있습니다.", "pr-muted"));
    run(async () => {
      try {
        await fetchBoard();
        if (initialTask && root.isConnected) heading.focus();
      } catch (error) {
        body.replaceChildren(button("다시 불러오기", event => run(fetchBoard, event.currentTarget)));
        throw error;
      }
    });
  }
  window.EorapPracticumReview = { mount, create };
})();


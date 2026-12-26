/* 어랍쇼 공동운영: 인증은 Supabase Auth, 인가와 기록은 DB RLS가 수행한다. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const cfg = window.EORAPSHOW_CONFIG || {};
  const roles = {
    super_admin:"최고관리자", foundation_admin:"재단관리자",
    institution_admin:"기관관리자", instructor:"실습지도자", viewer:"조회자"
  };
  const statuses = { pending:"승인대기", active:"활성", rejected:"거절" };
  const personRoles = { trainee:"실습생", instructor:"실습지도자", staff:"운영 담당자" };
  const personStatuses = { planned:"예정", in_progress:"진행 중", completed:"수료", withdrawn:"중단·보관" };
  const instructorTypes = {
    practice_lead:"실습총괄", manager:"관리자", program_staff:"사업담당자", admin_staff:"행정담당자",
    specialist:"전문분야 담당자", hr_staff:"인사·채용 담당자", practice_supervisor:"실습지도자", external_expert:"외부전문가"
  };
  const responsibilityLabels = { lead:"주담당", co:"공동담당", support:"지원" };
  const splitList = value => String(value||"").split(",").map(x=>x.trim()).filter(Boolean);
  const joinList = value => Array.isArray(value)?value.join(", "):"";
  const careerText = months => {
    const m=Number(months||0), y=Math.floor(m/12), r=m%12;
    return (y?y+"년 ":"")+(r?r+"개월":(!y?"0개월":""));
  };
  const metricLabels = {
    participants:"참여인원(명)",days:"실습 운영일수(일)",hours:"누적 실습시간(인시)",
    education:"교육 운영횟수(회)",projects:"프로젝트 운영건수(건)",completions:"수료인원(명)"
  };
  const state = {
    db:null,user:null,profile:null,institutions:[],cohorts:[],rows:[],manualEditor:false,manualChapterId:null,
    tab:"summary",filter:"all",todayTask:null,month:new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Seoul"}).slice(0,7)
  };
  function show(id){ for (const key of ["setup","login","pending","app","observer","access-check"]) $(key).classList.toggle("hidden",key!==id); }
  function message(value,error=false){
    const box=$("message"); box.textContent=value; box.classList.toggle("error",error);
    box.classList.toggle("hidden",!value);
  }
  function el(tag,text,cls){const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text);if(cls)x.className=cls;return x;}
  function button(label,fn,cls="btn"){const b=el("button",label,cls);b.type="button";b.addEventListener("click",fn);return b;}
  function line(label,value){const p=el("p");p.append(el("strong",label+" "),document.createTextNode(String(value??"—")));return p;}
  function option(value,label,selected){const o=el("option",label);o.value=value;o.selected=selected;return o;}
  function field(label,type,value,name,required=true){
    const wrap=el("label",undefined,"field"),title=el("span",label),input=el(type==="textarea"?"textarea":"input");
    if(type!=="textarea")input.type=type;
    input.name=name;input.value=value??"";input.required=required;
    wrap.append(title,input);return wrap;
  }
  function selectField(label,name,values,current){
    const wrap=el("label",undefined,"field"),select=el("select");select.name=name;
    for(const [value,text] of values)select.append(option(value,text,current===value));
    wrap.append(el("span",label),select);return wrap;
  }
  function formValue(form,name){return form.elements.namedItem(name)?.value??"";}
  function centerName(id){return state.institutions.find(c=>c.id===id)?.name||id||"전체기관";}
  function isGlobal(){return ["super_admin","foundation_admin"].includes(state.profile?.role);}
  function canEdit(){return ["super_admin","foundation_admin","institution_admin","instructor"].includes(state.profile?.role);}
  function canManage(){return ["super_admin","foundation_admin","institution_admin"].includes(state.profile?.role);}
  function canSeeAudit(){return canManage();}
  function centerChoices(includeAll=false){
    const list=state.institutions.filter(c=>c.id!=="foundation"&&c.is_active);
    return (includeAll?[["all","전체 기관"]]:[]).concat(list.map(c=>[c.id,c.name]));
  }
  function scoped(query){
    return state.filter==="all"?query:query.eq("institution_id",state.filter);
  }
  function monthValue(){return state.month+"-01";}
  let staffRecoveryActive=false;
  async function loadProfile(){
    if(staffRecoveryActive)return;
    const result=await state.db.auth.getUser();
    if(staffRecoveryActive)return;
    if(result.error||!result.data.user){
      state.user=null;state.profile=null;$("logout").classList.add("hidden");$("identity").textContent="";
      show("login");return;
    }
    state.user=result.data.user;
    const profile=await state.db.from("staff_profiles")
      .select("user_id,email,display_name,role,institution_id,status")
      .eq("user_id",state.user.id).single();
    if(profile.error)throw profile.error;
    state.profile=profile.data;
    $("identity").textContent=(state.profile.display_name||state.profile.email)+" · "+(roles[state.profile.role]||"");
    $("logout").classList.remove("hidden");
    if(state.profile.status!=="active"){
      $("pending-text").textContent=state.profile.status==="rejected"
        ?"접근 요청이 거절되었습니다. 운영자에게 문의해 주세요."
        :"계정이 생성되었으며 관리자 승인을 기다리고 있습니다.";
      $("pending-password").classList.toggle("hidden",state.profile.status!=="pending"||!state.user.email_confirmed_at);
      show("pending");return;
    }
    const centers=await state.db.from("institutions").select("id,name,is_active,sort_order").order("sort_order");
    if(centers.error)throw centers.error;
    state.institutions=centers.data||[];
    const assignment=await state.db.from("manual_editors")
      .select("institution_id").eq("email",state.profile.email)
      .eq("institution_id",state.profile.institution_id).maybeSingle();
    if(assignment.error)throw assignment.error;
    state.manualEditor=isGlobal()||!!assignment.data;
    if(location.hash.startsWith("#manual")){
      state.tab=state.manualEditor?"manual":"summary";
      state.manualChapterId=decodeURIComponent(location.hash.split("=")[1]||"");
    }
    if(location.hash==="#shared"&&canManage())state.tab="shared";
    state.filter=isGlobal()?"all":state.profile.institution_id;
    if(!state.filter)throw Error("소속기관이 지정되지 않았습니다. 관리자가 계정 설정을 확인해야 합니다.");
    if(staffRecoveryActive)return;
    show("app"); buildNavigation(); await load();
  }
  let checkingStaffAccess=false;
  let accessLocked=false;
  function lockStaffAccess(){
    if(!accessLocked){
      accessLocked=true;
      $("identity").textContent="";
      const dialog=$("editor"),form=$("editor-form");
      if(dialog.open)dialog.close();
      form.replaceChildren();form.onsubmit=null;
      $("editor-title").textContent="";
      document.querySelectorAll(".pr-print-only").forEach(node=>node.remove());
    }
    show("access-check");
    message("계정 권한을 확인할 수 없어 관리 화면을 잠갔습니다. 연결 확인 후 다시 시도해 주세요.",true);
  }
  async function checkStaffAccess(){
    const previous=state.profile;
    if(staffRecoveryActive||document.hidden||checkingStaffAccess||!previous||!state.user)return;
    checkingStaffAccess=true;
    try{
      const user=await state.db.auth.getUser();
      if(state.profile!==previous)return;
      if(user.error)throw user.error;
      let next=null;
      if(user.data?.user?.id===previous.user_id){
        const profile=await state.db.from("staff_profiles")
          .select("user_id,role,institution_id,status")
          .eq("user_id",previous.user_id).maybeSingle();
        if(state.profile!==previous)return;
        if(profile.error)throw profile.error;
        next=profile.data;
      }
      if(!next||["user_id","role","institution_id","status"].some(key=>next[key]!==previous[key])){
        // Rebuild from the server's current authorization; never keep the old private view visible.
        show("login");
        $("identity").textContent="";
        $("logout").classList.add("hidden");
        $("content").replaceChildren();
        $("tabs").replaceChildren();
        $("role-info").textContent="";
        const dialog=$("editor"),form=$("editor-form");
        if(dialog.open)dialog.close();
        form.replaceChildren();form.onsubmit=null;
        $("editor-title").textContent="";
        document.querySelectorAll(".pr-print-only").forEach(node=>node.remove());
        state.user=null;state.profile=null;
        location.reload();
        return;
      }
      if(accessLocked){
        accessLocked=false;
        $("identity").textContent=(previous.display_name||previous.email)+" · "+(roles[previous.role]||"");
        show(previous.status==="active"?"app":"pending");
        message("계정 권한을 다시 확인했습니다. 진행 중이던 편집은 다시 열어 주세요.");
      }
    }catch{
      if(state.profile===previous)lockStaffAccess();
    }finally{checkingStaffAccess=false;}
  }
  function buildNavigation(){
    $("role-info").textContent=(roles[state.profile.role]||"")+" · "+(isGlobal()?"전체기관":centerName(state.profile.institution_id))+(state.guest?" · 게스트 조회 전용 · 예시 자료":" · 서버 저장");
    const operations=[["summary","홈"],["cohorts","운영"],["people","명단"]];
    if(canManage())operations.push(["shared","공지"]);
    if(canManage())operations.push(["surveys","설문"]);
    if(isGlobal()&&state.profile.status==="active")operations.push(["foundation-overview","현황"]);
    operations.push(["monthly","실적"]);
    const system=[["suggestions","보태기"]];
    if(state.manualEditor)system.push(["manual","매뉴얼 편집"]);
    if(canManage())system.push(["staff","직원 계정 관리"],["trash","휴지통·복원"]);
    if(canSeeAudit())system.push(["audit","변경 기록"]);
    if(state.profile?.role==="super_admin")system.push(["security","계정 보안 점검"]);
    const selectedTab=state.tab==="instructors"?"cohorts":state.tab;
    const menu=$("tabs"),ui=window.EorapPracticum;
    menu.classList.add("bridge-grouped-nav");
    menu.replaceChildren();
    for(const [group,tabs] of [["실습 운영",operations],["시스템 관리",system]]){
      if(!tabs.length)continue;
      const controls=tabs.map(([key,label])=>{
        const b=button(label,async()=>{state.tab=key;await load();});
        b.dataset.bridgeTask=key;b.setAttribute("aria-selected",String(selectedTab===key));
        if(selectedTab===key)b.setAttribute("aria-current","page");
        ui?.decorateMenu?.(b,key);return b;
      });
      if(ui?.menuGroup)menu.append(ui.menuGroup(group,controls));else menu.append(...controls);
    }
    const filter=$("center-filter"); filter.replaceChildren();
    for(const [id,label] of centerChoices(isGlobal())){
      if(!isGlobal()&&id!==state.profile.institution_id)continue;
      filter.append(option(id,label,id===state.filter));
    }
    filter.disabled=!isGlobal();
    filter.value=state.filter;
  }
  async function query(table,cols="*",limit=500){
    let req=scoped(state.db.from(table).select(cols)).limit(limit);
    if(table==="monthly_metrics")req=req.eq("month",monthValue());
    req=req.order(table==="monthly_metrics"?"institution_id":"created_at",{ascending:false});
    const result=await req;if(result.error)throw result.error;return result.data||[];
  }
  async function load(){
    try{
      message("");buildNavigation();const box=$("content");box.replaceChildren();
      $("export").classList.toggle("hidden",!["people","monthly"].includes(state.tab));
      if(state.tab==="foundation-overview"){
        const region=el("div");box.append(region);foundationOverviewView(region);return;
      }
      if(state.tab==="surveys"){const org=state.filter;const cohorts=await query("cohorts","id,name,institution_id,created_at");const institutions=state.institutions.filter(i=>i.is_active&&i.id!=="foundation");if(state.tab==="surveys"&&state.filter===org)box.append(window.BridgeParticipation.staffSurvey(state.db,org,cohorts,institutions));return;}
      if(state.tab==="suggestions"){box.append(window.BridgeParticipation.suggestions(state.db,null,canManage()));return;}
      if(state.tab==="shared"){await sharedPostsView(box);return;}
      if(state.tab==="staff"){await staffView(box);return;}
      if(state.tab==="trash"){await trashView(box);return;}
      if(state.tab==="security"){await securityView(box);return;}
      if(state.tab==="audit"){await auditView(box);return;}
      if(state.tab==="manual"){await manualView(box);return;}
      if(state.tab==="summary"){
        const summary=el("div");
        box.append(summary);
        await summaryView(summary);
        return;
      }
      if(state.tab==="instructors"){await instructorView(box);return;}
      if(state.tab==="people"||state.tab==="cohorts"){
        state.cohorts=await query("cohorts","id,institution_id,year,name,start_date,end_date,target_hours,created_at");
      }
      state.rows=await query(state.tab==="monthly"?"monthly_metrics":state.tab,
        state.tab==="monthly"?"*":"*");
      if(state.tab==="people")peopleView(box);
      if(state.tab==="monthly")monthlyView(box);
      if(state.tab==="cohorts"){
        cohortView(box);
        if(state.profile?.role==="super_admin"&&!(await cleanupDeletedCohortFiles())){
          message("삭제된 차수의 첨부파일 정리가 남아 있습니다. 실습 운영을 다시 열면 정리를 재시도합니다.",true);
        }
      }
    }catch(e){message("자료를 불러오지 못했습니다: "+e.message,true);}
  }
  function noticeSearchView(box){
    const db=state.db, region=el("section",undefined,"card"),form=el("form"),input=el("input"),label=el("label",undefined,"field"),submit=el("button","검색","btn primary"),results=el("div");
    input.type="search";input.placeholder="공지 제목 또는 내용 검색";input.maxLength=200;
    label.append(el("span","검색어"),input);submit.type="submit";
    form.append(label,submit);
    region.append(el("h2","공지 통합 조회"),el("p",isGlobal()?"전체 기관 공지와 기관별 게시 공지를 함께 조회합니다.":"전체 기관 공지와 소속 기관의 게시 공지를 조회합니다.","note"),form,results);
    box.append(region);
    let sequence=0;
    async function search(){
      const request=++sequence;
      results.replaceChildren(el("p","공지를 불러오는 중입니다."));
      try{
        const response=await db.rpc("bridge_notice_search",{p_query:input.value.trim()});
        if(response.error)throw response.error;
        if(request!==sequence||!region.isConnected||state.db!==db)return;
        const rows=response.data||[];
        results.replaceChildren(el("p",rows.length===500?"최근 500건까지 표시합니다. 검색어로 범위를 좁혀 주세요.":rows.length+"건","muted"));
        table(results,["등록 범위","제목","게시일"],rows,row=>{
          const detail=el("details"),summary=el("summary",row.title),body=el("p",row.body||"내용 없음");
          body.style.whiteSpace="pre-wrap";detail.append(summary,body);
          if(row.file_name)detail.append(el("p","첨부: "+row.file_name,"muted"));
          return [row.audience_all?"전체 기관":centerName(row.institution_id),detail,new Date(row.created_at).toLocaleDateString("ko-KR",{timeZone:"Asia/Seoul"})];
        });
      }catch(e){if(request===sequence&&region.isConnected)results.replaceChildren(el("p","공지 조회 실패: "+(e.message||"다시 시도해 주세요."),"error"));}
    }
    form.onsubmit=e=>{e.preventDefault();search();};
    search();
  }
  async function sharedPostsView(box){
    if(!canManage())throw Error("기관관리자 권한이 필요합니다.");
    const org=state.filter,db=state.db;
    noticeSearchView(box);
    const all=org==="all";
    if(all&&!isGlobal())throw Error("전체 기관 공지 관리 권한이 없습니다.");
    box.append(el("h2",all?"전체 기관 공지":"실습생 공유 공지·자료실"),el("p",all?"전체 기관 공지는 게시 상태로 저장하면 모든 기관 실습생에게 표시됩니다. 기관별 공지·자료는 상단에서 기관을 선택해 관리하세요.":"게시 상태인 자료만 해당 기관 실습생 공간에 표시됩니다. 기존 브라우저 자료는 자동 공개하지 않습니다.","note"));
    const result=await db.rpc("practicum_shared_list",{p_org:org,p_person:null});
    if(result.error)throw result.error;
    if(state.tab!=="shared"||state.filter!==org||state.db!==db)return;
    const editor=el("div");
    function edit(row){
      const form=el("form",undefined,"card"), fTitle=field("제목","text",row?.title,"title"), fBody=field("내용","textarea",row?.body,"body",false);
      fTitle.querySelector("input").maxLength=120;fBody.querySelector("textarea").maxLength=10000;
      const kind=selectField("구분","kind",all?[["notice","전체 기관 공지"]]:[["notice","공지"],["resource","자료"]],row?.kind||"notice");
      const published=selectField("공유 상태","published",[["false","비공개"],["true","실습생에게 게시"]],String(row?.published||false));
      const file=el("input");file.type="file";file.accept=".pdf,.png,.jpg,.jpeg,.txt,.hwp,.hwpx";file.name="attachment";
      const fileLabel=el("label",undefined,"field");fileLabel.append(el("span","첨부 (PDF·PNG·JPG·TXT·HWP·HWPX, 최대 2MB)"),file);
      const submit=el("button","저장","btn primary");submit.type="submit";
      form.append(el("h3",row?"게시글 수정":"새 공지·자료 등록"),kind,fTitle,fBody,fileLabel,el("p",row?.file_name?"현재 첨부: "+row.file_name+" (새 파일 선택 시 교체)":"개인정보가 포함된 자료는 게시하지 마세요.","muted"),published,submit,button("취소",()=>editor.replaceChildren()));
      form.onsubmit=async event=>{
        event.preventDefault();submit.disabled=true;
        try{
          if(state.tab!=="shared"||state.filter!==org||state.db!==db)throw Error("기관을 다시 선택해 주세요.");
          let attachment=file.files[0],data=null,type=null;
          if(attachment){
            if(attachment.size>2097152||attachment.size===0)throw Error("첨부파일은 2MB 이하로 선택해 주세요.");
            const ext=attachment.name.split(".").pop().toLowerCase();
            type=({pdf:"application/pdf",png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",txt:"text/plain",hwp:"application/x-hwp",hwpx:"application/hwp+zip"})[ext];
            if(!type)throw Error("지원되는 첨부 형식을 선택해 주세요.");
            data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=reject;reader.readAsDataURL(attachment);});
          }
          if(formValue(form,"published")==="true"&&!window.confirm(all?"모든 기관의 실습생에게 공지를 게시하시겠습니까?":"선택 기관의 실습생에게 게시하시겠습니까?"))return;
          const response=await db.rpc("practicum_shared_save",{p_org:org,p_id:row?.id??null,p_kind:formValue(form,"kind"),p_title:formValue(form,"title"),p_body:formValue(form,"body"),p_published:formValue(form,"published")==="true",p_file_name:attachment?.name??null,p_file_type:type,p_file_data:data,p_expected:row?.updated_at??null});
          if(response.error)throw response.error;
          await load();message("공유 설정을 저장했습니다.");
        }catch(e){message("저장 실패: "+(e.message||"다시 시도해 주세요."),true);}finally{submit.disabled=false;}
      };
      editor.replaceChildren(form);fTitle.querySelector("input").focus();
    }
    box.append(button(all?"전체 기관 공지 등록":"공지·자료 등록",()=>edit(null),"btn primary"),editor);
    table(box,["구분","제목","첨부","공유 상태","관리"],result.data||[],row=>[row.audience_all?"전체 기관 공지":row.kind==="notice"?"공지":"자료",row.title,row.file_name||"—",row.published?"게시 중":"비공개",(()=>{const a=actions(()=>edit(row),"post",row);if(row.file_name)a.append(button("첨부 제거",async()=>{
      if(!window.confirm("첨부만 제거하시겠습니까? 게시글과 이전 첨부의 감사용 원본은 보존됩니다."))return;
      try{const result=await db.rpc("bridge_shared_attachment_remove",{p_org:org,p_id:row.id,p_expected:row.updated_at});if(result.error)throw result.error;await load();message("첨부를 제거했습니다.");}catch(e){message(e.message||"첨부 제거 실패",true);}
    }));return a;})()]);
  }
  function table(box,headers,records,makeCells){
    const wrap=el("div",undefined,"card scroll"),t=el("table"),thead=el("thead"),tr=el("tr"),body=el("tbody");
    for(const h of headers)tr.append(el("th",h));thead.append(tr);
    if(!records.length){const empty=el("tr"),cell=el("td","등록된 자료가 없습니다.");cell.colSpan=headers.length;empty.append(cell);body.append(empty);}
    for(const row of records){
      const item=el("tr");
      for(const value of makeCells(row)){
        const td=el("td");if(value instanceof Node)td.append(value);else td.textContent=String(value??"—");item.append(td);
      } body.append(item);
    }
    t.append(thead,body);wrap.append(t);box.append(wrap);
  }
  const trashKinds={post:"공지·자료",monthly:"월별 실적",instructor:"강의 담당자",career:"담당경력",person:"미연결 명단"};
  async function archiveRecord(kind,row){
    if(!canManage()||accessLocked)return;
    const reason=window.prompt("휴지통으로 이동할 사유를 입력하세요. 원본은 보존됩니다. (250자 이내)");
    if(!reason?.trim())return;
    if(reason.trim().length>250){message("삭제 사유는 250자 이내로 입력하세요.",true);return;}
    if(!window.confirm("선택 항목을 휴지통으로 이동하시겠습니까?"))return;
    try{
      const r=await state.db.rpc("bridge_admin_archive",{p_kind:kind,p_id:row.id,p_reason:reason.trim(),p_expected:row.updated_at});
      if(r.error)throw r.error;
      if($("editor").open)$("editor").close();
      await load();message("휴지통으로 이동했습니다. 휴지통·복원에서 되돌릴 수 있습니다.");
    }catch(e){message(e.message||"처리하지 못했습니다.",true);}
  }
  async function trashView(box){
    if(!canManage())throw Error("관리자 권한이 필요합니다.");
    const org=state.filter,db=state.db;
    box.append(el("h2","휴지통·복원"),el("p","원본을 보존한 상태로 목록에서 제외합니다. 월별 실적은 동일 기관·기준월을 다시 등록하기 전에 복원 후 수정하세요. 공지를 복원하면 삭제 전 게시 상태로 돌아갑니다.","note"));
    const r=await db.rpc("bridge_admin_trash_list",{p_org:org});if(r.error)throw r.error;
    if(!box.isConnected||state.tab!=="trash"||state.filter!==org||state.db!==db)return;
    table(box,["구분","기관","대상","사유","이동 일시","관리"],r.data||[],p=>[
      trashKinds[p.kind]||p.kind,p.global_notice?"전체 기관":centerName(p.institution_id),p.label,p.reason,new Date(p.archived_at).toLocaleString("ko-KR"),
      button("복원",async e=>{
        if(!window.confirm(p.global_notice?"전체 기관 공지를 삭제 전 상태로 복원하시겠습니까?":"삭제 전 상태로 복원하시겠습니까?"))return;
        e.currentTarget.disabled=true;
        try{const result=await db.rpc("bridge_admin_restore",{p_kind:p.kind,p_id:p.id});if(result.error)throw result.error;await load();message("복원했습니다.");}
        catch(ex){message(ex.message||"복원하지 못했습니다.",true);}
        finally{if(e.currentTarget)e.currentTarget.disabled=false;}
      })]);
  }
  function actions(edit,kind=null,row=null){const div=el("div",undefined,"row");div.append(button("수정",edit));if(kind&&row&&canManage())div.append(button("휴지통",()=>archiveRecord(kind,row)));return div;}
  function toolbar(box,title,add,addLabel="등록"){
    const div=el("div",undefined,"toolbar");div.append(el("h2",title));
    if(add&&canEdit())div.append(button(addLabel,add,"btn primary"));
    box.append(div);
  }
  async function todayTasksView(box){
    const kinds=[["missing","출석·퇴근 미기록"],["corrections","출석 기록 수정 요청"],["diaries","일지 검토 대기"]];
    const card=el("section",undefined,"card");
    const body=el("div");
    const institution=state.filter==="all"?null:state.filter;
    card.append(el("h2","오늘 처리할 일"),body);
    box.append(card);
    await refresh();

    async function refresh(){
      body.setAttribute("aria-busy","true");
      body.replaceChildren(el("p","처리할 일을 확인하고 있습니다.","muted"));
      try{
        const tasks=await window.EorapPracticum.rpc(state.db,"today_tasks",{p_institution:institution});
        if(!card.isConnected)return;
        draw(tasks);
      }catch{
        if(card.isConnected)body.replaceChildren(el("p","처리할 일을 불러오지 못했습니다.","muted"),button("다시 불러오기",refresh));
      }finally{
        body.removeAttribute("aria-busy");
      }
    }

    function draw(tasks){
      const counts=el("div",undefined,"stats today-task-counts");
      const results=el("div");
      results.id="today-task-results";
      const actions=new Map();
      for(const [kind,label] of kinds){
        const count=tasks.filter(task=>task.kind===kind).reduce((n,task)=>n+Number(task.total),0);
        const action=button(label,()=>{
          state.todayTask=state.todayTask===kind?null:kind;
          drawResults();
        },"stat bridge-task-stat");
        action.dataset.bridgeTone=({missing:"cyan",corrections:"coral",diaries:"purple"})[kind];
        action.append(el("strong",count+"건"));
        action.setAttribute("aria-controls",results.id);
        actions.set(kind,action);
        counts.append(action);
      }
      body.replaceChildren(counts,results);
      drawResults();

      function drawResults(){
        const kind=state.todayTask;
        for(const [key,action] of actions)action.setAttribute("aria-pressed",String(key===kind));
        results.hidden=!kind;
        results.replaceChildren();
        if(!kind)return;
        const selected=tasks.filter(task=>task.kind===kind);
        if(!selected.length){
          results.append(el("p","해당하는 처리 건이 없습니다.","muted"));
          return;
        }
        const list=el("ul",undefined,"today-task-list");
        list.setAttribute("aria-label",kinds.find(([key])=>key===kind)[1]);
        const diary=kind==="diaries";
        for(const task of selected){
          const item=el("li",undefined,"toolbar");
          const detail=el("div");
          detail.append(el("strong",task.cohort_name),el("p",
            [centerName(task.institution_id),task.day,task.total+"건"].filter(Boolean).join(" · "),"muted"));
          item.append(detail,button(diary?"검토 대기 일지 열기":"출석·퇴근 기록 열기",event=>openTask(task,kind,event.currentTarget)));
          list.append(item);
        }
        results.append(list);
      }
    }

    async function openTask(task,kind,control){
      control.disabled=true;
      try{
        const {data:cohort,error}=await state.db.from("cohorts")
          .select("id,institution_id,year,name,start_date,end_date,target_hours").eq("id",task.cohort_id).single();
        if(!card.isConnected)return;
        if(error)throw error;
        window.EorapPracticumReview.mount({
          db:state.db,box:$("content"),cohort,centers:centerChoices(),onBack:load,backLabel:"운영 홈으로",
          initialTab:kind==="diaries"?"progress":"attendance",initialTask:kind,attendanceDay:task.day
        });
      }catch{
        if(card.isConnected)message("해당 차수를 열지 못했습니다. 운영 홈에서 다시 확인해 주세요.",true);
      }finally{
        control.disabled=false;
      }
    }
  }
  function foundationOverviewView(box){
    if(!isGlobal()||state.profile?.status!=="active"||accessLocked)return;
    const ui=window.EorapPracticum;
    const profile=state.profile, userId=state.user?.id, scope=state.filter;
    const visible=()=>!accessLocked&&box.isConnected&&state.tab==="foundation-overview"&&
      state.profile===profile&&state.user?.id===userId&&state.filter===scope&&isGlobal()&&profile.status==="active";
    const today=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Seoul"});
    const year=field("실습 연도","number",today().slice(0,4),"overview-year");
    year.querySelector("input").min="2000";
    year.querySelector("input").max="2100";
    year.querySelector("input").step="1";
    const result=el("div"),status=el("p","","muted");
    status.setAttribute("role","status");
    const runButton=button("선택 연도 운영현황 조회",async()=>{
      if(!visible())return;
      const selectedYear=Number(year.querySelector("input").value);
      if(!Number.isInteger(selectedYear)||selectedYear<2000||selectedYear>2100){
        status.textContent="조회 연도를 확인해 주세요.";return;
      }
      runButton.disabled=true;year.querySelector("input").disabled=true;
      result.replaceChildren();status.textContent="조회 가능한 차수를 확인하고 있습니다.";
      const date=today(),now=Date.now();
      try{
        const response=await scoped(state.db.from("cohorts").select("id,institution_id,year,name,start_date,end_date,target_hours"))
          .eq("year",selectedYear).order("id").limit(51);
        if(!visible())return;
        if(response.error||!Array.isArray(response.data))throw Error("차수 목록을 확인하지 못했습니다.");
        const cohorts=response.data;
        if(cohorts.length>50){status.textContent="조회 범위가 50개 차수를 초과합니다. 기관을 선택하여 범위를 좁혀 주세요. 집계하지 않았습니다.";return;}
        const entries=[];
        for(const cohort of cohorts){
          if(!visible())return;
          let summary=null;
          try{
            const board=await state.db.rpc("practicum_board",{p_cohort:cohort.id});
            if(!visible())return;
            if(!board.error)summary=ui.aggregateCohort(board.data,cohort,date,now);
          }catch{/* Unavailable is not a zero-valued success. */}
          if(!visible())return;
          entries.push({cohort,summary});
          status.textContent="차수 조회 "+entries.length+" / "+cohorts.length+"건";
        }
        if(!visible())return;
        if(today()!==date){status.textContent="조회 중 기준일이 변경되었습니다. 다시 조회해 주세요.";return;}
        const data=ui.foundationOverview(entries),t=data.totals;
        const pct=(n,d)=>d>0?(n/d*100).toFixed(1)+"%":"—";
        status.textContent=selectedYear+"년 · "+date+" 기준 · 조회 성공 "+t.checked+" / "+t.cohorts+"차수";
        if(data.partial)result.append(el("p","일부 차수를 조회하지 못했습니다. 아래 수치는 조회 성공 차수만의 부분 집계이며 전체 실적이 아닙니다.","error"));
        if(!t.checked){result.append(el("p",t.cohorts?"조회에 성공한 차수가 없습니다.":"선택 연도에 조회 가능한 차수가 없습니다.","muted"));return;}
        const stats=el("div",undefined,"stats");
        for(const [label,value] of [["차수별 실습생 등록",t.learners+"명"],["계정 연결",pct(t.connected,t.learners)],
          ["지도자 배정",pct(t.learners-t.reviewerMissing,t.learners)],["개인별 목표시간 달성률",pct(t.cappedMinutes,t.targetMinutes)],
          ["개인별 부족시간 합계",ui.formatMinutes(t.shortfallMinutes)],["제출 이력 비율",pct(t.submitted,t.expected)],
          ["검토 완료 비율",pct(t.reviewed,t.expected)],["검토대기 / 장기대기",t.pending+" / "+t.longWait+"건"],
          ["시간·일수 수치 기준 도달",t.numericReached+"명"],["확인 필요 실습생",t.needsReview+"명"]]){
          const card=el("div",undefined,"stat");card.append(el("span",label),el("strong",value));stats.append(card);
        }
        result.append(stats);
        table(result,["기관","조회 차수","실습생 등록","계정 연결","지도자 배정","목표시간 달성률","제출 이력","검토 완료","대기 / 장기","확인 필요"],data.institutions,row=>[
          centerName(row.institutionId),row.checked+" / "+row.cohorts,row.checked?row.learners+"명":"—",
          pct(row.connected,row.learners),pct(row.learners-row.reviewerMissing,row.learners),pct(row.cappedMinutes,row.targetMinutes),
          pct(row.submitted,row.expected),pct(row.reviewed,row.expected),row.checked?row.pending+" / "+row.longWait+"건":"—",
          row.checked?row.needsReview+"명":"—"]);
        if(data.partial)result.append(el("p","미조회 차수: "+t.unavailable+"건. 권한·연결·응답 기준일을 확인해 다시 조회해 주세요.","muted"));
        const scopeLabel=scope==="all"?"전체 기관":centerName(scope);
        result.append(button("기관별 운영현황 인쇄",()=>{
          if(!visible()||!result.isConnected||!stats.isConnected||today()!==date||
            Number(year.querySelector("input").value)!==selectedYear){
            status.textContent="현재 조회 조건 또는 기준일이 변경되었습니다. 다시 조회해 주세요.";return;
          }
          const sheet=ui.layout("pr-attendance-print",ui.el("h1","기관별 현장실습 운영현황"),
            ui.el("p",selectedYear+"년 · "+scopeLabel+" · "+date+" 기준"),
            ui.el("p","조회 성공 "+t.checked+" / "+t.cohorts+"차수 · 미조회 "+t.unavailable+"차수"),
            ui.el("p",data.partial?"부분 집계 — 조회 성공 차수만 포함하며 전체 실적이 아닙니다.":"현재 조회 범위의 집계입니다."),
            ui.el("p","차수별 등록 건수 기준이며 중복 참여자를 통합한 실인원이 아닙니다. 공식 이수·행정 처리 실적을 의미하지 않습니다."));
          const printTable=el("table",undefined,"pr-table"),thead=el("thead"),header=el("tr"),tbody=el("tbody");
          for(const name of ["기관","조회 차수","등록 인원","계정 연결","목표시간 달성률","검토 완료","확인 필요"]){
            const th=el("th",name);th.scope="col";header.append(th);
          }
          thead.append(header);
          for(const row of data.institutions){
            const tr=el("tr");
            for(const value of [centerName(row.institutionId),row.checked+" / "+row.cohorts,
              row.checked?row.learners+"명":"—",pct(row.connected,row.learners),pct(row.cappedMinutes,row.targetMinutes),
              pct(row.reviewed,row.expected),row.checked?row.needsReview+"명":"—"])tr.append(el("td",value));
            tbody.append(tr);
          }
          printTable.append(thead,tbody);
          sheet.append(ui.el("h2","조회 성공 차수 요약"),
            ui.el("p","등록 "+t.learners+"명 · 지도자 미지정 "+t.reviewerMissing+"명 · 개인별 부족시간 합계 "+ui.formatMinutes(t.shortfallMinutes)),
            ui.el("p","제출 이력 "+pct(t.submitted,t.expected)+" · 검토 완료 "+pct(t.reviewed,t.expected)+" · 검토대기 "+t.pending+"건 / 장기대기 "+t.longWait+"건"),
            printTable,ui.el("p","검토자: ____________________    확인자: ____________________"),
            ui.el("p","기관 운영 참고용 집계자료 · 개인별 명단 및 실제 행정 증빙은 별도 확인"));
          ui.showPrint(ui.layout("pr-print-only",sheet));
        }));
      }catch{
        if(visible())status.textContent="종합 운영현황 조회를 완료하지 못했습니다. 다시 시도해 주세요.";
      }finally{runButton.disabled=false;year.querySelector("input").disabled=false;}
    },"btn primary");
    year.querySelector("input").addEventListener("input",()=>{result.replaceChildren();status.textContent="변경된 연도로 다시 조회해 주세요.";});
    box.append(el("h2","종합 현황"),el("p","현재 기관 필터와 선택 연도를 기준으로 기존 조회 권한 안에서 집계합니다. 실습생 수는 차수별 등록 건수이며 중복 참여자를 통합한 실인원은 아닙니다. 출결정정·공식 행정 마감 증빙은 차수별 화면에서 확인합니다.","muted"),
      year,runButton,status,result);
  }

  async function summaryView(box){
    const tasks=canEdit()&&window.EorapPracticum&&window.EorapPracticumReview?todayTasksView(box):null;
    const [people,metrics,cohorts]=await Promise.all([
      query("people","id,status,role"),query("monthly_metrics","id,participants,hours,completions"),query("cohorts","id"),tasks
    ]);
    if(!box.isConnected)return;
    const stats=el("div",undefined,"stats");
    for(const [label,num,tone] of [
      ["진행 중 실습생",people.filter(p=>p.role==="trainee"&&p.status==="in_progress").length,"blue"],
      ["등록 차수",cohorts.length,"purple"],
      ["기준월 참여인원",metrics.reduce((n,p)=>n+p.participants,0),"coral"],
      ["기준월 누적 실습시간",metrics.reduce((n,p)=>n+Number(p.hours),0),"cyan"]
    ]){const c=el("div",undefined,"stat bridge-task-stat");c.dataset.bridgeTone=tone;c.append(el("span",label),el("strong",num));stats.append(c);}
    box.append(stats);
    const note=el("div",undefined,"card");note.append(el("h2","운영 원칙"),
      line("자료 범위","선택 기관의 승인된 사용자에게만 표시됩니다."),
      line("실적 기준","월별 수치는 기관별 등록값이며 명부에서 자동 합산하지 않습니다."),
      line("삭제 대신 보관","인원 상태를 중단·보관으로 바꿔 이력을 남깁니다."));
    box.append(note);
  }
  async function securityView(box){
    if(state.profile?.role!=="super_admin"||state.profile.status!=="active"){
      box.replaceChildren(el("p","활성 최고관리자 계정만 확인할 수 있습니다.","muted"));return;
    }
    const card=el("section",undefined,"card");
    const status=el("div"),verifyBox=el("div");
    const check=button("현재 MFA 상태 확인",readMfaStatus,"btn primary");
    let challengeEpoch=0;
    const visible=userId=>!accessLocked&&box.isConnected&&state.tab==="security"&&
      state.user?.id===userId&&state.profile?.role==="super_admin"&&state.profile?.status==="active";
    function clearChallenge(){
      challengeEpoch++;
      for(const input of verifyBox.querySelectorAll("input"))input.value="";
      verifyBox.replaceChildren();
    }
    card.append(el("h2","최고관리자 MFA 사전점검"),
      el("p","실제 인증 앱 등록 상태와 현재 세션의 추가 인증 수준을 확인할 수 있습니다."),
      el("p","등록된 인증 앱이 있는 경우에만 선택적으로 추가 인증(AAL2)을 수행합니다. 새 기기 등록·해제 또는 서버 중요 기능의 MFA 강제는 제공하지 않습니다.","muted"),
      check,status,verifyBox);
    box.append(card);
    status.replaceChildren(el("p","상태 확인 버튼을 눌러 조회해 주세요.","muted"));

    async function verifyActiveAdmin(userId){
      if(!visible(userId))return false;
      const current=await state.db.auth.getUser();
      if(current.error)throw Error("인증 정보를 확인할 수 없습니다.");
      if(!current.data?.user?.id||current.data.user.id!==userId){
        clearChallenge();lockStaffAccess();return false;
      }
      const profile=await state.db.from("staff_profiles")
        .select("user_id,role,status").eq("user_id",userId).maybeSingle();
      if(profile.error)throw Error("계정 권한 확인에 실패했습니다.");
      if(!profile.data||profile.data.user_id!==userId||
          profile.data.role!=="super_admin"||profile.data.status!=="active"){
        clearChallenge();lockStaffAccess();return false;
      }
      return visible(userId);
    }

    async function readMfaStatus(){
      if(check.disabled)return;
      clearChallenge();
      check.disabled=true;
      status.replaceChildren(el("p","현재 인증 상태를 확인하고 있습니다.","muted"));
      const expectedUser=state.user?.id;
      try{
        if(!await verifyActiveAdmin(expectedUser))return;
        const [factorsResult,levelResult]=await Promise.all([
          state.db.auth.mfa.listFactors(),
          state.db.auth.mfa.getAuthenticatorAssuranceLevel()
        ]);
        if(factorsResult.error||levelResult.error||
            !Array.isArray(factorsResult.data?.all)||
            !["aal1","aal2"].includes(levelResult.data?.currentLevel)){
          throw Error("MFA 상태 확인을 완료하지 못했습니다.");
        }
        // An authorization change while factors/AAL were in flight must hide stale results.
        if(!await verifyActiveAdmin(expectedUser))return;
        const factors=factorsResult.data.all.filter(f=>
          f.factor_type==="totp"&&f.status==="verified"&&typeof f.id==="string"&&f.id);
        const pending=factorsResult.data.all.filter(f=>
          f.factor_type==="totp"&&f.status==="unverified").length;
        const aal=levelResult.data.currentLevel.toUpperCase();
        const recommendation=factors.length<2?"독립된 예비 인증 앱을 포함해 검증된 기기 2개를 준비해야 합니다.":
          aal!=="AAL2"?"등록 기기는 확인되었으나 현재 세션은 추가 인증을 완료하지 않았습니다.":
          "인증 앱과 현재 세션의 추가 인증 상태를 확인했습니다. 운영 서버 강제 적용 여부와는 별개입니다.";
        status.replaceChildren(line("검증된 인증 앱",factors.length+"개"),line("미완료 등록",pending+"개"),
          line("현재 세션 인증수준",aal),el("p",recommendation),
          el("p","서버 중요 RPC의 MFA 강제: 미적용 · 계정 복구 실증: 미완료","muted"));
        if(factors.length&&aal==="AAL1"){
          status.append(button("등록된 인증 앱으로 추가 인증",()=>startStepUp(factors,expectedUser),"btn primary"));
        }
      }catch{
        if(visible(expectedUser)){
          status.replaceChildren(el("p","MFA 상태를 확인할 수 없습니다. 연결 또는 인증 상태를 점검한 뒤 다시 시도해 주세요.","error"));
        }
      }finally{check.disabled=false;}
    }

    function startStepUp(factors,expectedUser){
      if(!visible(expectedUser)||!factors.length)return;
      clearChallenge();
      const attempt=challengeEpoch;
      const form=el("form");
      const factorChoice=el("select");
      for(let i=0;i<factors.length;i++){
        const choice=el("option","인증 앱 "+(i+1));
        choice.value=String(i);factorChoice.append(choice);
      }
      const factorLabel=el("label",undefined,"field");
      factorLabel.append(el("span","인증 앱 선택"),factorChoice);
      const codeInput=el("input");
      codeInput.type="password";codeInput.inputMode="numeric";
      codeInput.autocomplete="one-time-code";codeInput.maxLength=6;
      codeInput.required=true;codeInput.pattern="[0-9]{6}";
      codeInput.setAttribute("aria-label","인증 앱의 6자리 코드");
      const codeLabel=el("label",undefined,"field");
      codeLabel.append(el("span","인증 앱 6자리 코드"),codeInput);
      const submit=el("button","추가 인증 확인","btn primary");
      submit.type="submit";
      const cancel=button("추가 인증 취소",clearChallenge);
      const controls=el("div",undefined,"row");
      controls.append(submit,cancel);
      const feedback=el("p",undefined,"muted");
      feedback.setAttribute("role","status");
      form.append(el("h3","현재 세션 추가 인증"),factorLabel,codeLabel,controls,feedback);
      verifyBox.replaceChildren(form);
      form.addEventListener("submit",async event=>{
        event.preventDefault();
        if(submit.disabled||!codeInput.checkValidity()||!visible(expectedUser)||attempt!==challengeEpoch)return;
        const selected=factors[Number(factorChoice.value)];
        if(!selected)return;
        const code=codeInput.value;
        codeInput.value="";
        submit.disabled=true;
        feedback.textContent="추가 인증을 확인하고 있습니다.";
        try{
          if(!await verifyActiveAdmin(expectedUser)||attempt!==challengeEpoch)return;
          const [level,fresh]=await Promise.all([
            state.db.auth.mfa.getAuthenticatorAssuranceLevel(),
            state.db.auth.mfa.listFactors()
          ]);
          if(level.error||fresh.error||!Array.isArray(fresh.data?.all))throw Error("MFA 점검 실패");
          if(!fresh.data.all.some(f=>f.id===selected.id&&f.factor_type==="totp"&&f.status==="verified")){
            throw Error("등록된 인증 앱을 확인할 수 없습니다.");
          }
          if(level.data?.currentLevel==="aal2"){
            clearChallenge();await readMfaStatus();return;
          }
          if(level.data?.currentLevel!=="aal1")throw Error("세션 인증상태 점검 실패");
          if(!visible(expectedUser)||attempt!==challengeEpoch)return;
          const challenge=await state.db.auth.mfa.challenge({factorId:selected.id});
          if(challenge.error||!challenge.data?.id)throw Error("추가 인증 요청에 실패했습니다.");
          // Challenge issuance is asynchronous: recheck server role and account before OTP verification.
          if(!await verifyActiveAdmin(expectedUser)||attempt!==challengeEpoch)return;
          const verification=await state.db.auth.mfa.verify({
            factorId:selected.id,challengeId:challenge.data.id,code
          });
          if(verification.error)throw Error("인증 코드를 확인하지 못했습니다.");
          // Verification may complete after role withdrawal. Never announce privileged readiness then.
          if(!await verifyActiveAdmin(expectedUser)||attempt!==challengeEpoch)return;
          const result=await state.db.auth.mfa.getAuthenticatorAssuranceLevel();
          if(result.error||result.data?.currentLevel!=="aal2"){
            throw Error("추가 인증 결과를 확인하지 못했습니다.");
          }
          clearChallenge();
          await readMfaStatus();
          if(visible(expectedUser)){
            status.append(el("p","현재 세션의 추가 인증(AAL2)이 완료되었습니다. 서버 중요 기능의 MFA 강제는 아직 미적용입니다.","muted"));
          }
        }catch{
          if(visible(expectedUser)&&attempt===challengeEpoch)
            feedback.textContent="추가 인증을 완료하지 못했습니다. 인증 앱 코드와 연결 상태를 확인한 뒤 다시 시도해 주세요.";
        }finally{
          codeInput.value="";
          if(visible(expectedUser)&&attempt===challengeEpoch)submit.disabled=false;
        }
      });
      codeInput.focus();
    }
  }
  function peopleView(box){
    toolbar(box,"기관별 명단",()=>openEditor("people"));
    if(state.rows.length===500)box.append(el("p","한 번에 최대 500건을 표시합니다. 기관을 선택해 범위를 좁혀 주세요.","muted"));
    table(box,["기관","차수","이름","구분","상태","기간","관리"],state.rows,p=>{
      const cohort=state.cohorts.find(c=>c.id===p.cohort_id);
      const management=canEdit()?actions(()=>openEditor("people",p),p.cohort_id?null:"person",p):"조회 전용";
      if(canManage()&&!state.guest&&cohort&&p.role==="trainee"&&p.status!=="withdrawn"){
        management.append(button("서약·동의서",async event=>{
          const control=event.currentTarget;control.disabled=true;
          try{
            await import("./bridge-agreement.js?v=1");
            const result=await window.BridgeAgreement.call(state.db,p.id,"admin");
            window.BridgeAgreement.showRecord(result.record);
          }catch(error){window.alert(error.message||"서약·동의서를 불러오지 못했습니다.");}
          finally{control.disabled=false;}
        }));
      }
      if(canManage()&&cohort&&p.role==="trainee"&&p.status!=="withdrawn"&&window.EorapPracticumReview){
        management.append(button("개인 관리",()=>window.EorapPracticumReview.mount({
          db:state.db,box,cohort,onBack:load,centers:centerChoices(),initialTab:"individual",initialLearner:p.id
        })));
      }
      return [centerName(p.institution_id),cohort?cohort.year+" · "+cohort.name:"차수 미지정",
        p.name,personRoles[p.role],personStatuses[p.status],
        (p.start_date||"미정")+" ~ "+(p.end_date||"미정"),management];
    });
  }
  function monthlyView(box){
    const top=el("div",undefined,"toolbar"),month=field("실적 기준월","month",state.month,"month");
    month.querySelector("input").addEventListener("change",async e=>{if(e.target.value){state.month=e.target.value;await load();}});
    top.append(el("h2","월별 실습 실적"),month);
    if(canEdit())top.append(button("실적 등록",()=>openEditor("monthly"),"btn primary"));
    box.append(top);
    table(box,["기관",...Object.values(metricLabels),"관리"],state.rows,p=>
      [centerName(p.institution_id),...Object.keys(metricLabels).map(k=>p[k]),
        canEdit()?actions(()=>openEditor("monthly",p),"monthly",p):"조회 전용"]);
    box.append(el("p","미등록 기관은 0건과 구분됩니다. 기관 간 동일 인원이 있을 수 있어 합계에 중복이 생길 수 있습니다.","muted"));
  }
  function canDeleteCohort(cohort){
    return canManage()&&(isGlobal()||cohort.institution_id===state.profile.institution_id);
  }
  let cohortCleanupTask;
  function cleanupDeletedCohortFiles(){
    if(!cohortCleanupTask){
      const db=state.db;
      async function readBatch(){
        const {data,error}=await db.rpc("practicum_cohort_cleanup_batch");
        if(error||!Array.isArray(data))throw Error("첨부파일 정리 목록을 확인하지 못했습니다.");
        return data;
      }
      cohortCleanupTask=(async()=>{
        let batch=await readBatch();
        while(batch.length){
          const {error}=await db.storage.from("practicum-submissions").remove(batch);
          if(error)throw error;
          const remaining=await readBatch();
          if(remaining.some(path=>batch.includes(path)))return false;
          batch=remaining;
        }
        return true;
      })().catch(()=>false).finally(()=>{cohortCleanupTask=null;});
    }
    return cohortCleanupTask;
  }
  async function deleteCohort(cohort,control){
    if(control.disabled||!canDeleteCohort(cohort))return;
    const label=[centerName(cohort.institution_id),cohort.year+"년",cohort.name].join(" · ");
    const params={p_cohort:cohort.id,p_name:cohort.name};
    let operation="practicum_delete_cohort";
    let details="실습일과 차수별 설정도 함께 삭제됩니다.";
    control.disabled=true;
    try{
      if(state.profile.role==="super_admin"){
        const {data:impact,error}=await state.db.rpc("practicum_cohort_purge_preview",params);
        if(error)throw error;
        if(!impact||typeof impact.people!=="number")throw Error("삭제 범위를 확인하지 못했습니다. 목록을 새로고침해 주세요.");
        details=["함께 영구 삭제되는 자료",
          "명단 "+impact.people+"명 · 계정 연결 "+impact.enrollments+"건",
          "출석 "+impact.attendance+"건 · 출석 수정 요청 "+impact.attendance_requests+"건",
          "일지·보고서 "+impact.work_items+"건 · 첨부파일 "+impact.files+"개",
          "실습일·제출 설정과 일지·보고서 제출 및 검토 이력도 함께 삭제됩니다."].join("\n");
        operation="practicum_purge_cohort";
        params.p_expected_impact=impact;
      }
      if(!window.confirm(label+" 차수를 삭제할까요?\n"+details))return;
      if(operation==="practicum_purge_cohort"){
        const typed=window.prompt("영구 삭제는 되돌릴 수 없습니다. 삭제할 차수명을 정확히 입력해 주세요.\n\n"+cohort.name);
        if(typed===null)return;
        if(typed!==cohort.name){message("차수명이 일치하지 않아 영구 삭제 요청을 취소했습니다.",true);return;}
      }
      message("");
      const {data,error}=await state.db.rpc(operation,params);
      if(error)throw error;
      if(data!==true)throw Error("차수 삭제 결과를 확인할 수 없습니다. 목록을 새로고침해 주세요.");
      if(!state.profile)return;
      await load();
      if($("message").classList.contains("hidden"))message("‘"+cohort.name+"’ 차수를 삭제했습니다.");
    }catch(error){
      if(error.code==="PGRST202"||error.code==="42883"){
        message("차수 삭제 기능을 사용하려면 운영 서버 설정이 필요합니다.",true);
      }else{
        message(/^[가-힣]/.test(error.message||"")?error.message:
          "차수를 삭제하지 못했습니다. 목록을 새로고침해 상태를 확인해 주세요.",true);
      }
    }finally{
      control.disabled=false;
    }
  }
  function cohortView(box){
    const practicum=window.EorapPracticumReview;
    const centers=centerChoices().filter(([id])=>isGlobal()||id===state.profile.institution_id);
    if(canManage()&&practicum){
      const top=el("div",undefined,"toolbar");
      top.append(el("h2","실습 운영"),button("새 실습 만들기",()=>{
        const institution=centers.some(([id])=>id===state.filter)?state.filter:centers[0]?.[0];
        practicum.create({db:state.db,box,centers,institution,onBack:load});
      },"btn primary"));
      box.append(top);
    } else toolbar(box,"실습 운영",()=>openEditor("cohorts"));
    box.lastElementChild.append(button("강의 담당자 관리",async()=>{state.tab="instructors";await load();}));
    table(box,["기관","연도","차수","시작일","종료일","관리"],state.rows,c=>{
      const settings=canEdit()?el("div",undefined,"row"):"조회 전용";
      if(canManage()&&practicum){
        const open=initialTab=>practicum.mount({db:state.db,box,cohort:c,onBack:load,centers,initialTab});
        settings.append(button("준비",()=>open("prepare")),button("실습생",()=>open("individual")),button("마감",()=>open("closeout")),button("복사",()=>open("clone")));
      }
      if(canEdit()&&practicum)settings.append(button("서류검토",()=>{
        practicum.mount({db:state.db,box,cohort:c,onBack:load,centers});
      }));
      if(canEdit())settings.append(button("수정",()=>openEditor("cohorts",c)));
      if(canDeleteCohort(c)){
        const remove=button("삭제",event=>deleteCohort(c,event.currentTarget),"btn danger");
        remove.setAttribute("aria-label",c.name+" 차수 삭제");
        settings.append(remove);
      }
      return [centerName(c.institution_id),c.year,c.name,c.start_date||"—",c.end_date||"—",settings];
    });
  }
  async function staffView(box){
    if(!canManage())return;
    const allowAdd=canInviteStaff();
    toolbar(box,"직원 계정 추가 및 수정",allowAdd?openStaffInvite:null,"직원 계정 추가");
    box.append(el("p","최고관리자와 기관관리자는 업무용 이메일로 직원 초대메일 또는 가입 링크를 발급할 수 있습니다. 기관관리자의 신규 직원은 소속기관의 승인대기 실습지도자로 등록됩니다. 직원이 가입 링크 또는 이메일 인증을 통해 비밀번호를 설정한 뒤 활성으로 승인하세요. 미인증 계정은 인증메일 재발송, 인증 완료 계정은 비밀번호 재설정 메일을 요청할 수 있습니다.","muted"));
    let req=state.db.from("staff_profiles").select("user_id,email,display_name,role,status,institution_id,created_at").order("created_at",{ascending:false}).limit(500);
    if(state.profile.role==="institution_admin")req=req.eq("institution_id",state.profile.institution_id);
    const result=await req;if(result.error)throw result.error;state.rows=result.data||[];
    const owner=state.profile, snapshot=state.rows.slice();
    const [authResult,historyResult]=await Promise.all([state.db.rpc("bridge_staff_email_status"),state.db.rpc("bridge_staff_mail_history")]);
    if(!box.isConnected||state.profile!==owner||accessLocked||state.tab!=="staff")return;
    const verified=new Map((Array.isArray(authResult.data)?authResult.data:[]).map(row=>[row.user_id,row.verified===true]));
    const history=new Map((Array.isArray(historyResult.data)?historyResult.data:[]).map(row=>[row.user_id,row.requested_at]));
    const attempts=new Map();
    let mailBusy=false,mailBlocked=false;
    function mailStatus(p){
      const attempt=attempts.get(p.user_id);
      if(attempt)return attempt;
      if(!history.has(p.user_id))return {tone:"neutral",title:"확인 불가"};
      const at=history.get(p.user_id);
      if(at)return {tone:"success",title:"요청 기록 있음",meta:new Date(at).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})};
      if(verified.get(p.user_id)===true)return {tone:"neutral",title:"기록 없음",meta:"인증 완료"};
      return {tone:"warning",title:"발송 기록 없음"};
    }
    function mailLabel(p){
      const status=mailStatus(p);
      return [status.title,status.meta].filter(Boolean).join(" · ");
    }
    function mailBadge(p){
      const status=mailStatus(p),wrap=el("div",undefined,"staff-mail-status");
      wrap.append(el("span",status.title,"staff-mail-badge staff-mail-"+status.tone));
      if(status.meta)wrap.append(el("small",status.meta,"staff-mail-detail"));
      return wrap;
    }
    const mailControl={
      available:()=>!mailBusy&&!mailBlocked,
      start:()=>{mailBusy=true;},
      finish:(p,action,ok,detail)=>{
        mailBusy=false;
        if(/한도|rate.limit/i.test(detail||""))mailBlocked=true;
        if(ok&&action==="resend")history.set(p.user_id,new Date().toISOString());
        attempts.set(p.user_id,{tone:ok?"success":detail?"failure":"neutral",title:ok?"발송 요청 완료":detail?"발송 요청 실패":"결과 미확인",meta:[action==="recover"?"재설정":"인증",detail,new Date().toLocaleTimeString("ko-KR",{timeZone:"Asia/Seoul"})].filter(Boolean).join(" · ")});
        if(list.isConnected&&state.profile===owner&&!accessLocked)draw();
      }
    };
    const search=field("이름·이메일 검색","search","","staff_search",false);
    const institution=selectField("소속기관","staff_institution",[["","전체 기관"],...centerChoices(),["global","전체기관·미지정"]],state.filter==="all"?"":state.filter);
    if(!isGlobal()){institution.querySelector("select").value=owner.institution_id;institution.querySelector("select").disabled=true;}
    const role=selectField("권한","staff_role",[["","전체 권한"],...Object.entries(roles)],"");
    const status=selectField("승인 상태","staff_status",[["","전체 상태"],...Object.entries(statuses)],"");
    const auth=selectField("이메일 인증","staff_auth",[["","전체 인증 상태"],["yes","인증 완료"],["no","미인증"],["unknown","확인 불가"]],"");
    const controls=el("div",undefined,"toolbar");controls.append(search,institution,role,status,auth);
    const counts=el("p",undefined,"muted"),list=el("div");
    counts.setAttribute("role","status");
    const read=wrap=>wrap.querySelector("input,select").value;
    const selectedRows=()=>snapshot.filter(p=>{
      const term=read(search).trim().normalize().toLowerCase(),org=read(institution),r=read(role),s=read(status),v=read(auth);
      return (!term||[p.display_name,p.email].some(x=>String(x||"").normalize().toLowerCase().includes(term)))&&
        (!org||(org==="global"?!p.institution_id:p.institution_id===org))&&(!r||p.role===r)&&(!s||p.status===s)&&
        (!v||(v==="unknown"?!verified.has(p.user_id):verified.has(p.user_id)&&verified.get(p.user_id)===(v==="yes")));
    });
    const label=p=>verified.has(p.user_id)?verified.get(p.user_id)?"인증 완료":"미인증":"확인 불가";
    function draw(){
      const shown=selectedRows();
      counts.textContent=(mailBlocked?"메일 발송 한도 도달: 추가 요청을 중지했습니다. SMTP 설정 또는 제한 해제 후 다시 조회하세요. · ":"")+"조회 "+shown.length+"명 / "+snapshot.length+"명 · 승인대기 "+shown.filter(p=>p.status==="pending").length+"명 · 미인증 "+shown.filter(p=>verified.get(p.user_id)===false).length+"명";
      list.replaceChildren();
      table(list,["직원 계정","기관","역할","메일 발송 요청","이메일 인증","상태","관리"],shown,p=>
        [p.display_name? p.display_name+" / "+p.email:p.email,centerName(p.institution_id),roles[p.role],mailBadge(p),label(p),statuses[p.status],
        p.user_id===state.user.id?"본인 계정":canModifyStaff(p)?staffActions(p,verified.get(p.user_id),mailControl,history.get(p.user_id)):"수정 권한 없음"]);
    }
    search.querySelector("input").addEventListener("input",draw);
    for(const wrap of [institution,role,status,auth])wrap.querySelector("select").addEventListener("change",draw);
    const reset=button("검색 초기화",()=>{search.querySelector("input").value="";for(const wrap of [role,status,auth])wrap.querySelector("select").value="";institution.querySelector("select").value=isGlobal()?"":owner.institution_id;draw();});
    const exportButton=button("조회 목록 CSV 저장",async event=>{
      if(accessLocked||state.profile!==owner||!list.isConnected)return;
      const rows=selectedRows();if(!rows.length)return;
      if(!window.confirm("현재 조회한 직원 "+rows.length+"명의 이름·업무 이메일·기관·권한·인증 상태를 내부 업무용 CSV로 저장할까요?"))return;
      const control=event.currentTarget;control.disabled=true;
      try{
        const org=read(institution);
        const audit=await state.db.rpc("bridge_staff_export_log",{p_org:org&&org!=="global"?org:null});
        if(audit.error)throw audit.error;
        if(accessLocked||state.profile!==owner||!list.isConnected)return;
        const records=[["성명","이메일","기관","권한","메일 발송 요청","이메일 인증","상태"],...rows.map(p=>[p.display_name,p.email,centerName(p.institution_id),roles[p.role],mailLabel(p),label(p),statuses[p.status]])];
        const url=URL.createObjectURL(new Blob(["\ufeff"+records.map(r=>r.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
        const link=el("a");link.href=url;link.download="BRIDGE-직원계정.csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }catch(e){message("직원 목록 저장 실패: "+e.message,true);}finally{control.disabled=false;}
    });
    box.append(controls,reset,exportButton,counts);
    if(historyResult.error)box.append(el("p","메일 발송 요청 기록을 조회하지 못했습니다.","muted"));
    box.append(el("p","발송 요청 기록은 실제 수신 여부를 보장하지 않습니다. 실패 결과는 현재 화면에서 확인할 수 있습니다.","muted"));
    if(authResult.error)box.append(el("p","이메일 인증 상태를 조회하지 못했습니다. 승인 전 개별 인증을 확인하세요.","muted"));
    if(snapshot.length===500)box.append(el("p","최대 500건 조회 결과입니다.","muted"));
    box.append(list);draw();
    if(state.profile?.role==="super_admin"&&allowAdd)box.append(button("점검용 실습생 계정 연결",openTrainingActivation,"btn primary"));
    if(allowAdd&&state.profile?.role==="super_admin")box.append(button("점검용 계정 정리 범위 확인",openTrainingCleanupPreview));
    if(isGlobal())await manualAssignmentsView(box);
  }
  function openTrainingCleanupPreview(){
    if(accessLocked||state.profile?.role!=="super_admin"||state.profile.status!=="active"||!state.user)return;
    const actor=state.profile,dialog=$("editor"),form=$("editor-form");
    form.replaceChildren();$("editor-title").textContent="점검용 실습생 정리 범위 확인";
    const choices=[
      ["0900b817-f316-487d-aec0-f2503c70eac3","bwyf11"],
      ["5f218be5-a436-4965-a9fd-ae648a2c375c","bwyf22"],
      ["06a429c1-77d9-497c-8b72-8d7be3f81ab7","bwyf33"],
      ["d79c9301-a29f-4960-a5f7-4c56428c4ce0","bwyf44"],
      ["13c039ce-ef24-458a-8ee2-a730c0682cc8","bwyf55"]
    ];
    const picker=selectField("점검용 실습생","person_id",choices,choices[0][0]);
    const result=el("div");result.setAttribute("role","status");
    const submit=el("button","정리 대상 기록 조회","btn primary");submit.type="submit";
    const select=picker.querySelector("select");
    select.addEventListener("change",()=>result.replaceChildren());
    const pending=el("div");
    const pendingButton=button("인증 계정 후속 정리 현황 조회",async()=>{
      if(accessLocked||state.profile!==actor||!dialog.open||pendingButton.disabled)return;
      pendingButton.disabled=true;pending.textContent="후속 정리 현황을 조회하고 있습니다.";
      try{
        const r=await state.db.rpc("practicum_training_auth_cleanup_status");
        if(accessLocked||state.profile!==actor||!dialog.open||!pendingButton.isConnected)return;
        if(r.error||!Array.isArray(r.data)){pending.textContent="후속 정리 현황을 확인할 수 없습니다.";return;}
        const labels={pending:"인증 계정 남아 있음",auth_absent:"인증 계정 없음 확인",check:"연결 관계 확인 필요"};
        pending.replaceChildren(el("h3","인증 계정 후속 정리 현황"));
        if(!r.data.length)pending.append(el("p","등록된 후속 정리 대상이 없습니다.","muted"));
        for(const row of r.data){
          pending.append(line(row.login_id,labels[row.status]||"확인 필요"));
          if(row.status!=="pending"||!/^bwyf(?:11|22|33|44|55)$/.test(row.login_id))continue;
          const finish=button(row.login_id+" 인증 계정 영구 삭제",async()=>{
            if(accessLocked||state.profile!==actor||!dialog.open||!finish.isConnected||pendingButton.disabled||submit.disabled)return;
            pendingButton.disabled=true;submit.disabled=true;select.disabled=true;
            const controls=[...pending.querySelectorAll("button")];controls.forEach(b=>b.disabled=true);
            try{
              const level=await state.db.auth.mfa.getAuthenticatorAssuranceLevel();
              if(accessLocked||state.profile!==actor||!dialog.open||!finish.isConnected)return;
              if(level.error||level.data?.currentLevel!=="aal2"){pending.append(el("p","최고관리자 MFA 사전점검에서 추가 인증을 완료하세요.","error-text"));return;}
              const expected="인증 삭제 "+row.login_id;
              const entered=window.prompt("이미 명단을 정리한 점검용 인증 계정만 영구 삭제합니다. 되돌릴 수 없습니다. 계속하려면 "+expected+" 을 정확히 입력하세요.");
              if(entered!==expected)return;
              if(accessLocked||state.profile!==actor||!dialog.open||!finish.isConnected)return;
              const res=await state.db.functions.invoke("practicum-training-auth-delete",{body:{login_id:row.login_id,confirmation:entered}});
              if(accessLocked||state.profile!==actor||!dialog.open||!finish.isConnected)return;
              pending.replaceChildren(el("p",!res.error&&res.data?.login_id===row.login_id&&res.data?.status==="auth_absent"?"해당 인증 계정이 존재하지 않음을 확인했습니다. 후속 정리 현황을 다시 조회하세요.":"처리 결과를 확정하지 못했습니다. 다시 삭제하지 말고 후속 정리 현황을 조회하세요.","muted"));
            }catch{if(dialog.open&&finish.isConnected&&state.profile===actor)pending.replaceChildren(el("p","처리 결과가 불확실합니다. 후속 정리 현황부터 다시 조회하세요.","error-text"));}
            finally{pendingButton.disabled=false;submit.disabled=false;select.disabled=false;controls.forEach(b=>b.disabled=false);}
          },"btn danger");pending.append(finish);
        }
      }catch{if(dialog.open&&pendingButton.isConnected&&state.profile===actor)pending.textContent="후속 정리 조회에 실패했습니다.";}
      finally{pendingButton.disabled=false;}
    });
    form.append(el("p","기존 실습 차수는 유지합니다. 지정된 점검 계정 5개만 조회하며, 접근 중지 및 추가 인증 이후 미제출 자료와 명단만 별도 정리할 수 있습니다. 인증 계정 자체는 명단 정리 후 별도의 확인과 추가 인증으로만 삭제할 수 있습니다.","muted"),picker,submit,result,pendingButton,pending);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(accessLocked||state.profile!==actor||!dialog.open||submit.disabled)return;
      const person=formValue(form,"person_id");
      submit.disabled=true;select.disabled=true;result.textContent="정리 대상 기록을 조회하고 있습니다.";
      try{
        const res=await state.db.rpc("practicum_training_cleanup_preview",{p_person:person});
        if(accessLocked||state.profile!==actor||!dialog.open||!submit.isConnected)return;
        if(res.error||res.data?.preview_only!==true||res.data.person_id!==person){result.textContent="정리 범위를 확인할 수 없습니다. 운영 서버 상태와 대상 계정을 확인해 주세요.";return;}
        const d=res.data;
        result.replaceChildren(el("h3",d.login_id+" · 정리 범위"),el("p","인증 연결: "+(d.auth_linked?"있음":"없음")+" / 접근 중지: "+(d.access_stopped?"예":"아니오")));
        for(const [label,key] of [["작성 문서","documents"],["제출본","submissions"],["검토 의견","reviews"],["개인별 배정 보고서","individual_assignments"],["출결","attendance"],["출결 정정","corrections"],["저장 첨부파일","files"],["동일 인증 계정의 실습 연결","auth_memberships"]])result.append(line(label,String(d[key])+"건"));
        if(d.staff_account||d.auth_memberships>1)result.append(el("p","공유 인증 또는 직원 계정 연결이 확인되었습니다. 인증 계정 삭제는 제한해야 합니다.","error-text"));
        result.append(el("p","조회만 완료되었습니다. 삭제는 수행하지 않았습니다.","muted"));
        const allowed=d.access_stopped===true&&d.staff_account===false&&d.auth_memberships<=1&&["submissions","reviews","individual_assignments","attendance","corrections","files"].every(key=>d[key]===0);
        if(!allowed){
          result.append(el("p","정리하려면 접근을 먼저 중지하고 공식 제출·출결·첨부·공유 인증 연결 등의 제한 조건이 없는지 확인하세요.","muted"));
          return;
        }
        const remove=button("명단·미제출 문서 정리",async()=>{
          if(accessLocked||state.profile!==actor||!dialog.open||!remove.isConnected||remove.disabled||submit.disabled||select.value!==person)return;
          remove.disabled=true;submit.disabled=true;select.disabled=true;
          try{
            const level=await state.db.auth.mfa.getAuthenticatorAssuranceLevel();
            if(accessLocked||state.profile!==actor||!dialog.open||!remove.isConnected)return;
            if(level.error||level.data?.currentLevel!=="aal2"){
              result.append(el("p","최고관리자 MFA 사전점검에서 추가 인증을 먼저 완료해 주세요.","error-text"));return;
            }
            const expected="삭제 "+d.login_id;
            const entered=window.prompt("선택한 점검 실습생 명단과 미제출 문서 "+d.documents+"건을 영구 정리합니다. 실습 차수와 인증 계정은 보존됩니다. 계속하려면 "+expected+" 을 정확히 입력하세요.");
            if(entered!==expected)return;
            if(accessLocked||state.profile!==actor||!dialog.open||!remove.isConnected)return;
            const r=await state.db.rpc("practicum_training_person_purge",{p_person:person,p_expected:d,p_confirmation:entered});
            if(accessLocked||state.profile!==actor||!dialog.open||!remove.isConnected)return;
            if(r.error||r.data?.removed!==true||r.data?.login_id!==d.login_id||r.data?.cohort_preserved!==true){
              result.replaceChildren(el("p","처리 결과를 확정하지 못했습니다. 정리 범위와 인증 후속 정리 현황을 다시 조회한 뒤 확인하세요.","error-text"));return;
            }
            result.replaceChildren(el("p",d.login_id+" 명단 및 미제출 문서 "+r.data.documents_removed+"건 정리 완료."),
              el("p",r.data.auth_cleanup_pending?"인증 계정은 남아 있으며 별도 후속 정리 대상입니다.":"별도 인증 정리 대상이 없습니다.","muted"));
            pending.replaceChildren();
          }catch{if(dialog.open&&remove.isConnected&&state.profile===actor)result.replaceChildren(el("p","처리 결과가 불확실합니다. 범위와 후속 정리 현황을 다시 조회해 주세요.","error-text"));}
          finally{remove.disabled=false;submit.disabled=false;select.disabled=false;}
        },"btn danger");
        result.append(remove);
      }catch{if(dialog.open&&submit.isConnected&&state.profile===actor)result.textContent="조회 오류가 발생했습니다. 삭제는 수행되지 않았습니다.";}
      finally{submit.disabled=false;select.disabled=false;}
    };
    dialog.showModal();
  }
  function openTrainingActivation(){
    if(accessLocked||state.profile?.role!=="super_admin"||state.profile.status!=="active"||!state.user)return;
    const actor=state.profile,dialog=$("editor"),form=$("editor-form");
    form.replaceChildren();$("editor-title").textContent="점검용 실습생 계정 연결";
    const pass=field("점검용 임시 비밀번호(6자 이상)","password","","password");
    const control=pass.querySelector("input");control.minLength=6;control.maxLength=72;control.autocomplete="new-password";
    const note=el("p","기존 유한대학교 실습 차수의 점검용 ID bwyf11·22·33·44·55만 연결합니다. 일반 실습생·직원 계정과 기존 비밀번호는 변경하지 않습니다. 점검 후 계정을 중지하거나 삭제하세요.","muted");
    const result=el("p",undefined,"muted");result.setAttribute("role","status");
    const save=el("button","점검용 계정 5개 연결","btn primary");save.type="submit";
    form.append(note,pass,result,save);
    dialog.addEventListener("close",()=>{control.value="";},{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(accessLocked||state.profile!==actor||!dialog.open||save.disabled)return;
      if(!window.confirm("등록된 점검용 실습생 5개의 계정 연결을 진행할까요?"))return;
      save.disabled=true;result.textContent="계정을 연결하고 있습니다.";
      const password=control.value;control.value="";
      try{
        const r=await state.db.functions.invoke("practicum-training-activate",{body:{password}});
        if(accessLocked||state.profile!==actor||!dialog.open||!save.isConnected)return;
        if(r.error||!Array.isArray(r.data?.results)){result.textContent="결과를 확인하지 못했습니다. 기존 실습생 명단을 먼저 확인하세요.";return;}
        const labels={created:"연결 완료",existing:"이미 연결됨(비밀번호 유지)",check:"확인 필요"};
        result.textContent=r.data.results.map(x=>x.id+" · "+(labels[x.status]||"확인 필요")).join(" / ");
      }catch{if(dialog.open&&save.isConnected)result.textContent="결과를 확인하지 못했습니다. 명단을 먼저 확인하세요.";}
      finally{save.disabled=false;}
    };
    dialog.showModal();
  }
  function staffActions(p,verified,mailControl,requestedAt){
    const row=actions(()=>openEditor("staff",p));
    if(!state.guest&&canInviteStaff()&&canModifyStaff(p)){
      if(p.status==="pending"&&verified===false)row.append(button("가입 링크 발급하기",()=>openExistingStaffLink(p)));
      const action=p.status==="pending"&&verified===false?"resend":verified===true&&["pending","active"].includes(p.status)?"recover":null;
      if(action){
        const label=action==="resend"?(requestedAt?"인증메일 재발송":"인증메일 발송"):"비밀번호 재설정 메일";
        const send=button(label,async()=>{
          if(send.disabled||!mailControl.available()||!canInviteStaff()||!canModifyStaff(p)||!window.confirm(p.email+" 주소로 "+label+"을 요청하시겠습니까?"))return;
          const actor=state.profile;send.disabled=true;mailControl.start();
          let ok=false,detail="";
          try{
            const result=await state.db.functions.invoke("practicum-staff-invite",{body:{action,user_id:p.user_id}});
            if(accessLocked||state.profile!==actor)return;
            if(result.error||result.data?.requested!==true){
              try{detail=(await result.error?.context?.json?.())?.error||"";}catch{}
              if(!accessLocked&&state.profile===actor)message(detail||"메일 요청 결과를 확인하지 못했습니다. 직원 목록과 수신함을 확인하세요.",true);
            }else{ok=true;message("메일 발송 요청을 완료했습니다. 받은편지함 및 스팸함을 확인해 주세요. 실제 수신 여부는 직원 확인이 필요합니다.");}
          }catch{if(!accessLocked&&state.profile===actor)message("메일 발송 요청 결과를 확인하지 못했습니다.",true);}
          finally{send.disabled=false;mailControl.finish(p,action,ok,detail);}
        });
        send.disabled=!mailControl.available();
        if(send.disabled)send.title="발송 한도 또는 다른 요청 진행 중: 상태를 확인한 뒤 다시 조회하세요.";
        row.append(send);
      }
    }
    if(["active","rejected"].includes(p.status))row.append(button(p.status==="active"?"사용 중지":"사용 재개",async()=>{
      if(!canModifyStaff(p)||!window.confirm(p.status==="active"?"직원 계정 접근을 중지하시겠습니까?":"직원 계정을 다시 활성화하시겠습니까?"))return;
      try{const r=await state.db.rpc("manage_staff",{p_user_id:p.user_id,p_institution_id:p.institution_id||null,p_role:p.role,p_status:p.status==="active"?"rejected":"active"});if(r.error)throw r.error;await load();message("직원 계정 상태를 변경했습니다.");}catch(e){message(e.message||"계정 변경 실패",true);}
    }));
    return row;
  }
  function canModifyStaff(record){
    if(!record||accessLocked||!state.user||state.profile?.status!=="active"||record.user_id===state.user.id)return false;
    if(state.profile.role==="super_admin")return true;
    if(state.profile.role==="foundation_admin")return !["super_admin","foundation_admin"].includes(record.role);
    return state.profile.role==="institution_admin"&&record.institution_id===state.profile.institution_id&&["instructor","viewer"].includes(record.role);
  }
  function canInviteStaff(){
    return !!state.user&&!accessLocked&&state.profile?.status==="active"&&
      (state.profile.role==="super_admin"||(state.profile.role==="institution_admin"&&state.profile.institution_id&&state.profile.institution_id!=="foundation"));
  }
  function displayStaffJoinLink(form,dialog,url,address){
    const parsed=new URL(url);
    if(parsed.origin!==location.origin||parsed.pathname!=="/BRIDGE/staff-setup.html"||!/^#token_hash=[a-f0-9]{56,64}$/i.test(parsed.hash)||parsed.search)throw Error("가입 링크 확인 실패");
    form.replaceChildren();form.onsubmit=null;
    $("editor-title").textContent="직원 가입 링크 발급 완료";
    form.append(line("대상 계정",address),el("p","직원 본인에게만 전달하세요. 가입 링크는 비밀번호 설정 권한을 부여하므로 공개 채팅방에 공유하지 마세요. 만료되면 다시 발급하세요.","muted"));
    const wrap=field("가입 링크","text",url,"join_url");const control=wrap.querySelector("input");control.readOnly=true;
    const result=el("p",undefined,"muted");result.setAttribute("role","status");
    const copy=button("가입 링크 복사",async()=>{try{await navigator.clipboard.writeText(control.value);result.textContent="복사했습니다.";}catch{control.focus();control.select();result.textContent="선택된 링크를 직접 복사하세요.";}},"btn primary");
    form.append(wrap,copy,result,button("닫기",()=>dialog.close()));
    dialog.addEventListener("close",()=>{control.value="";form.replaceChildren();void load();},{once:true});
  }
  async function openExistingStaffLink(p){
    if(!canInviteStaff()||!canModifyStaff(p)||p.status!=="pending")return;
    if(!window.confirm(p.email+" 계정의 가입 링크를 발급하시겠습니까? 기존 가입 링크는 무효화될 수 있습니다."))return;
    const actor=state.profile,dialog=$("editor"),form=$("editor-form");
    form.replaceChildren();form.onsubmit=null;$("editor-title").textContent="직원 가입 링크 발급";
    const status=el("p","가입 링크 발급 중…","muted");form.append(status);dialog.showModal();
    try{
      const r=await state.db.functions.invoke("practicum-staff-invite",{body:{action:"link_existing",user_id:p.user_id}});
      if(accessLocked||state.profile!==actor||!dialog.open||!status.isConnected)return;
      if(r.error||r.data?.invited!==true||!r.data?.join_url){let detail="";try{detail=(await r.error?.context?.json?.())?.error||"";}catch{}status.textContent=detail||"가입 링크를 발급하지 못했습니다. 직원 상태를 확인하세요.";return;}
      displayStaffJoinLink(form,dialog,r.data.join_url,p.email);
    }catch{if(dialog.open&&status.isConnected)status.textContent="가입 링크 발급 결과를 확인하지 못했습니다. 직원 목록을 먼저 확인하세요.";}
  }
  function openStaffInvite(){
    if(!canInviteStaff())return;
    const actor=state.profile,dialog=$("editor"),form=$("editor-form");
    form.replaceChildren();
    $("editor-title").textContent="직원 계정 추가";
    const email=field("기관 업무용 이메일","email","","email");
    const name=field("담당자 이름(선택)","text","","name",false);
    email.querySelector("input").maxLength=76;
    name.querySelector("input").maxLength=80;
    const note=el("p",actor.role==="institution_admin"?"초대메일 또는 가입 링크를 발급하고 소속기관("+centerName(actor.institution_id)+")의 승인대기 실습지도자로 지정합니다. 본인의 이메일 인증 후에만 활성으로 승인할 수 있습니다.":"초대메일 또는 가입 링크를 발급합니다. 직원 목록에 생성된 승인대기 계정의 수정에서 기관·역할을 지정하세요. 본인의 이메일 인증 후에만 활성으로 승인할 수 있습니다.","muted");
    const error=el("p",undefined,"error-text");error.setAttribute("role","alert");
    const save=el("button","직원 초대메일 발송","btn primary");save.type="submit";
    const issue=el("button","가입 링크 발급하기","btn");issue.type="submit";
    form.append(email,name,note,error,save,issue);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(accessLocked||state.profile!==actor||!dialog.open||save.disabled||issue.disabled)return;
      const linkMode=event.submitter===issue;
      const address=formValue(form,"email").trim().toLowerCase();
      if(!/^[a-z0-9][a-z0-9._+%-]{0,63}@bwyf\.or\.kr$/.test(address)){error.textContent="기관 업무용 이메일을 입력하세요.";return;}
      if(!window.confirm(address+(linkMode?" 계정의 가입 링크를 발급하시겠습니까?":" 주소로 직원 초대메일을 발송하시겠습니까?")))return;
      save.disabled=issue.disabled=true;error.textContent="";
      try{
        const result=await state.db.functions.invoke("practicum-staff-invite",{body:{email:address,name:formValue(form,"name").trim(),...(linkMode?{action:"link"}:{})}});
        if(accessLocked||state.profile!==actor||!dialog.open||!save.isConnected)return;
        if(result.error||result.data?.invited!==true){
          let detail="";
          try{detail=(await result.error?.context?.json?.())?.error||"";}catch{}
          if(accessLocked||state.profile!==actor||!dialog.open||!save.isConnected)return;
          error.textContent=detail||"초대 결과를 확인하지 못했습니다. 재전송 전에 직원 목록을 먼저 확인하세요.";
          return;
        }
        if(linkMode){displayStaffJoinLink(form,dialog,result.data.join_url,address);return;}
        dialog.close();
        await load();
        if(!accessLocked&&state.profile===actor)message(actor.role==="institution_admin"?"직원 초대메일 발송 요청을 완료했습니다. 수신함·스팸함을 확인하고 소속기관 실습지도자 승인대기 상태를 확인하세요.":"직원 초대메일 발송 요청을 완료했습니다. 수신함·스팸함 확인 후 해당 계정의 수정에서 기관과 역할을 지정하세요.");
      }catch{
        if(!accessLocked&&state.profile===actor&&dialog.open&&save.isConnected)error.textContent="처리 결과가 불명확합니다. 재전송 전에 직원 목록을 먼저 확인하세요.";
      }finally{save.disabled=issue.disabled=false;}
    };
    dialog.showModal();
  }
  async function manualAssignmentsView(box){
    const result=await state.db.from("manual_editors").select("institution_id,email");
    if(result.error)throw result.error;
    const assigned=new Map((result.data||[]).map(x=>[x.institution_id,x.email]));
    box.append(el("h2","기관별 공통 매뉴얼 편집 담당자"));
    box.append(el("p","기관마다 업무용 이메일로 담당자 한 명을 미리 지정할 수 있습니다. 가입·이메일 확인·관리자 승인·소속기관 일치 후 편집 권한이 활성화됩니다. 담당자는 공통 매뉴얼 23개 장을 편집하며 저장 즉시 홈페이지에 게시됩니다.","muted"));
    const centers=state.institutions.filter(x=>x.id!=="foundation"&&x.is_active);
    table(box,["기관","담당자 이메일·상태","지정"],centers,c=>{
      const control=el("input");
      control.type="email";control.value=assigned.get(c.id)||"";
      control.placeholder="담당자@bwyf.or.kr";
      control.setAttribute("aria-label",c.name+" 매뉴얼 담당자 이메일");
      const record=state.rows.find(p=>p.institution_id===c.id&&p.email===control.value&&p.status==="active");
      const cell=el("div");
      cell.append(control,el("p",record?"계정 승인 완료"+(record.display_name?" · "+record.display_name:""):"가입·이메일 확인·승인 대기","muted"));
      const save=button("지정 저장",async()=>{
        if(control.value&&!control.checkValidity()){message("올바른 이메일을 입력해 주세요.",true);return;}
        save.disabled=true;
        const result=await state.db.rpc("assign_manual_editor_email",{
          p_institution_id:c.id,p_email:control.value.trim()
        });
        save.disabled=false;
        if(result.error){message("담당자 지정 실패: "+result.error.message,true);return;}
        await load();message(c.name+" 매뉴얼 담당자를 변경했습니다.");
      });
      return [c.name,cell,save];
    });
  }
  const manualAllowedTags=[
    "p","br","strong","b","em","i","u","s","strike","h2","h3","h4","h5","h6","ul","ol","li",
    "blockquote","a","table","thead","tbody","tfoot","tr","th","td","span"
  ];
  const manualAllowedAttrs=["href","target","rel","class","colspan","rowspan","scope"];
  const manualAllowedClasses=new Set([
    "text-small","text-large","text-xlarge",
    "align-center","align-right","align-justify","manual-table","manual-note"
  ]);
  function normalizeManualSpan(value){
    const number=Number.parseInt(value,10);
    return Number.isInteger(number)&&number>=1&&number<=10?String(number):"";
  }
  function manualSanitize(value){
    if(!window.DOMPurify)throw Error("문서 보안 편집기를 불러오지 못했습니다. 페이지를 새로고침해 주세요.");
    const clean=window.DOMPurify.sanitize(String(value||""),{
      ALLOWED_TAGS:manualAllowedTags,ALLOWED_ATTR:manualAllowedAttrs,
      ALLOW_ARIA_ATTR:false,ALLOW_DATA_ATTR:false,KEEP_CONTENT:true,
      FORBID_TAGS:["script","style","iframe","object","embed","form","input","button","textarea","select","option","svg","math","meta","link","base"],
      FORBID_ATTR:["style","src","srcset","id","name","form","formaction","srcdoc"]
    });
    const box=el("div");box.innerHTML=clean;
    box.querySelectorAll("*").forEach(node=>{
      if(node.hasAttribute("class")){
        const classes=[...node.classList].filter(name=>manualAllowedClasses.has(name));
        if(classes.length)node.className=classes.join(" ");else node.removeAttribute("class");
      }
      if(node.matches("td,th")){
        for(const attr of ["colspan","rowspan"]){
          const normalized=normalizeManualSpan(node.getAttribute(attr));
          if(normalized)node.setAttribute(attr,normalized);else node.removeAttribute(attr);
        }
      }
      if(node.matches("th")&&!["row","col"].includes(node.getAttribute("scope")))node.removeAttribute("scope");
      if(node.matches("a")){
        const href=(node.getAttribute("href")||"").trim();
        if(!/^(https?:\/\/|mailto:|#|\/|\.\.?\/)/i.test(href)){
          node.removeAttribute("href");node.removeAttribute("target");node.removeAttribute("rel");
        }else if(/^https?:\/\//i.test(href)){
          node.setAttribute("target","_blank");node.setAttribute("rel","noopener noreferrer");
        }else{
          node.removeAttribute("target");node.removeAttribute("rel");
        }
      }
    });
    box.querySelectorAll("table").forEach(table=>table.classList.add("manual-table"));
    return box.innerHTML.trim();
  }
  function manualPlainToHtml(value){
    const text=String(value||"").replace(/\r/g,"").trim();
    if(!text)return "<p><br></p>";
    return text.split(/\n{2,}/).map(part=>{
      const paragraph=el("p");
      part.split("\n").forEach((line,index)=>{
        if(index)paragraph.append(el("br"));
        paragraph.append(document.createTextNode(line));
      });
      return paragraph.outerHTML;
    }).join("");
  }
  function manualHtmlToText(value){
    const box=el("div");box.innerHTML=manualSanitize(value);
    box.querySelectorAll("br").forEach(node=>node.replaceWith(document.createTextNode("\n")));
    box.querySelectorAll("th,td").forEach(node=>node.append(document.createTextNode("\t")));
    box.querySelectorAll("p,h2,h3,h4,h5,h6,li,blockquote,tr,table").forEach(node=>node.append(document.createTextNode("\n")));
    return (box.textContent||"")
      .replace(/[ \u00a0]+\t/g,"\t").replace(/\t+\n/g,"\n")
      .replace(/[ \u00a0]+\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();
  }
  function createRichTextEditor(initialHtml){
    const root=el("div",undefined,"rich-editor");
    const toolbar=el("div",undefined,"rich-toolbar");toolbar.setAttribute("role","toolbar");toolbar.setAttribute("aria-label","매뉴얼 서식 편집 도구");
    const area=el("div",undefined,"rich-surface");area.contentEditable="true";area.spellcheck=true;area.setAttribute("role","textbox");area.setAttribute("aria-multiline","true");area.setAttribute("aria-label","매뉴얼 본문");
    area.innerHTML=manualSanitize(initialHtml)||"<p><br></p>";
    const source=el("textarea",undefined,"rich-source hidden");source.spellcheck=false;source.setAttribute("aria-label","허용된 HTML 소스");
    const preview=el("div",undefined,"rich-preview hidden");preview.setAttribute("aria-label","게시 화면 미리보기");
    const help=el("p","허용 형식: 제목·문단·굵게·기울임·밑줄·목록·정렬·링크·표. HTML 소스의 스크립트, 이벤트 속성, 인라인 스타일 등은 저장할 때 자동 제거됩니다.","rich-help");
    let sourceMode=false,previewMode=false,savedRange=null;

    function rememberSelection(){
      const selection=window.getSelection();
      if(selection&&selection.rangeCount&&area.contains(selection.getRangeAt(0).commonAncestorContainer))savedRange=selection.getRangeAt(0).cloneRange();
    }
    function restoreSelection(){
      area.focus();
      const selection=window.getSelection();
      if(savedRange&&selection){selection.removeAllRanges();selection.addRange(savedRange);}
    }
    ["keyup","mouseup","input","focus"].forEach(name=>area.addEventListener(name,rememberSelection));
    function exitPreview(){
      if(!previewMode)return;
      previewMode=false;preview.classList.add("hidden");
      if(sourceMode)source.classList.remove("hidden");else area.classList.remove("hidden");
      previewButton.setAttribute("aria-pressed","false");
    }
    function syncAreaFromSource(){
      area.innerHTML=manualSanitize(source.value)||"<p><br></p>";
      source.value=area.innerHTML;
    }
    function showSource(next){
      exitPreview();
      sourceMode=next;
      if(next){
        source.value=manualSanitize(area.innerHTML);
        area.classList.add("hidden");source.classList.remove("hidden");source.focus();
      }else{
        syncAreaFromSource();source.classList.add("hidden");area.classList.remove("hidden");area.focus();
      }
      sourceButton.setAttribute("aria-pressed",String(next));
    }
    function prepareVisual(){
      exitPreview();
      if(sourceMode)showSource(false);
      restoreSelection();
    }
    function run(command,value=null){
      prepareVisual();
      document.execCommand(command,false,value);
      rememberSelection();
    }
    function tool(label,title,action){
      const control=button(label,()=>{try{action();}catch(error){message(error.message,true);}},"btn");
      control.title=title;control.setAttribute("aria-label",title);
      control.addEventListener("mousedown",event=>{event.preventDefault();rememberSelection();});
      toolbar.append(control);return control;
    }
    function separator(){const node=el("span",undefined,"separator");node.setAttribute("aria-hidden","true");toolbar.append(node);}
    function selectionRange(){
      prepareVisual();
      const selection=window.getSelection();
      if(!selection||!selection.rangeCount)return null;
      const range=selection.getRangeAt(0);
      return area.contains(range.commonAncestorContainer)?range:null;
    }
    function applySize(className){
      const range=selectionRange();
      if(!range||range.collapsed){message("글자 크기를 바꿀 내용을 먼저 선택해 주세요.",true);return;}
      const span=el("span",undefined,className);
      span.append(range.extractContents());range.insertNode(span);
      range.selectNodeContents(span);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);rememberSelection();
    }
    function applyAlignment(className){
      const range=selectionRange();if(!range)return;
      const selector="p,h2,h3,h4,h5,h6,li,blockquote,td,th";
      let blocks=[...area.querySelectorAll(selector)].filter(node=>{try{return range.intersectsNode(node);}catch{return false;}});
      if(!blocks.length){
        const node=range.startContainer.nodeType===Node.ELEMENT_NODE?range.startContainer:range.startContainer.parentElement;
        const block=node?.closest(selector);if(block&&area.contains(block))blocks=[block];
      }
      for(const node of blocks){
        node.classList.remove("align-center","align-right","align-justify");
        if(className)node.classList.add(className);
      }
      rememberSelection();
    }
    function activeCell(){
      prepareVisual();
      const selection=window.getSelection();
      let node=selection?.anchorNode;
      if(node?.nodeType!==Node.ELEMENT_NODE)node=node?.parentElement;
      const cell=node?.closest?.("td,th");
      return cell&&area.contains(cell)?cell:null;
    }
    function insertAtSelection(html){
      const range=selectionRange();if(!range)return;
      range.deleteContents();
      const fragment=range.createContextualFragment(manualSanitize(html));
      const last=fragment.lastChild;range.insertNode(fragment);
      if(last){range.setStartAfter(last);range.collapse(true);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);}
      rememberSelection();
    }
    function insertTable(){
      const rowInput=prompt("표의 전체 행 수를 입력해 주세요(머리글 포함, 2~20).","3");
      if(rowInput===null)return;
      const columnInput=prompt("표의 열 수를 입력해 주세요(1~12).","3");
      if(columnInput===null)return;
      const rows=Number.parseInt(rowInput,10),columns=Number.parseInt(columnInput,10);
      if(!Number.isInteger(rows)||rows<2||rows>20||!Number.isInteger(columns)||columns<1||columns>12){
        message("행은 2~20, 열은 1~12 범위의 숫자로 입력해 주세요.",true);return;
      }
      let html='<table class="manual-table"><thead><tr>';
      for(let column=0;column<columns;column++)html+='<th scope="col">제목</th>';
      html+='</tr></thead><tbody>';
      for(let row=1;row<rows;row++){html+="<tr>";for(let column=0;column<columns;column++)html+="<td><br></td>";html+="</tr>";}
      html+="</tbody></table><p><br></p>";insertAtSelection(html);
    }
    function addRow(){
      const cell=activeCell();if(!cell){message("표 안에 커서를 놓은 뒤 사용해 주세요.",true);return;}
      const row=cell.parentElement,table=row.closest("table"),newRow=document.createElement("tr");
      for(let index=0;index<row.cells.length;index++){const td=document.createElement("td");td.append(el("br"));newRow.append(td);}
      if(row.parentElement.tagName==="THEAD"){
        const body=table.tBodies[0]||table.createTBody();body.prepend(newRow);
      }else row.after(newRow);
    }
    function deleteRow(){
      const cell=activeCell();if(!cell){message("표 안에 커서를 놓은 뒤 사용해 주세요.",true);return;}
      const table=cell.closest("table"),row=cell.parentElement;
      if(table.rows.length<=1)table.remove();else row.remove();
    }
    function addColumn(){
      const cell=activeCell();if(!cell){message("표 안에 커서를 놓은 뒤 사용해 주세요.",true);return;}
      const index=cell.cellIndex,table=cell.closest("table");
      for(const row of table.rows){
        const tag=row.parentElement.tagName==="THEAD"?"th":"td",newCell=document.createElement(tag);
        if(tag==="th")newCell.scope="col";newCell.append(document.createTextNode(tag==="th"?"제목":""));if(tag==="td")newCell.append(el("br"));
        row.insertBefore(newCell,row.cells[index+1]||null);
      }
    }
    function deleteColumn(){
      const cell=activeCell();if(!cell){message("표 안에 커서를 놓은 뒤 사용해 주세요.",true);return;}
      const index=cell.cellIndex,table=cell.closest("table"),max=Math.max(...[...table.rows].map(row=>row.cells.length));
      if(max<=1){table.remove();return;}
      for(const row of table.rows)if(row.cells[index])row.cells[index].remove();
    }
    function deleteTable(){
      const cell=activeCell();if(!cell){message("표 안에 커서를 놓은 뒤 사용해 주세요.",true);return;}
      cell.closest("table")?.remove();
    }

    const block=el("select");block.setAttribute("aria-label","문단 형식");
    [["p","본문"],["h2","제목 1"],["h3","제목 2"],["h4","제목 3"],["h5","제목 4"],["h6","제목 5"],["blockquote","인용문"]].forEach(([value,label])=>block.append(option(value,label)));
    block.addEventListener("mousedown",rememberSelection);block.addEventListener("change",()=>run("formatBlock",block.value));toolbar.append(block);
    const size=el("select");size.setAttribute("aria-label","글자 크기");
    [["","글자 크기"],["text-small","작게"],["text-large","크게"],["text-xlarge","매우 크게"]].forEach(([value,label])=>size.append(option(value,label)));
    size.addEventListener("mousedown",rememberSelection);size.addEventListener("change",()=>{if(size.value)applySize(size.value);size.value="";});toolbar.append(size);
    separator();
    tool("B","굵게",()=>run("bold"));tool("I","기울임",()=>run("italic"));tool("U","밑줄",()=>run("underline"));tool("S","취소선",()=>run("strikeThrough"));
    separator();
    tool("• 목록","글머리표 목록",()=>run("insertUnorderedList"));tool("① 목록","동그라미 번호 목록",()=>run("insertOrderedList"));
    separator();
    tool("왼쪽","왼쪽 정렬",()=>applyAlignment(""));tool("가운데","가운데 정렬",()=>applyAlignment("align-center"));tool("오른쪽","오른쪽 정렬",()=>applyAlignment("align-right"));tool("양쪽","양쪽 정렬",()=>applyAlignment("align-justify"));
    separator();
    tool("링크","링크 만들기",()=>{const href=prompt("연결할 주소를 입력해 주세요. (https:// 또는 mailto:)","https://");if(href)run("createLink",href);});
    tool("링크 해제","링크 해제",()=>run("unlink"));
    separator();
    tool("표 삽입","표 삽입",insertTable);tool("행 +","아래 행 추가",addRow);tool("행 −","현재 행 삭제",deleteRow);tool("열 +","오른쪽 열 추가",addColumn);tool("열 −","현재 열 삭제",deleteColumn);tool("표 삭제","표 전체 삭제",deleteTable);
    separator();
    tool("서식 지우기","선택 영역의 글자 서식 제거",()=>run("removeFormat"));tool("실행 취소","실행 취소",()=>run("undo"));tool("다시 실행","다시 실행",()=>run("redo"));
    separator();
    const sourceButton=tool("HTML 소스","허용된 HTML 소스 편집",()=>showSource(!sourceMode));sourceButton.setAttribute("aria-pressed","false");
    const previewButton=tool("미리보기","게시 화면 미리보기",()=>{
      if(previewMode){exitPreview();return;}
      const html=sourceMode?manualSanitize(source.value):manualSanitize(area.innerHTML);
      preview.innerHTML=html;area.classList.add("hidden");source.classList.add("hidden");preview.classList.remove("hidden");
      previewMode=true;previewButton.setAttribute("aria-pressed","true");
    });previewButton.setAttribute("aria-pressed","false");
    root.append(toolbar,area,source,preview,help);
    return {
      root,
      getHtml(){return sourceMode?manualSanitize(source.value):manualSanitize(area.innerHTML);},
      getText(){return manualHtmlToText(this.getHtml());}
    };
  }

  async function manualView(box){
    if(!state.manualEditor)throw Error("매뉴얼 편집 권한이 없습니다.");
    const result=await state.db.from("manual_chapters")
      .select("id,title,group_name,body,body_html,version,updated_at,sort_order").order("sort_order");
    if(result.error)throw result.error;
    const chapters=result.data||[];
    if(!chapters.length){box.append(el("p","매뉴얼 장이 아직 등록되지 않았습니다."));return;}
    let current=chapters.find(x=>x.id===state.manualChapterId)||chapters[0];
    state.manualChapterId=current.id;
    const heading=el("div",undefined,"toolbar");
    heading.append(el("h2","공통 매뉴얼 편집"));
    const view=el("a","공개 화면 보기","btn");
    view.href="./index.html#manual";heading.append(view);box.append(heading);
    box.append(el("p","저장하면 홈페이지에 즉시 반영됩니다. 같은 장의 다른 담당자 수정본이 먼저 저장되면 덮어쓰지 않고 안내합니다.","muted"));
    const selectBox=el("label",undefined,"field"),picker=el("select");
    selectBox.append(el("span","편집할 장"));
    for(const chapter of chapters)picker.append(option(chapter.id,chapter.title,chapter.id===current.id));
    picker.addEventListener("change",async()=>{
      state.manualChapterId=picker.value;
      history.replaceState(null,"","#manual="+encodeURIComponent(picker.value));
      await load();
    });
    selectBox.append(picker);box.append(selectBox);
    const card=el("div",undefined,"card");
    card.append(el("p",current.group_name+" · 게시 버전 "+current.version+" · 최종 수정 "+new Date(current.updated_at).toLocaleString("ko-KR"),"muted"));
    const form=el("form"),title=field("장 제목","text",current.title,"title");
    title.querySelector("input").maxLength=120;
    const initialHtml = current.body_html ||
      window.EORAPSHOW_MANUAL_LAYOUT?.render(current.id, current.body) ||
      manualPlainToHtml(current.body);
    const editor=createRichTextEditor(initialHtml);
    const bodyField=el("div",undefined,"field");bodyField.append(el("span","매뉴얼 본문(서식 편집)"),editor.root);
    const error=el("p",undefined,"error-text");error.setAttribute("role","alert");
    const save=el("button","저장 및 즉시 게시","btn primary");save.type="submit";
    form.append(title,bodyField,error,save);
    form.addEventListener("submit",async event=>{
      event.preventDefault();save.disabled=true;error.textContent="";
      try{
        const html=editor.getHtml(),text=editor.getText(),headingText=formValue(form,"title").trim();
        if(!headingText)throw Error("장 제목을 입력해 주세요.");
        if(!text)throw Error("매뉴얼 본문을 입력해 주세요.");
        if(text.length>200000)throw Error("검색용 본문은 200,000자를 넘을 수 없습니다.");
        if(html.length>400000)throw Error("서식 본문은 400,000자를 넘을 수 없습니다.");
        const response=await state.db.rpc("save_manual_chapter_rich",{
          p_id:current.id,p_title:headingText,p_body:text,p_body_html:html,p_expected_version:current.version
        });
        if(response.error)throw response.error;
        await load();message("버전 "+response.data+"으로 게시했습니다. 홈페이지 새로고침 시 최신 서식이 표시됩니다.");
      }catch(saveError){error.textContent=saveError.message||"저장하지 못했습니다.";}
      finally{save.disabled=false;}
    });
    card.append(form);box.append(card);
    const historyResult=await state.db.from("manual_revisions")
      .select("version,title,body,body_html,editor_email,edited_at").eq("chapter_id",current.id)
      .order("version",{ascending:false}).limit(10);
    if(historyResult.error)throw historyResult.error;
    const historyCard=el("div",undefined,"card");
    historyCard.append(el("h2","최근 수정 이력"));
    for(const revision of historyResult.data||[]){
      const details=el("details"),summary=el("summary",
        "버전 "+revision.version+" · "+revision.editor_email+" · "+new Date(revision.edited_at).toLocaleString("ko-KR"));
      const prior=el("div",undefined,"history-rich rich-preview");
      prior.append(el("h3",revision.title));
      if(revision.body_html){
        const content=el("div");content.innerHTML=manualSanitize(revision.body_html);prior.append(content);
      }else{
        const plain=el("pre",revision.body);plain.style.cssText="white-space:pre-wrap;margin:0";prior.append(plain);
      }
      if(canManage()&&revision.version!==current.version)prior.append(button("이 버전으로 복원",async()=>{
        if(!window.confirm("이 버전의 내용을 새 게시 버전으로 복원하시겠습니까? 현재 수정 이력은 보존됩니다."))return;
        try{
          const html=manualSanitize(revision.body_html||manualPlainToHtml(revision.body));
          const r=await state.db.rpc("save_manual_chapter_rich",{p_id:current.id,p_title:revision.title,p_body:revision.body,p_body_html:html,p_expected_version:current.version});
          if(r.error)throw r.error;await load();message("이전 내용을 새 버전 "+r.data+"으로 게시했습니다.");
        }catch(e){message(e.message||"복원하지 못했습니다.",true);}
      }));
      details.append(summary,prior);historyCard.append(details);
    }
    box.append(historyCard);
  }

  async function instructorView(box){
    toolbar(box,"강의 담당자",()=>instructorEditor());
    box.lastElementChild.append(button("운영으로 돌아가기",async()=>{state.tab="cohorts";await load();}));
    const note=el("div",undefined,"card");
    note.append(
      el("h2","담당자 추천 기준"),
      line("우선순위","관련업무 담당경력 → 전문분야 적합성 → 최근 담당시기 → 실제 사례 보유 → 강의경험 → 총 근무경력"),
      line("경력 관리","총 근무경력·청소년분야 경력·현 기관 경력은 월 단위로 관리하고, 담당경력은 여러 건 누적합니다."),
      line("개인정보","실제 직원 이름과 경력정보는 로그인한 관리화면에서만 관리합니다.")
    );
    box.append(note);
    let req=scoped(state.db.from("instructor_profiles").select("*")).order("name",{ascending:true}).limit(500);
    const result=await req;if(result.error)throw result.error;
    const rows=result.data||[];
    table(box,["기관","이름","담당자 유형","전문분야","근무경력","강의경험","관리"],rows,p=>[
      centerName(p.institution_id),p.name,
      (p.staff_types||[]).map(x=>instructorTypes[x]||x).join(" · ")||"—",
      (p.specialties||[]).join(", ")||"—",
      "총 "+careerText(p.total_career_months)+" / 청소년 "+careerText(p.youth_career_months)+" / 현기관 "+careerText(p.current_institution_months),
      (p.lecture_experience_count||0)+"회",
      canEdit()?actions(()=>instructorEditor(p),"instructor",p):"조회 전용"
    ]);
  }

  function multiSelectField(label,name,values,current=[]){
    const wrap=el("label",undefined,"field"), title=el("span",label), select=el("select");
    select.name=name; select.multiple=true; select.size=Math.min(8,Math.max(4,values.length));
    for(const [value,labelText] of values)select.append(option(value,labelText,current.includes(value)));
    wrap.append(title,select); return wrap;
  }

  function instructorEditor(record=null){
    if(!canEdit())return;
    if(!record&&state.filter==="all"){message("등록할 기관을 먼저 조회 기관에서 선택해 주세요.",true);return;}
    const dialog=$("editor"),form=$("editor-form");form.replaceChildren();
    $("editor-title").textContent=record?"강의 담당자 수정":"강의 담당자 등록";
    const selected=record?.institution_id||(state.filter==="all"?centerChoices()[0]?.[0]:state.filter);
    const center=selectField("기관","institution_id",centerChoices(),selected);center.querySelector("select").disabled=true;form.append(center);
    form.append(field("이름","text",record?.name||"","name"));
    form.append(multiSelectField("담당자 유형(복수선택)","staff_types",Object.entries(instructorTypes),record?.staff_types||["program_staff"]));
    form.append(field("전문분야(쉼표로 구분)","text",joinList(record?.specialties),"specialties",false));
    form.append(field("총 근무경력(개월)","number",record?.total_career_months??0,"total_career_months"));
    form.append(field("청소년분야 근무경력(개월)","number",record?.youth_career_months??0,"youth_career_months"));
    form.append(field("현 기관 근무경력(개월)","number",record?.current_institution_months??0,"current_institution_months"));
    form.append(field("강의·교육 경험(회)","number",record?.lecture_experience_count??0,"lecture_experience_count"));
    form.append(field("관련 자격·교육","textarea",record?.qualifications||"","qualifications",false));
    form.append(field("담당 가능 과목(쉼표로 구분)","text",joinList(record?.available_courses),"available_courses",false));
    form.append(multiSelectField("희망 강의 영역","preferred_areas",[["이해","이해"],["실제","실제"],["경험","경험"],["가치","가치"]],record?.preferred_areas||[]));
    form.append(field("비고","textarea",record?.notes||"","notes",false));
    const active=el("label",undefined,"field"),activeInput=el("input");activeInput.type="checkbox";activeInput.name="is_active";activeInput.checked=record?.is_active!==false;
    active.append(el("span","활성 상태"),activeInput);form.append(active);
    if(record){
      const careerBox=el("div",undefined,"card");
      careerBox.append(el("h3","관련업무 담당경력"),el("p","저장 후 담당경력을 여러 건 누적할 수 있습니다.","muted"),
        button("담당경력 관리",()=>careerManager(record),"btn"));
      form.append(careerBox);
    }
    const error=el("p",undefined,"error-text");error.setAttribute("role","alert");
    const save=el("button","저장","btn primary");save.type="submit";form.append(error,save);
    form.onsubmit=async e=>{
      e.preventDefault();save.disabled=true;error.textContent="";
      try{
        const fd=new FormData(form);
        const payload={
          institution_id:selected,
          name:String(fd.get("name")||"").trim(),
          staff_types:fd.getAll("staff_types"),
          specialties:splitList(fd.get("specialties")),
          total_career_months:Number(fd.get("total_career_months")||0),
          youth_career_months:Number(fd.get("youth_career_months")||0),
          current_institution_months:Number(fd.get("current_institution_months")||0),
          lecture_experience_count:Number(fd.get("lecture_experience_count")||0),
          qualifications:String(fd.get("qualifications")||"").trim(),
          available_courses:splitList(fd.get("available_courses")),
          preferred_areas:fd.getAll("preferred_areas"),
          notes:String(fd.get("notes")||"").trim(),
          is_active:!!form.elements.namedItem("is_active")?.checked
        };
        if(!payload.name)throw Error("이름을 입력해 주세요.");
        if(!payload.staff_types.length)throw Error("담당자 유형을 하나 이상 선택해 주세요.");
        const req=record?state.db.from("instructor_profiles").update(payload).eq("id",record.id):
          state.db.from("instructor_profiles").insert(payload);
        const result=await req.select("*").single();if(result.error)throw result.error;
        dialog.close();await load();message("강의 담당자 정보를 저장했습니다.");
      }catch(ex){error.textContent=ex.message;}finally{save.disabled=false;}
    };
    dialog.showModal();
  }

  async function careerManager(profile,editing=null){
    const dialog=$("editor"),form=$("editor-form");form.replaceChildren();
    $("editor-title").textContent=profile.name+" · 담당경력";
    let req=state.db.from("instructor_career_entries").select("*").eq("profile_id",profile.id).order("start_date",{ascending:false});
    const result=await req;if(result.error){message(result.error.message,true);return;}
    const records=result.data||[];
    const wrap=el("div",undefined,"card scroll"),t=el("table"),thead=el("thead"),tr=el("tr"),tbody=el("tbody");
    for(const h of ["전문분야","담당업무","기간","역할","비고","관리"])tr.append(el("th",h));thead.append(tr);
    for(const r of records){
      const row=el("tr");
      for(const v of [r.specialty,r.duty,(r.start_date||"")+" ~ "+(r.end_date||"현재"),responsibilityLabels[r.responsibility]||r.responsibility,r.notes||"—"])row.append(el("td",v));
      const cell=el("td");cell.append(actions(()=>careerManager(profile,r),"career",r));row.append(cell);
      tbody.append(row);
    }
    if(!records.length){const row=el("tr"),td=el("td","등록된 담당경력이 없습니다.");td.colSpan=6;row.append(td);tbody.append(row);}
    t.append(thead,tbody);wrap.append(t);form.append(wrap);
    const add=el("div",undefined,"card");add.append(el("h3",editing?"담당경력 수정":"담당경력 추가"));
    add.append(field("전문분야","text",editing?.specialty||"","career_specialty"),field("담당업무","text",editing?.duty||"","career_duty"));
    add.append(field("시작일","date",editing?.start_date||"","career_start"),field("종료일(현재 담당이면 비움)","date",editing?.end_date||"","career_end",false));
    add.append(selectField("담당 수준","career_responsibility",Object.entries(responsibilityLabels),editing?.responsibility||"lead"));
    add.append(field("주요 사례·비고","textarea",editing?.notes||"","career_notes",false));
    const error=el("p",undefined,"error-text"),save=button(editing?"경력 수정 저장":"경력 추가",async()=>{
      save.disabled=true;error.textContent="";
      try{
        const payload={
          profile_id:profile.id,institution_id:profile.institution_id,
          specialty:formValue(add,"career_specialty").trim(),
          duty:formValue(add,"career_duty").trim(),
          start_date:formValue(add,"career_start"),
          end_date:formValue(add,"career_end")||null,
          responsibility:formValue(add,"career_responsibility"),
          notes:formValue(add,"career_notes").trim()
        };
        if(!payload.specialty||!payload.duty||!payload.start_date)throw Error("전문분야·담당업무·시작일을 입력해 주세요.");
        if(payload.end_date&&payload.end_date<payload.start_date)throw Error("종료일은 시작일 이후여야 합니다.");
        const req=editing?state.db.from("instructor_career_entries").update(payload).eq("id",editing.id).eq("updated_at",editing.updated_at):state.db.from("instructor_career_entries").insert(payload);
        const res=await req.select("id").single();if(res.error)throw res.error;
        dialog.close();await load();message(editing?"담당경력을 수정했습니다.":"담당경력을 추가했습니다.");
      }catch(ex){error.textContent=ex.message;}finally{save.disabled=false;}
    },"btn primary");
    add.append(error,save);if(editing)add.append(button("수정 취소",()=>careerManager(profile)));form.append(add);if(!dialog.open)dialog.showModal();
  }

  async function auditView(box){
    if(!canSeeAudit())return;
    toolbar(box,"변경 기록");
    let req=state.db.from("audit_logs").select("id,actor_user_id,action,entity_type,entity_id,institution_id,created_at")
      .order("created_at",{ascending:false}).limit(100);
    if(state.filter!=="all")req=req.eq("institution_id",state.filter);
    const result=await req;if(result.error)throw result.error;state.rows=result.data||[];
    table(box,["시간","기관","처리 내용","대상","대상 번호"],state.rows,r=>
      [new Date(r.created_at).toLocaleString("ko-KR"),centerName(r.institution_id),
        r.action,r.entity_type,r.entity_id]);
  }
  function openEditor(type,record=null){
    if(type==="staff"&&!canModifyStaff(record))return;
    if(type!=="staff"&&!record&&state.filter==="all"){
      message("등록할 기관을 먼저 조회 기관에서 선택해 주세요.",true);return;
    }
    const dialog=$("editor"),form=$("editor-form");form.replaceChildren();
    $("editor-title").textContent=type==="staff"?"직원 계정 수정":record?"자료 수정":"자료 등록";
    const selected=record?.institution_id||(state.filter==="all"?centerChoices()[0]?.[0]:state.filter);
    if(type!=="staff"){
      const center=selectField("기관","institution_id",centerChoices(),selected);
      center.querySelector("select").disabled=true;
      form.append(center);
    }
    if(type==="people"){
      form.append(selectField("차수","cohort_id",[["","미지정"],...state.cohorts.filter(c=>c.institution_id===selected).map(c=>[c.id,c.year+" · "+c.name])],record?.cohort_id||""));
      form.append(field("이름","text",record?.name,"name"));
      form.append(selectField("구분","role",Object.entries(personRoles),record?.role||"trainee"));
      form.append(selectField("상태","status",Object.entries(personStatuses),record?.status||"planned"));
      form.append(field("시작일","date",record?.start_date,"start_date",false),field("종료일","date",record?.end_date,"end_date",false));
      form.append(field("운영 메모(민감정보 제외)","textarea",record?.memo,"memo",false));
    }
    if(type==="cohorts"){
      form.append(field("연도","number",record?.year||new Date().getFullYear(),"year"));
      form.append(field("차수명","text",record?.name,"name"));
      form.append(field("시작일","date",record?.start_date,"start_date",false),field("종료일","date",record?.end_date,"end_date",false));
    }
    if(type==="monthly"){
      form.append(field("기준월","month",record?.month?.slice(0,7)||state.month,"month"));
      for(const [key,label] of Object.entries(metricLabels))form.append(field(label,"number",record?.[key]??0,key));
      form.append(field("운영 메모","textarea",record?.memo,"memo",false));
    }
    if(type==="staff"){
      form.append(line("대상 계정",record.email));
      const name=field("담당자 이름(선택)","text",record.display_name||"","display_name",false);
      name.querySelector("input").maxLength=80;
      form.append(name);
      const allowed=state.profile.role==="super_admin"?Object.entries(roles):
        state.profile.role==="foundation_admin"?Object.entries(roles).filter(([k])=>!["super_admin","foundation_admin"].includes(k)):
        Object.entries(roles).filter(([k])=>["instructor","viewer"].includes(k));
      form.append(selectField("기관","institution_id",[["","전체기관"],...centerChoices()],record.institution_id||""));
      form.append(selectField("역할","role",allowed,record.role));
      form.append(selectField("상태","status",Object.entries(statuses),record.status));
    }
    const error=el("p",undefined,"error-text");error.setAttribute("role","alert");
    const save=el("button","저장","btn primary");save.type="submit";form.append(error,save);
    form.onsubmit=async e=>{
      e.preventDefault();save.disabled=true;error.textContent="";
      try{
        if(type==="staff"){
          if(!canModifyStaff(record))throw Error("직원 계정 수정 권한을 확인하세요.");
          const res=await state.db.rpc("manage_staff_with_name",{
            p_user_id:record.user_id,p_institution_id:formValue(form,"institution_id")||null,
            p_role:formValue(form,"role"),p_status:formValue(form,"status"),
            p_display_name:formValue(form,"display_name").trim()
          });if(res.error)throw res.error;
        }else{
          const payload={};
          for(const x of new FormData(form).entries())payload[x[0]]=x[1];
          payload.institution_id=selected;
          if(type==="people"){
            payload.name=payload.name.trim();payload.cohort_id=payload.cohort_id||null;
            payload.start_date=payload.start_date||null;payload.end_date=payload.end_date||null;
            payload.memo=payload.memo.trim();
          }
          if(type==="cohorts"){
            payload.year=Number(payload.year);payload.name=payload.name.trim();
            payload.start_date=payload.start_date||null;payload.end_date=payload.end_date||null;
          }
          if(type==="monthly"){
            payload.month=payload.month+"-01";
            for(const key of Object.keys(metricLabels))payload[key]=Number(payload[key]);
            payload.memo=payload.memo.trim();
          }
          const tableName=type==="monthly"?"monthly_metrics":type;
          const req=record?state.db.from(tableName).update(payload).eq("id",record.id):
            state.db.from(tableName).insert(payload);
          const result=await req.select("id").single();if(result.error)throw result.error;
        }
        dialog.close();await load();message("서버에 저장했습니다.");
      }catch(ex){error.textContent=ex.message;}finally{save.disabled=false;}
    };
    dialog.showModal();
  }
  function csvCell(value){
    let s=String(value??"");
    if(/^[=+\-@\t\r\n]/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }
  async function exportCurrent(){
    if(!["people","monthly"].includes(state.tab))return;
    try{
      const tableName=state.tab==="monthly"?"monthly_metrics":"people";
      const allRows=[];
      const pageSize=500;
      for(let offset=0;;offset+=pageSize){
        let request=scoped(state.db.from(tableName).select("*"));
        if(tableName==="monthly_metrics")request=request.eq("month",monthValue());
        const page=await request.order("created_at",{ascending:false}).range(offset,offset+pageSize-1);
        if(page.error)throw page.error;
        allRows.push(...(page.data||[]));
        if((page.data||[]).length<pageSize)break;
      }
      const result=await state.db.rpc("log_export",{
        p_entity_type:state.tab,p_institution_id:state.filter==="all"?null:state.filter
      });if(result.error)throw result.error;
      const fields=state.tab==="people"?["institution_id","cohort_id","name","role","status","start_date","end_date","memo"]:
        ["institution_id","month",...Object.keys(metricLabels),"memo"];
      const rows=[fields.map(csvCell).join(",")];
      for(const row of allRows)rows.push(fields.map(key=>csvCell(row[key])).join(","));
      const blob=new Blob(["\ufeff"+rows.join("\r\n")],{type:"text/csv;charset=utf-8"});
      const url=URL.createObjectURL(blob),link=document.createElement("a");
      link.href=url;link.download="eorapshow-"+state.tab+"-"+new Date().toISOString().slice(0,10)+".csv";
      link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){message("CSV 저장 실패: "+e.message,true);}
  }
  function openPendingPassword(){
    const owner=state.user,profile=state.profile;
    if(accessLocked||!owner?.email_confirmed_at||profile?.status!=="pending")return;
    const dialog=$("editor"),form=$("editor-form");
    form.replaceChildren();$("editor-title").textContent="본인 비밀번호 설정";
    form.append(line("대상 계정",profile.email));
    const password=field("새 비밀번호(10자 이상)","password","","new_password");
    const confirmPassword=field("새 비밀번호 확인","password","","confirm_password");
    for(const wrap of [password,confirmPassword]){
      const input=wrap.querySelector("input");input.minLength=10;input.maxLength=1024;input.autocomplete="new-password";
    }
    const error=el("p",undefined,"error-text");error.setAttribute("role","alert");
    const save=el("button","비밀번호 저장","btn primary");save.type="submit";
    form.append(password,confirmPassword,error,save);
    dialog.addEventListener("close",()=>{
      password.querySelector("input").value="";confirmPassword.querySelector("input").value="";
    },{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(accessLocked||state.user!==owner||state.profile!==profile||!dialog.open||save.disabled)return;
      const value=formValue(form,"new_password");
      if(value.length<10||value.length>1024||!value.trim()||value!==formValue(form,"confirm_password")){
        error.textContent="10자 이상의 동일한 비밀번호를 입력하세요.";return;
      }
      save.disabled=true;error.textContent="";
      try{
        const checked=await state.db.auth.getUser();
        if(accessLocked||state.user!==owner||state.profile!==profile||!dialog.open||!save.isConnected)return;
        if(checked.error||checked.data?.user?.id!==owner.id||!checked.data.user.email_confirmed_at){
          error.textContent="본인 인증 상태를 다시 확인하세요.";return;
        }
        const updated=await state.db.auth.updateUser({password:value});
        if(accessLocked||state.user!==owner||state.profile!==profile||!dialog.open||!save.isConnected)return;
        if(updated.error){error.textContent="비밀번호를 저장하지 못했습니다. 다시 확인해 주세요.";return;}
        dialog.close();message("본인 비밀번호를 설정했습니다. 관리자 승인 후 로그인할 수 있습니다.");
      }catch{if(dialog.open&&save.isConnected)error.textContent="저장 결과를 확인하지 못했습니다. 다시 로그인하거나 재설정 기능을 이용하세요.";}
      finally{save.disabled=false;}
    };
    dialog.showModal();
  }
  async function init(){
    if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(cfg.url||"")||!/^sb_publishable_|^eyJ/.test(cfg.publishableKey||"")||!window.supabase){
      show("setup");return;
    }
    const observer=window.EorapPracticumObserver;
    if(observer?.enabled()){
      show("observer");
      const guestSwitch=el("a","실습생 공간 둘러보기","btn");
      guestSwitch.href="./trainee.html?mode=observer&guest=1";
      guestSwitch.hidden=true;
      const guideSwitch=el("a","직원·기관 안내서 둘러보기","btn");
      guideSwitch.href="./?guest=1#home";guideSwitch.hidden=true;
      $("logout").before(guestSwitch,guideSwitch);
      function clearGuest(){
        if(!state.guest)return;
        state.guest=false;state.db=null;state.profile=null;state.user=null;
        state.rows=[];state.cohorts=[];state.institutions=[];
        $("content").replaceChildren();$("tabs").replaceChildren();
        $("identity").textContent="";$("logout").classList.add("hidden");guestSwitch.hidden=true;guideSwitch.hidden=true;
        const dialog=$("editor");if(dialog.open)dialog.close();$("editor-form").replaceChildren();
        document.querySelectorAll(".pr-print-only").forEach(n=>n.remove());
        show("observer");
      }
      await observer.start($("observer"),cfg,"dashboard",null,{
        clear:clearGuest,
        async mount(_,session){
          const {createGuestClient}=await import("./bridge-guest.mjs?v=1");
          const guest=await createGuestClient("manager");
          if(!session.active())return;
          Object.assign(state,{db:guest.db,user:{id:guest.profile.user_id},profile:guest.profile,
            institutions:[guest.org],filter:guest.org.id,tab:"summary",guest:true,manualEditor:false});
          $("identity").textContent="게스트 체험 · 기관관리자";
          $("logout").classList.remove("hidden");guestSwitch.hidden=false;guideSwitch.hidden=false;
          $("logout").onclick=session.logout;
          $("center-filter").onchange=async e=>{state.filter=e.target.value;await load();};
          $("close-editor").onclick=()=>$("editor").close();
          $("export").onclick=()=>message("게스트는 예시 자료를 조회하는 계정입니다. 다운로드는 정식 직원 계정에서 이용해 주세요.",true);
          show("app");buildNavigation();await load();
        }
      });
      return;
    }
    const recoveryHash=new URLSearchParams(location.hash.slice(1));
    let recoveryToken=recoveryHash.get("type")==="recovery"?recoveryHash.get("access_token"):null;
    staffRecoveryActive=recoveryHash.get("type")==="recovery";
    state.db=window.supabase.createClient(cfg.url,cfg.publishableKey);
    let recoveryFormOpen=false;
    async function leaveRecovery(){
      try{const result=await state.db.auth.signOut({scope:"local"});if(result.error)throw result.error;location.replace(location.pathname);}
      catch{message("복구 세션 종료에 실패했습니다. 다시 시도해 주세요.",true);}
    }
    function openRecoveryForm(){
      if(recoveryFormOpen)return;
      recoveryFormOpen=true;staffRecoveryActive=true;recoveryToken=null;
      show("login");$("identity").textContent="";$("logout").classList.add("hidden");$("content").replaceChildren();
      const dialog=$("editor"),form=$("editor-form");form.replaceChildren();
      $("editor-title").textContent="새 비밀번호 설정";
      const newPassword=field("새 비밀번호(10자 이상)","password","","new_password");
      newPassword.querySelector("input").minLength=10;
      const input=newPassword.querySelector("input");input.required=true;input.autocomplete="new-password";
      const error=el("p","","muted");error.setAttribute("role","status");
      const save=el("button","변경 후 다시 로그인","btn primary");save.type="submit";form.append(newPassword,error,save);
      form.onsubmit=async e=>{
        e.preventDefault();if(save.disabled||!form.reportValidity())return;save.disabled=true;
        try{const result=await state.db.auth.updateUser({password:formValue(form,"new_password")});
          if(result.error){error.textContent="비밀번호 변경 실패: "+result.error.message;return;}
          input.value="";error.textContent="비밀번호를 변경했습니다. 다시 로그인해 주세요.";await leaveRecovery();
        }catch{error.textContent="비밀번호 변경 결과를 확인하지 못했습니다. 다시 시도해 주세요.";}
        finally{save.disabled=false;}
      };
      if(!dialog.open)dialog.showModal();
    }
    $("editor").addEventListener("cancel",event=>{if(recoveryFormOpen){event.preventDefault();void leaveRecovery();}});
    $("center-filter").addEventListener("change",async e=>{state.filter=e.target.value;await load();});
    $("close-editor").addEventListener("click",()=>{if(recoveryFormOpen){void leaveRecovery();return;}$("editor").close();});
    $("export").addEventListener("click",exportCurrent);
    $("logout").addEventListener("click",async()=>{
      try {
        const result=await state.db.auth.signOut();
        if(result.error)throw result.error;
        location.reload();
      }catch{
        message("로그아웃을 완료하지 못했습니다. 다시 시도해 주세요.",true);
      }
    });
    $("login-form").addEventListener("submit",async e=>{
      e.preventDefault();message("");
      const email=$("email").value.trim(),password=$("password").value;
      $("password").value="";
      try {
        const result=await state.db.auth.signInWithPassword({email,password});
        if(result.error){
          message(result.error.status===429?"로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요.":"로그인 정보를 확인해 주세요.",true);
          return;
        }
        staffRecoveryActive=false;recoveryToken=null;
        await loadProfile();
      }catch{message("로그인 또는 접속 확인을 완료하지 못했습니다. 다시 시도해 주세요.",true);}
    });
    $("signup").addEventListener("click",async()=>{
      if(!$("login-form").reportValidity())return;
      const email=$("email").value.trim();
      if($("password").value.length<10){message("계정 신청 비밀번호는 10자 이상으로 설정해 주세요.",true);return;}
      if(!/^[^\s@]+@bwyf\.or\.kr$/i.test(email)){
        message("@bwyf.or.kr 기관 업무용 이메일로 신청해 주세요.",true);return;
      }
      const result=await state.db.auth.signUp({
        email,password:$("password").value,
        options:{emailRedirectTo:location.origin+location.pathname}
      });$("password").value="";
      message(result.error?"계정 신청 실패: "+result.error.message:"확인 이메일을 발송했습니다. 이메일 확인 후 관리자 승인을 기다려 주세요.",!!result.error);
    });
    $("reset").addEventListener("click",async()=>{
      const email=$("email");if(!email.reportValidity())return;
      const result=await state.db.auth.resetPasswordForEmail(email.value.trim(),{
        redirectTo:location.origin+location.pathname
      });message(result.error?"재설정 요청 실패: "+result.error.message:"비밀번호 재설정 메일을 확인해 주세요.",!!result.error);
    });
    $("pending-password").addEventListener("click",openPendingPassword);
    $("access-retry").addEventListener("click",checkStaffAccess);
    window.setInterval(checkStaffAccess,60000);
    window.addEventListener("focus",checkStaffAccess);
    document.addEventListener("visibilitychange",checkStaffAccess);
    state.db.auth.onAuthStateChange(event=>{
      if(event==="TOKEN_REFRESHED")setTimeout(checkStaffAccess,0);
      if(event==="SIGNED_OUT"){
        show("login");
        $("identity").textContent="";
        $("logout").classList.add("hidden");
        $("content").replaceChildren();
        $("tabs").replaceChildren();
        $("role-info").textContent="";
        const dialog=$("editor"),form=$("editor-form");
        if(dialog.open)dialog.close();
        form.replaceChildren();form.onsubmit=null;
        $("editor-title").textContent="";
        document.querySelectorAll(".pr-print-only").forEach(node=>node.remove());
        Object.assign(state,{user:null,profile:null,institutions:[],cohorts:[],rows:[],manualEditor:false,manualChapterId:null,todayTask:null,tab:"summary",filter:"all"});
        // Full reload discards stale asynchronous render state after sign-out.
        location.reload();
        return;
      }
      if(event!=="PASSWORD_RECOVERY")return;
      staffRecoveryActive=true;
      setTimeout(openRecoveryForm,0);
    });
    if(staffRecoveryActive){
      show("login");
      try{
        const session=await state.db.auth.getSession();
        if(!recoveryFormOpen&&recoveryToken&&session.data?.session?.access_token===recoveryToken)openRecoveryForm();
        else if(!recoveryFormOpen)message("비밀번호 설정 링크를 확인 중입니다. 설정창이 나타나지 않으면 새 재설정 메일을 요청하세요.");
      }catch{message("비밀번호 복구 세션 확인 실패. 새 재설정 메일을 요청하세요.",true);}
      recoveryToken=null;
      return;
    }
    try{await loadProfile();}catch(e){message("접속 확인 실패: "+e.message,true);show("login");}
  }
  document.addEventListener("DOMContentLoaded",init);
})();


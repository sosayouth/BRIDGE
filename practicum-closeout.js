(() => {
  "use strict";
  // This is an administrative *record of actions*, never an automatic determination of qualifications.
  const steps = Object.freeze([
    ["discrepancy_reviewed","출결·일지 불일치 확인"],
    ["evaluation_sent","실습평가서 발송"],
    ["official_registered","공식 이력 등록"],
    ["certificate_issued","실습확인서 발급"]
  ]);
  const missingRpc = code => code === "PGRST202" || code === "42883" || code === "PGRST204";
  function stepState(items,person,stage) {
    const record=(Array.isArray(items)?items:[]).find(x=>x.person_id===person&&x.stage===stage);
    return record||{person_id:person,stage,status:"pending",revision:0,
      evidence_ref:null,event_date:null,note:"",changed_at:null};
  }
  function stageWarnings(items,person) {
    const done=steps.map(([stage])=>stepState(items,person,stage).status==="recorded");
    const warnings=[];
    if(done.slice(1).some((value,index)=>value&&!done[index]))
      warnings.push("앞 단계가 재검토로 전환되었습니다. 후속 처리 근거를 다시 확인해 주세요.");
    return warnings;
  }
  function readiness(row) {
    const totals=row?.totals||{days:0,minutes:0,checkDays:0,shortfall:""};
    const outstanding=Number(row?.outstanding)||0;
    const notes=[];
    if(totals.shortfall)notes.push(totals.shortfall);
    if(totals.checkDays)notes.push("일별 시간 확인 "+totals.checkDays+"일");
    if(outstanding)notes.push("미완료 일지·보고서 "+outstanding+"건");
    // No "ready" state is interpreted as a government-issued or university-approved certificate.
    return {reviewNeeded:notes.length>0,notes};
  }
  // Printable checklist only: no external action or storage is implied.
  function administrativeChecklist(row, crossCheck, today, endDate) {
    const totals=row?.totals;
    const validTotals=totals && Number.isInteger(totals.days) && Number.isInteger(totals.minutes) &&
      Number.isInteger(totals.targetMinutes) && totals.targetMinutes>=7800 &&
      totals.days>=0 && totals.minutes>=0 && Number.isInteger(totals.checkDays) && totals.checkDays>=0 &&
      typeof totals.shortfall==="string" && Number.isInteger(row.outstanding) && row.outstanding>=0;
    const numericClear=Boolean(validTotals && totals.days>=15 && totals.minutes>=totals.targetMinutes &&
      totals.checkDays===0 && !totals.shortfall && row.outstanding===0);
    const crossClear=Boolean(crossCheck?.available===true && crossCheck.needsVerification===false);
    const ended=typeof today==="string" && typeof endDate==="string" && /^\d{4}-\d{2}-\d{2}$/.test(today) &&
      /^\d{4}-\d{2}-\d{2}$/.test(endDate) && today>=endDate;
    const firstStatus=!validTotals ? "집계 확인 필요" : !numericClear ? "기록 보완 필요" :
      !crossCheck?.available ? "교차점검 미확인" : !crossClear ? "추가 확인 필요" :
      !ended ? "종료 일정 확인" : "조회 자료 추가 경고 없음";
    return [
      {title:"실습기록 및 교차점검",status:firstStatus,evidence:"출석부·일지·보고서·정정 내역 및 종료 일정"},
      {title:"실습평가 및 평가서 작성·검토",status:"담당자 확인 필요",evidence:"지도자 평가서·기관 승인 증빙"},
      {title:"실습평가서 발송",status:"실제 처리 확인 필요",evidence:"대학 등 제출처·발송일·내부 증빙번호"},
      {title:"공식 이력 등록",status:"실제 처리 확인 필요",evidence:"공식 시스템 등록일·확인 증빙"},
      {title:"실습확인서 발급",status:"실제 처리 확인 필요",evidence:"발급일·발급 또는 전달 확인 증빙"},
      {title:"종료 후 권한 및 기록관리",status:"담당자 확인 필요",evidence:"접근권한 회수·보존 분류 및 승인 근거"}
    ];
  }
  function mount({db,cohort,rows}) {
    const ui=window.EorapPracticum;
    const {el,layout,button,field,input,select,panel,message,rpc}=ui;
    const notice=el("p");
    notice.hidden=true;
    const content=el("div");
    const root=panel(el("h3","실습 마감 처리 이력"),el("p",
      "출결 확인·평가서 발송·공식 이력 등록·확인서 발급을 구분해 기록합니다. 자동 이수 확정 기능이 아닙니다.","pr-muted"),
    notice,content);
    let available=false,records=[],person=rows[0]?.person?.id||"",viewId=0;
    const learner=select(rows.map(row=>[row.person.id,row.person.name]),person);
    const actions=el("div");
    const historyBox=el("div");
    const recordBy=stage=>stepState(records,person,stage);
    const errText=error=>error?.message&&/^[가-힣]/.test(error.message)
      ? error.message:"서버 마감기록을 확인하지 못했습니다. 다시 시도해 주세요.";

    function draw() {
      const selected=rows.find(row=>row.person.id===person);
      actions.replaceChildren();
      historyBox.replaceChildren();
      content.replaceChildren(
        field("마감 확인 대상 실습생",learner),
        ...(!selected?[el("p","실습생 명단이 없습니다.","pr-muted")]:[
          el("p","지도자 검토 완료 "+selected.totals.days+"일 · "+ui.formatMinutes(selected.totals.minutes)),
          el("p",readiness(selected).notes.join(" · ")||"일수·시간·일지 건수에 추가 경고 없음",
            readiness(selected).reviewNeeded?"pr-alert":"pr-note")
        ]),
        ...stageWarnings(records,person).map(note=>el("p",note,"pr-alert")));
      if(!available) {
        const preview=el("ol");
        for(const [,title] of steps)preview.append(el("li",title+" · 서버 기록 미설치","pr-muted"));
        content.append(el("p","영구 이력 저장 기능은 운영 DB 반영·승인 전입니다. 현재 마감 점검표는 인쇄할 수 있지만, 여기서 처리 이력을 저장하지는 않습니다.","pr-muted"),preview);
        return;
      }
      if(!selected)return;
      const stepsBox=layout("pr-grid");
      for(const [stage,title] of steps) {
        const entry=recordBy(stage);
        const card=layout("pr-card");
        const status=entry.status==="recorded"?"처리 기록 있음":"미기록·재검토";
        const titleBlock=el("h4",title+" · "+status);
        const desc=el("p",entry.status==="recorded"
          ? ["처리일 "+(entry.event_date||"—"),"증빙번호 "+(entry.evidence_ref||"—"),
             "개정 "+entry.revision].join(" · ")
          : "개정 "+entry.revision+" · 작성자 확인이 필요한 단계","pr-muted");
        const note=el("textarea");
        note.maxLength=500;
        note.placeholder="확인 내용 10~500자. 개인정보·비밀번호·링크를 입력하지 마세요.";
        const date=input("date");
        const evidence=input("text");
        evidence.maxLength=80;
        evidence.placeholder="내부 증빙번호 (영문·숫자·점·하이픈·밑줄)";
        const statusSelection=select([
          ["recorded","처리 증빙 등록"],["pending","재검토 요청 기록"]],entry.status==="recorded"?"pending":"recorded");
        const controls=layout("pr-row",button("처리 이력 저장",async e=>{
          const target=e.currentTarget;
          const nextStatus=statusSelection.value;
          const newNote=note.value.trim();
          if(newNote.length<10||newNote.length>500) {
            message(notice,"확인 내용은 10~500자로 작성해 주세요.",true);return;
          }
          if(nextStatus==="recorded"&&(!evidence.value.trim()||!date.value)){
            message(notice,"처리일과 내부 증빙번호를 입력해 주세요.",true);return;
          }
          target.disabled=true;
          message(notice,"");
          const who=person;
          try {
            const args={
              p_person:who,p_stage:stage,p_status:nextStatus,
              p_expected_revision:entry.revision,
              p_evidence_ref:nextStatus==="recorded"?evidence.value.trim():null,
              p_event_date:nextStatus==="recorded"?date.value:null,
              p_note:newNote
            };
            await rpc(db,"closeout_record",args);
            if(who!==person)return;
            await refresh();
            message(notice,"담당자 마감 처리 이력을 저장했습니다. 이 기록은 공식 이수 확정이 아닙니다.");
          } catch(error){message(notice,errText(error),true);}
          finally {target.disabled=false;}
        }));
        const dateField=field("행정 처리일",date);
        const evidenceField=field("내부 증빙번호",evidence);
        const updateControls=()=>{
          const needed=statusSelection.value==="recorded";
          dateField.hidden=!needed;
          evidenceField.hidden=!needed;
        };
        statusSelection.addEventListener("change",updateControls);
        updateControls();
        card.append(titleBlock,desc,field("처리 상태",statusSelection),
          field("담당자 확인·조치 내용",note),dateField,evidenceField,controls);
        stepsBox.append(card);
      }
      content.append(stepsBox);
      const inspect=button("변경 이력 조회",async e=>{
        e.currentTarget.disabled=true;
        const who=person;
        try{
          const history=await rpc(db,"closeout_history",{p_person:who});
          if(who!==person)return;
          historyBox.replaceChildren();
          if(!Array.isArray(history)||history.length===0)
            historyBox.append(el("p","아직 저장된 처리 이력이 없습니다.","pr-muted"));
          else {
            historyBox.append(el("h4","변경 이력 (최근 100건)"));
            const list=el("ol");
            for(const item of history) {
              const title=steps.find(([key])=>key===item.stage)?.[1]||item.stage;
              list.append(el("li",title+" · "+(item.status==="recorded"?"처리":"재검토")
                +" · "+(item.event_date||"처리일 미입력")
                +" · 개정 "+item.revision+" · 처리자 "+String(item.actor_user_id||"").slice(0,8)
                +" · 등록시각 "+(item.occurred_at||"—")
                +" · 증빙 "+(item.evidence_ref||"—")+" · "+(item.note||""), "pr-muted"));
            }
            historyBox.append(list);
          }
        } catch(error){message(notice,errText(error),true);}
        finally{e.currentTarget.disabled=false;}
      });
      actions.append(inspect);
      content.append(actions,historyBox);
    }
    async function refresh() {
      const key=++viewId;
      const {data,error}=await db.rpc("practicum_closeout_list",{p_cohort:cohort.id});
      if(key!==viewId)return;
      if(error) {
        available=false;
        if(missingRpc(error.code)){records=[];draw();return;}
        message(notice,errText(error),true);
        records=[];draw();return;
      }
      if(!data||!Array.isArray(data.items)){
        available=false;
        message(notice,"마감기록 서버 응답형식을 확인해 주세요.",true);
        records=[];draw();return;
      }
      records=data.items;
      available=true;
      draw();
    }
    learner.addEventListener("change",()=>{person=learner.value;viewId++;draw();});
    content.append(el("p","마감 처리 기록 기능을 확인 중입니다.","pr-muted"));
    refresh().catch(error=>{available=false;message(notice,errText(error),true);draw();});
    return root;
  }
  window.EorapCloseout=Object.freeze({steps,stepState,stageWarnings,readiness,administrativeChecklist,mount});
})();
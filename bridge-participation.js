(() => {
  "use strict";
  const {el,layout,button,field,input,select,panel}=window.EorapPracticum;
  const kinds=[["ot","첫날 OT 질문"],["specialty","특성화 교육 선호도"],["visit","기관 방문 선호도"],["mid","중간평가"],["final","종결평가·만족도"],["custom","기타 설문"]];
  const types=[["text","자유 응답"],["single","단일 선택"],["rank","선호 순위 (최대 3개)"],["scale","5점 척도"]];
  const statuses=[["received","접수"],["reviewing","검토 중"],["planned","반영 예정"],["done","반영 완료"],["closed","종결"]];
  const categories=[["bug","오류"],["inconvenience","불편 사항"],["idea","개선 아이디어"],["other","기타"]];
  const labels=(pairs,val)=>pairs.find(([k])=>k===val)?.[1]||val;
  const date=v=>v?new Date(v).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"}):"제한 없음";
  const txt=(v="",max=2000)=>{const t=el("textarea");t.value=v;t.maxLength=max;t.rows=3;return t;};
  const check=(v=false)=>{const c=input("checkbox");c.checked=v;return c;};
  const dateInput=v=>input("datetime-local",v?new Date(new Date(v).getTime()+9*3600000).toISOString().slice(0,16):"");
  const iso=v=>v?v+":00+09:00":null;
  const card=(...children)=>layout("bridge-part-card",...children);
  async function call(db,action,data={}){const result=await db.rpc("bridge_participation",{p_action:action,p_data:data});if(result.error)throw result.error;return result.data;}
  function action(region,label,work,primary=false){
    const b=button(label,async()=>{b.disabled=true;try{await work();}catch(e){region.textContent=e?.message||"처리하지 못했습니다. 다시 시도해 주세요.";}finally{b.disabled=false;}},primary);return b;
  }
  function errorLine(){const p=el("p",null,"bridge-part-status");p.setAttribute("role","status");return p;}
  function asyncRegion(work){const root=layout("bridge-part");const status=errorLine();root.append(status);status.textContent="불러오는 중…";queueMicrotask(async()=>{try{await work(root,status);status.textContent="";}catch(e){status.textContent=e?.message||"조회하지 못했습니다.";}});return root;}
  function studentSurvey(db,person){return asyncRegion(async(root,status)=>{
    const rows=await call(db,"student_list",{person})||[];
    if(!rows.length){root.append(card(el("h2","아직 참여할 설문이 없어요"),el("p","교육 신청이나 평가가 열리면 이곳에서 참여할 수 있어요.")));return;}
    for(const s of rows){
      const section=card(el("h2",s.title),el("p",labels(kinds,s.kind)+" · "+(s.answered?"응답 완료":s.available?"참여 가능":"참여 기간 아님")),el("p","마감: "+date(s.closes_at)));
      if(s.anonymous)section.append(el("p","종료 후 5명 이상 참여하면 관리자는 응답자 정보 없이 문항별 결과와 자유 응답을 확인합니다. 이름, 연락처 등 본인이나 타인을 알아볼 수 있는 정보는 적지 마세요."));
      const fields=[];
      for(const q of s.questions){
        const val=s.answers?.[q.id];let controls,read;
        if(q.type==="text"){const t=txt(val||"");t.disabled=!s.available;controls=t;read=()=>t.value.trim();}
        else if(q.type==="rank"){
          const opts=[["","선택 안 함"],...q.options.map(x=>[x,x])];
          const selects=Array.from({length:Math.min(3,q.options.length)},(_,i)=>{const c=select(opts,val?.[i]||"");c.disabled=!s.available;return c;});
          controls=layout("bridge-part-stack",...selects.map((c,i)=>field((i+1)+"순위",c)));read=()=>selects.map(c=>c.value).filter(Boolean);
        }else{
          const opts=q.type==="scale"?[1,2,3,4,5].map(v=>[String(v),String(v)+"점"+(v===1?" (전혀 그렇지 않다)":v===5?" (매우 그렇다)":"")]):q.options.map(x=>[x,x]);
          const c=select([["","선택하세요"],...opts],val==null?"":String(val));c.disabled=!s.available;controls=c;read=()=>c.value?(q.type==="scale"?Number(c.value):c.value):null;
        }
        fields.push([q,read]);if(q.type==="rank")section.append(el("h3",q.label+(q.required?" *":"")),controls);else section.append(field(q.label+(q.required?" *":""),controls));
      }
      const info=errorLine();section.append(info);
      if(s.available)section.append(action(info,s.answered?"응답 수정":"응답 제출",async()=>{
        const answers=Object.fromEntries(fields.map(([q,read])=>[q.id,read()]));
        await call(db,"submit",{person,id:s.id,answers});s.answered=true;info.textContent="응답을 저장했어요. 참여해 주셔서 고마워요!";section.querySelector("p").textContent=labels(kinds,s.kind)+" · 응답 완료";
      },true));
      root.append(section);
    }
  });}
  const preset=kind=>{
    const q=(label,type="text",options=[],required=false)=>({label,type,options,required});
    if(kind==="ot")return [q("실습 과정에서 궁금한 점이 있나요?"),q("이번 실습에서 기대하는 것은 무엇인가요?"),q("걱정되거나 도움이 필요한 점이 있나요?")];
    if(kind==="specialty"||kind==="visit")return [q(kind==="visit"?"방문하고 싶은 기관을 선택해 주세요.":"참여하고 싶은 특성화 프로그램을 선택해 주세요.","rank",[],true)];
    if(kind==="mid"||kind==="final")return ["실습 목표를 이해하고 있다.","청소년기관의 역할을 이해한다.","실습을 통해 현장 역량이 향상되었다.","실습 운영과 지원에 만족한다."].map(x=>q(x,"scale",[],true));
    return [q("문항을 입력하세요.")];
  };
  function surveyEditor(root,db,org,cohorts,reload,existing){
    const s=existing||{};const kind=select(kinds,s.kind||"ot"),title=input("text",s.title||"");title.maxLength=120;
    const scope=select([["","전체 차수"],...cohorts.map(c=>[c.id,c.name])],s.cohort_id||"");
    const anonymous=check(s.anonymous),opens=dateInput(s.opens_at),closes=dateInput(s.closes_at);
    const questions=layout("bridge-part-stack");let entries=[];
    const add=(q={label:"",type:"text",options:[],required:false})=>{
      const label=input("text",q.label),type=select(types,q.type),options=txt((q.options||[]).join("\n"),3000),required=check(q.required);
      const optionField=field("선택지 (한 줄에 하나씩)",options);const row=card(field("질문",label),field("응답 유형",type),optionField,field("필수 응답",required));
      const choose=()=>optionField.hidden=!["single","rank"].includes(type.value);type.addEventListener("change",choose);choose();
      const entry={row,read:()=>({label:label.value.trim(),type:type.value,options:options.value.split("\n").map(x=>x.trim()).filter(Boolean),required:required.checked})};
      row.append(button("문항 삭제",()=>{entries=entries.filter(e=>e!==entry);row.remove();}));entries.push(entry);questions.append(row);
    };
    const reset=()=>{entries=[];questions.replaceChildren();preset(kind.value).forEach(add);anonymous.checked=["mid","final"].includes(kind.value);title.value=labels(kinds,kind.value);};
    if(existing)s.questions.forEach(add);else reset();
    const status=errorLine();
    const form=card(el("h2",existing?"설문 수정":"새 설문 만들기"),field("설문 유형",kind),button("유형별 기본 문항 불러오기",()=>{if(confirm("현재 문항을 기본 문항으로 바꿀까요?"))reset();}),field("설문 제목",title),field("대상 차수",scope),field("익명 설문 (자유 응답 포함)",anonymous),field("공개 시작 (한국시간)",opens),field("마감 (한국시간)",closes),questions,button("문항 추가",()=>add()),status,
      action(status,"초안 저장",async()=>{await call(db,"save_survey",{id:s.id||null,institution:org,cohort:scope.value||null,title:title.value,kind:kind.value,anonymous:anonymous.checked,opens:iso(opens.value),closes:iso(closes.value),questions:entries.map((e,i)=>({id:"q"+(i+1),...e.read()}))});await reload();},true));
    root.replaceChildren(form);
  }
  function csv(name,rows){
    const esc=v=>{let t=String(v??"");if(/^[=+\-@\t\r\n]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};
    const url=URL.createObjectURL(new Blob(["\ufeff"+rows.map(row=>row.map(esc).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const a=el("a");a.href=url;a.download=name+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function renderResults(root,s,r){
    root.replaceChildren(el("h3","응답 현황"),el("p","응답 "+r.count+" / 대상 "+r.total+"명"));
    if(r.suppressed){root.append(el("p","익명 설문은 종료 후 5명 이상 응답한 경우에만 결과를 표시합니다."));return;}
    const rows=[["문항","선택","응답 수","1순위","평균"]];
    const anonymousTexts=[["문항","자유 응답"]];
    for(const q of r.stats||[]){
      const block=card(el("h4",q.label));
      if(s.anonymous&&q.type==="text"){
        block.append(el("p","자유 응답 "+(q.texts||[]).length+"건"));
        for(const val of q.texts||[]){block.append(el("p",val,"bridge-part-text"));anonymousTexts.push([q.label,val]);}
      }
      if(q.average!=null)block.append(el("p","평균 "+q.average+" / 5점"));
      for(const c of q.counts||[]){block.append(el("p",c.option+" · "+c.count+"명"+(q.type==="rank"?" (1순위 "+c.first+"명)":"")));rows.push([q.label,c.option,c.count,q.type==="rank"?c.first:"",q.average]);}
      root.append(block);
    }
    root.append(button("집계 CSV 저장",()=>csv("BRIDGE_설문집계",rows)));
    if(s.anonymous&&anonymousTexts.length>1)root.append(button("익명 자유 응답 CSV 저장",()=>csv("BRIDGE_익명자유응답",anonymousTexts)));
    if(!s.anonymous){
      const raw=[["이름","기관","제출 시각",...s.questions.map(q=>q.label)]];
      const keywords=new Map();
      for(const entry of r.responses||[]){
        const c=card(el("h4",entry.name||"이름 미확인"));
        for(const q of s.questions){const val=entry.answers?.[q.id];c.append(el("p",q.label+": "+(Array.isArray(val)?val.join(" → "):val??"미응답")));if(q.type==="text")for(const word of String(val||"").match(/[가-힣]{2,}|[a-zA-Z]{3,}/g)||[])keywords.set(word,(keywords.get(word)||0)+1);}
        root.append(c);raw.push([entry.name,entry.institution,entry.submitted_at,...s.questions.map(q=>Array.isArray(entry.answers?.[q.id])?entry.answers[q.id].join(" → "):entry.answers?.[q.id])]);
      }
      if(keywords.size)root.prepend(el("p","반복 키워드: "+[...keywords].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([k,v])=>k+" "+v+"회").join(" · ")));
      root.append(button("응답 CSV 저장",()=>csv("BRIDGE_설문응답",raw)));
    }
  }
  function staffSurvey(db,org,cohorts){
    const root=layout("bridge-part");const status=errorLine(),editor=layout("bridge-part-stack"),list=layout("bridge-part-stack");root.append(el("h2","교육·설문·평가"),el("p","조회 기관에 설문을 생성합니다. 전체 기관 선택 시 모든 기관에 적용됩니다."),button("새 설문 만들기",()=>surveyEditor(editor,db,org,cohorts,reload),true),status,editor,list);
    async function reload(){editor.replaceChildren();list.replaceChildren();const rows=await call(db,"staff_list")||[];
      for(const s of rows.filter(s=>org==="all"?s.institution_id==null:s.institution_id===org)){
        const result=layout("bridge-part-stack");const info=errorLine();const c=card(el("h3",s.title),el("p",labels(kinds,s.kind)+" · "+({draft:"초안",published:"게시",closed:"종료"}[s.status])+" · "+(s.anonymous?"익명 설문":"기명 응답")),el("p","마감: "+date(s.closes_at)),info);
        if(s.status==="draft")c.append(button("수정",()=>surveyEditor(editor,db,org,cohorts,reload,s)),action(info,"게시",async()=>{if(confirm("실습생에게 이 설문을 게시할까요?")){await call(db,"publish",{id:s.id});await reload();}},true));
        if(s.status==="published")c.append(action(info,"종료",async()=>{if(confirm("응답 기간을 종료할까요?")){await call(db,"close",{id:s.id});await reload();}}));
        c.append(action(info,"결과 조회·새로고침",async()=>renderResults(result,s,await call(db,"results",{id:s.id}))),result);list.append(c);
      }
      if(!list.children.length)list.append(el("p","등록된 설문이 없습니다."));
    }
    queueMicrotask(()=>reload().catch(e=>status.textContent=e.message));return root;
  }
  function suggestions(db,person,manage=false){
    const root=layout("bridge-part");const info=errorLine(),category=select(categories,"idea"),title=input("text"),body=txt("",3000),list=layout("bridge-part-stack");title.maxLength=120;
    root.append(card(el("h2","의견 보내기"),el("p","작은 불편이나 아이디어도 좋아요. 함께 더 나은 BRIDGE를 만들어 봐요."),field("구분",category),field("제목",title),field("내용 (개인정보 제외)",body),info,action(info,"보내기",async()=>{await call(db,"suggestion_add",{person,category:category.value,title:title.value,body:body.value});title.value="";body.value="";info.textContent="접수되었습니다. 감사합니다!";await reload();},true)),el("h2",manage?"접수·처리 현황":"내가 보낸 의견"),list);
    async function reload(){const rows=await call(db,"suggestion_list",{person})||[];list.replaceChildren();
      for(const s of rows){const c=card(el("h3",s.title),el("p",labels(categories,s.category)+" · "+labels(statuses,s.status)+" · "+date(s.created_at)),el("p",s.body,"bridge-part-text"));if(s.reply)c.append(el("p","관리자 답변: "+s.reply,"bridge-part-text"));
        if(manage){const status=select(statuses,s.status),reply=txt(s.reply,3000),notice=errorLine();c.append(field("처리 상태",status),field("답변",reply),notice,action(notice,"처리 저장",async()=>{await call(db,"suggestion_update",{id:s.id,status:status.value,reply:reply.value});await reload();}));}
        list.append(c);
      }if(!list.children.length)list.append(el("p","접수된 의견이 없습니다."));
    }queueMicrotask(()=>reload().catch(e=>info.textContent=e.message));return root;
  }
  window.BridgeParticipation={studentSurvey,staffSurvey,suggestions};
})();

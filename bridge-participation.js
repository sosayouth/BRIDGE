(() => {
  "use strict";
  const {el,layout,button,field,input,select,panel}=window.EorapPracticum;
  const kinds=[["ot","첫날 OT 질문"],["specialty","특성화 교육 선호도"],["visit","기관 방문 선호도"],["mid","중간평가"],["final","종결평가·만족도"],["custom","기타 설문"]];
  const types=[["short","단답형"],["text","장문형"],["single","단일 선택"],["multi","복수 선택"],["rank","선호 순위"],["scale","척도 평가"],["section","구역 제목·설명"]];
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
  function questionControl(q,val,disabled=false){
    if(q.type==="section")return {node:layout("bridge-part-section",el("h3",q.label),...(q.description?[el("p",q.description,"bridge-part-text")]:[])),read:null};
    let controls,read;
    if(q.type==="text"||q.type==="short"){
      const t=q.type==="short"?input("text",val||""):txt(val||"");t.maxLength=q.type==="short"?300:2000;t.disabled=disabled;controls=t;read=()=>t.value.trim();
    }else if(q.type==="multi"){
      const checks=q.options.map(opt=>{const c=check(Array.isArray(val)&&val.includes(opt));c.disabled=disabled;return [opt,c];});
      controls=layout("bridge-part-choices",...checks.map(([opt,c])=>field(opt,c)));read=()=>checks.filter(([,c])=>c.checked).map(([opt])=>opt);
    }else if(q.type==="rank"){
      const opts=[["","선택 안 함"],...q.options.map(x=>[x,x])];
      const selects=Array.from({length:Math.min(q.rank_max||3,q.options.length)},(_,i)=>{const c=select(opts,val?.[i]||"");c.disabled=disabled;return c;});
      controls=layout("bridge-part-stack",...selects.map((c,i)=>field((i+1)+"순위",c)));read=()=>selects.map(c=>c.value).filter(Boolean);
    }else if(q.type==="scale"){
      const max=q.scale_max||5;const c=select([["","선택하세요"],...Array.from({length:max},(_,i)=>[String(i+1),String(i+1)+"점"+(i===0?" ("+(q.min_label||"전혀 그렇지 않다")+")":i===max-1?" ("+(q.max_label||"매우 그렇다")+")":"")])],val==null?"":String(val));c.disabled=disabled;
      controls=c;read=()=>c.value?Number(c.value):null;
    }else{
      const c=select([["","선택하세요"],...(q.options||[]).map(x=>[x,x])],val==null?"":String(val));c.disabled=disabled;controls=c;read=()=>c.value||null;
    }
    if(controls.matches?.("input,textarea,select"))controls.setAttribute("aria-label",q.label);
    return {node:layout("bridge-part-question",el("h4",q.label+(q.required?" *":"")),...(q.description?[el("p",q.description,"bridge-part-text")]:[]),controls),read};
  }
  function studentSurvey(db,person){return asyncRegion(async(root,status)=>{
    const rows=await call(db,"student_list",{person})||[];
    if(!rows.length){root.append(card(el("h2","아직 참여할 설문이 없어요"),el("p","교육 신청이나 평가가 열리면 이곳에서 참여할 수 있어요.")));return;}
    for(const s of rows){
      const headline=el("p",labels(kinds,s.kind)+" · "+(s.answered?"응답 완료":s.available?"참여 가능":"참여 기간 아님"));
      const section=card(el("h2",s.title),headline,el("p","마감: "+date(s.closes_at)));
      if(s.description)section.append(el("p",s.description,"bridge-part-text"));
      if(s.anonymous)section.append(el("p","종료 후 5명 이상 참여하면 관리자는 응답자 정보 없이 문항별 결과와 자유 응답을 확인합니다. 이름, 연락처 등 본인이나 타인을 알아볼 수 있는 정보는 적지 마세요."));
      const fields=[];
      for(const q of s.questions){
        const control=questionControl(q,s.answers?.[q.id],!s.available);
        section.append(control.node);if(control.read)fields.push([q,control.read]);
      }
      const info=errorLine();section.append(info);
      if(s.available)section.append(action(info,s.answered?"응답 수정":"응답 제출",async()=>{
        const answers=Object.fromEntries(fields.map(([q,read])=>[q.id,read()]));
        for(const [q] of fields){const val=answers[q.id];if(q.required&&(val==null||val===""||(Array.isArray(val)&&!val.length)))throw Error("필수 문항: "+q.label);if(q.type==="rank"&&new Set(val).size!==val.length)throw Error("순위는 중복 없이 선택해 주세요: "+q.label);}
        await call(db,"submit",{person,id:s.id,answers});s.answered=true;info.textContent="응답을 저장했어요. 참여해 주셔서 고마워요!";headline.textContent=labels(kinds,s.kind)+" · 응답 완료";
      },true));
      root.append(section);
    }
  });}
  const preset=kind=>{
    const q=(label,type="text",options=[],required=false)=>({label,type,options,required});
    if(kind==="ot")return [q("실습 과정에서 궁금한 점이 있나요?"),q("이번 실습에서 기대하는 것은 무엇인가요?"),q("걱정되거나 도움이 필요한 점이 있나요?")];
    if(kind==="specialty"||kind==="visit")return [q(kind==="visit"?"방문하고 싶은 기관을 선택해 주세요.":"참여하고 싶은 특성화 프로그램을 선택해 주세요.","rank",[],true)];
    if(kind==="mid"||kind==="final")return ["실습 목표를 이해하고 있다.","청소년기관의 역할을 이해한다.","실습을 통해 현장 역량이 향상되었다.","실습 운영과 지원에 만족한다."].map(x=>q(x,"scale",[],true));
    return [q("")];
  };
  function surveyEditor(root,db,org,cohorts,reload,existing,copySource){
    const s=existing||copySource||{};const isCopy=!!copySource;
    const kind=select(kinds,s.kind||"ot"),title=input("text",isCopy?(s.title+" (복사)").slice(0,120):s.title||"");title.maxLength=120;
    const description=txt(s.description||"",2000);
    const scope=select([["","전체 차수"],...cohorts.map(c=>[c.id,c.name])],!isCopy&&cohorts.some(c=>c.id===s.cohort_id)?s.cohort_id:"");
    const anonymous=check(s.anonymous),opens=dateInput(isCopy?null:s.opens_at),closes=dateInput(isCopy?null:s.closes_at);
    const questions=layout("bridge-part-stack");let entries=[];
    const status=errorLine(),preview=layout("bridge-part-stack");preview.hidden=true;
    const summary=el("p","", "bridge-part-count");
    const randomId=()=>("q"+crypto.randomUUID().replaceAll("-","").slice(0,28));
    function refresh(){
      entries.forEach((e,i)=>{e.number.textContent=(i+1)+" / "+entries.length+" · "+(e.type.value==="section"?"구역":"문항");e.up.disabled=i===0;e.down.disabled=i===entries.length-1;questions.append(e.row);});
      summary.textContent="응답 문항 "+entries.filter(e=>e.type.value!=="section").length+"개 · 구역 "+entries.filter(e=>e.type.value==="section").length+"개 / 최대 40개";
    }
    function move(entry,delta){const i=entries.indexOf(entry),j=i+delta;if(j<0||j>=entries.length)return;[entries[i],entries[j]]=[entries[j],entries[i]];refresh();}
    function add(q={label:"",type:"short",options:[],required:false},after=null,duplicate=false){
      if(entries.length>=40){status.textContent="구역 포함 최대 40개까지 작성할 수 있습니다.";return;}
      const label=input("text",q.label||"");label.maxLength=200;
      const type=select(types,q.type||"short"),detail=txt(q.description||"",1000),required=check(!!q.required);
      const scale=select([3,5,7,10].map(v=>[String(v),v+"점"]),String(q.scale_max||5));
      const minLabel=input("text",q.min_label||"전혀 그렇지 않다"),maxLabel=input("text",q.max_label||"매우 그렇다");minLabel.maxLength=maxLabel.maxLength=60;
      const rank=select(Array.from({length:10},(_,i)=>[String(i+1),String(i+1)+"순위까지"]),String(q.rank_max||3));
      const options=layout("bridge-part-stack"),optionInputs=[];
      function addOption(value=""){if(optionInputs.length>=30)return;const inp=input("text",value);inp.maxLength=100;
        const line=layout("bridge-part-option",inp);const item={inp,line};
        line.append(button("삭제",()=>{const i=optionInputs.indexOf(item);if(i>=0)optionInputs.splice(i,1);line.remove();}));optionInputs.push(item);options.append(line);}
      (q.options?.length?q.options:["",""]).forEach(addOption);
      const optionPanel=layout("bridge-part-stack",el("h4","선택지"),options,button("선택지 추가",()=>addOption()));
      const scalePanel=layout("bridge-part-stack",field("척도 범위",scale),field("1점 설명",minLabel),field("최고점 설명",maxLabel));
      const rankPanel=field("최대 선택 순위",rank),requiredPanel=field("필수 응답",required);
      const number=el("strong",""),row=card();const entry={row,type,number,id:!duplicate&&q.id?q.id:randomId(),
        read:()=>{const t=type.value;return {id:entry.id,label:label.value.trim(),description:detail.value.trim(),type:t,options:["single","multi","rank"].includes(t)?optionInputs.map(o=>o.inp.value.trim()).filter(Boolean):[],required:t!=="section"&&required.checked,...(t==="scale"?{scale_max:Number(scale.value),min_label:minLabel.value.trim(),max_label:maxLabel.value.trim()}:{}),...(t==="rank"?{rank_max:Number(rank.value)}:{})};}};
      const up=button("↑ 위로",()=>move(entry,-1)),down=button("↓ 아래로",()=>move(entry,1));entry.up=up;entry.down=down;
      const copy=button("복제",()=>add(entry.read(),entry,true));
      const remove=button("삭제",()=>{if(label.value.trim()&&!confirm("이 문항을 삭제할까요?"))return;entries=entries.filter(e=>e!==entry);row.remove();refresh();});
      row.append(layout("bridge-part-toolbar",number,layout("bridge-part-actions",up,down,copy,remove)),field("응답 유형",type),field("질문 / 구역 제목",label),field("설명 (선택)",detail),optionPanel,scalePanel,rankPanel,requiredPanel);
      const choose=()=>{const t=type.value;optionPanel.hidden=!["single","multi","rank"].includes(t);scalePanel.hidden=t!=="scale";rankPanel.hidden=t!=="rank";requiredPanel.hidden=t==="section";refresh();};
      type.addEventListener("change",choose);
      if(after)entries.splice(entries.indexOf(after)+1,0,entry);else entries.push(entry);choose();
    }
    function replaceQuestions(qs){entries=[];questions.replaceChildren();qs.forEach(q=>add(q,null,isCopy));refresh();}
    function reset(){replaceQuestions(preset(kind.value));anonymous.checked=["mid","final"].includes(kind.value);title.value=labels(kinds,kind.value);}
    if(existing||isCopy)replaceQuestions(s.questions||[]);else reset();
    function readQuestions(validate=true){const qs=entries.map(e=>e.read());if(!validate)return qs;
      if(!title.value.trim())throw Error("설문 제목을 입력하세요.");
      if(!qs.some(q=>q.type!=="section"))throw Error("응답 문항을 하나 이상 추가하세요.");
      qs.forEach((q,i)=>{if(!q.label)throw Error((i+1)+"번 문항 제목을 입력하세요.");if(["single","rank","multi"].includes(q.type)&&(q.options.length<2||new Set(q.options).size!==q.options.length))throw Error((i+1)+"번 문항의 선택지는 중복 없이 2개 이상 필요합니다.");});
      if(opens.value&&closes.value&&opens.value>=closes.value)throw Error("설문 마감은 공개 시작 이후여야 합니다.");return qs;
    }
    function showPreview(){preview.hidden=false;preview.replaceChildren(card(el("h2","실습생 화면 미리보기"),el("h3",title.value||"설문 제목"),...(description.value?[el("p",description.value,"bridge-part-text")]:[]),el("p","이 화면은 미리보기이며 응답이 저장되지 않습니다."),...(anonymous.checked?[el("p","익명 설문 · 종료 후 5명 이상인 경우에만 결과 공개")]:[]),...readQuestions(false).map(q=>questionControl(q,undefined,false).node),button("미리보기 닫기",()=>{preview.hidden=true;})));preview.scrollIntoView({block:"nearest",behavior:"smooth"});}
    async function save(asTemplate=false,asNew=false){
      const qs=readQuestions();await call(db,"save_survey",{id:asNew?null:existing?.id||null,institution:org,cohort:asTemplate?null:scope.value||null,title:title.value.trim(),description:description.value.trim(),kind:kind.value,anonymous:anonymous.checked,is_template:asTemplate,opens:asTemplate?null:iso(opens.value),closes:asTemplate?null:iso(closes.value),questions:qs});await reload();
    }
    const form=card(el("h2",existing?(s.is_template?"템플릿 수정":"설문 수정"):isCopy?"복사하여 새 설문 만들기":"새 설문 만들기"),
      field("설문 유형",kind),button("유형별 기본 문항 불러오기",()=>{if(confirm("현재 문항을 기본 문항으로 바꿀까요?"))reset();}),field("설문 제목",title),field("설문 안내 (목적·참여 방법)",description),
      layout("bridge-part-settings",field("대상 차수",scope),field("익명 설문",anonymous),field("공개 시작 (한국시간)",opens),field("마감 (한국시간)",closes)),
      el("h3","질문지 편집"),summary,questions,layout("bridge-part-actions",button("+ 문항 추가",()=>add(),true),button("+ 구역 추가",()=>add({label:"",type:"section",options:[],required:false}))),status,
      layout("bridge-part-actions",button("실습생 화면 미리보기",showPreview),action(status,existing?.is_template?"템플릿 저장":"초안 저장",()=>save(!!existing?.is_template),true),
        ...(existing?.is_template?[]:[action(status,"별도 템플릿으로 저장",()=>save(true,true))]),button("닫기",()=>{if(confirm("편집 화면을 닫을까요? 저장하지 않은 내용은 사라집니다."))root.replaceChildren();})),preview);
    root.replaceChildren(form);
  }
  function csv(name,rows){
    const esc=v=>{let t=String(v??"");if(/^[=+\-@\t\r\n]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"';};
    const url=URL.createObjectURL(new Blob(["\ufeff"+rows.map(row=>row.map(esc).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const a=el("a");a.href=url;a.download=name+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function responseCsvRows(s,responses){
    const qs=s.questions.filter(q=>q.type!=="section");
    const columns=qs.flatMap(q=>q.type==="rank"
      ?Array.from({length:Math.min(q.rank_max||3,(q.options||[]).length)},(_,i)=>({
        header:(qs.length===1?"":q.label+" - ")+(i+1)+"순위",
        read:answers=>Array.isArray(answers?.[q.id])?answers[q.id][i]??"":""
      }))
      :[{header:q.label,read:answers=>Array.isArray(answers?.[q.id])?answers[q.id].join(" → "):answers?.[q.id]??""}]);
    return [["이름","기관","제출 시각",...columns.map(c=>c.header)],
      ...responses.map(entry=>[entry.name,entry.institution,entry.submitted_at,...columns.map(c=>c.read(entry.answers))])];
  }
  function renderResults(root,s,r){
    root.replaceChildren(el("h3","응답 현황"),el("p","응답 "+r.count+" / 대상 "+r.total+"명"));
    if(r.suppressed){root.append(el("p","익명 설문은 종료 후 5명 이상 응답한 경우에만 결과를 표시합니다."));return;}
    const rows=[["문항","선택","응답 수","1순위","평균"]];
    const anonymousTexts=[["문항","자유 응답"]];
    for(const q of r.stats||[]){
      const block=card(el("h4",q.label));
      if(s.anonymous&&["text","short"].includes(q.type)){
        block.append(el("p","자유 응답 "+(q.texts||[]).length+"건"));
        for(const val of q.texts||[]){block.append(el("p",val,"bridge-part-text"));anonymousTexts.push([q.label,val]);}
      }
      if(q.average!=null)block.append(el("p","평균 "+q.average+" / "+(q.scale_max||5)+"점"));
      for(const c of q.counts||[]){block.append(el("p",c.option+" · "+c.count+"명"+(q.type==="rank"?" (1순위 "+c.first+"명)":"")));rows.push([q.label,c.option,c.count,q.type==="rank"?c.first:"",q.average]);}
      root.append(block);
    }
    root.append(button("집계 CSV 저장",()=>csv("BRIDGE_설문집계",rows)));
    if(s.anonymous&&anonymousTexts.length>1)root.append(button("익명 자유 응답 CSV 저장",()=>csv("BRIDGE_익명자유응답",anonymousTexts)));
    if(!s.anonymous){
      const raw=responseCsvRows(s,r.responses||[]);
      const keywords=new Map();
      for(const entry of r.responses||[]){
        const c=card(el("h4",entry.name||"이름 미확인"));
        for(const q of s.questions.filter(q=>q.type!=="section")){const val=entry.answers?.[q.id];c.append(el("p",q.label+": "+(Array.isArray(val)?val.join(" → "):val??"미응답")));if(["text","short"].includes(q.type))for(const word of String(val||"").match(/[가-힣]{2,}|[a-zA-Z]{3,}/g)||[])keywords.set(word,(keywords.get(word)||0)+1);}
        root.append(c);
      }
      if(keywords.size)root.prepend(el("p","반복 키워드: "+[...keywords].sort((a,b)=>b[1]-a[1]).slice(0,10).map(([k,v])=>k+" "+v+"회").join(" · ")));
      root.append(button("응답 CSV 저장",()=>csv("BRIDGE_설문응답",raw)));
    }
  }
  function staffSurvey(db,org,cohorts){
    const root=layout("bridge-part"),status=errorLine(),editor=layout("bridge-part-stack"),list=layout("bridge-part-stack");
    const begin=(s,copy=false)=>{if(editor.children.length&&!confirm("현재 편집을 닫고 새 화면을 열까요? 저장하지 않은 내용은 사라집니다."))return;surveyEditor(editor,db,org,cohorts,reload,copy?null:s,copy?s:null);editor.scrollIntoView({block:"start",behavior:"smooth"});};
    root.append(el("h2","교육·설문·평가"),el("p","조회 기관에 설문을 생성합니다. 전체 기관 선택 시 모든 기관에 적용됩니다."),button("새 설문 만들기",()=>begin(null),true),status,editor,list);
    async function reload(){editor.replaceChildren();list.replaceChildren();const rows=await call(db,"staff_list")||[];
      const relevant=rows.filter(s=>org==="all"?s.institution_id==null:s.institution_id===org);
      for(const template of [false,true]){
        const group=relevant.filter(s=>!!s.is_template===template);
        if(template)list.append(el("h3","저장된 템플릿"));else list.append(el("h3","설문 목록"));
        if(!group.length)list.append(el("p",template?"저장된 템플릿이 없습니다.":"등록된 설문이 없습니다."));
        for(const s of group){
          const result=layout("bridge-part-stack"),info=errorLine();
          const c=card(el("h3",s.title),el("p",labels(kinds,s.kind)+" · "+(template?"템플릿":({draft:"초안",published:"게시",closed:"종료"}[s.status]))+" · "+(s.anonymous?"익명 설문":"기명 응답")+" · 문항 "+s.questions.filter(q=>q.type!=="section").length+"개"),...(!template?[el("p","마감: "+date(s.closes_at))]:[]),info);
          const buttons=layout("bridge-part-actions",button(template?"이 템플릿으로 새 설문":"설문 복사",()=>begin(s,true)));
          if(s.status==="draft")buttons.append(button("수정",()=>begin(s)));
          if(!template&&s.status==="draft")buttons.append(action(info,"게시",async()=>{if(confirm("실습생에게 이 설문을 게시할까요?")){await call(db,"publish",{id:s.id});await reload();}},true));
          if(!template&&s.status==="published")buttons.append(action(info,"종료",async()=>{if(confirm("응답 기간을 종료할까요?")){await call(db,"close",{id:s.id});await reload();}}));
          if(!template)buttons.append(action(info,"결과 조회·새로고침",async()=>renderResults(result,s,await call(db,"results",{id:s.id}))));
          c.append(buttons,result);list.append(c);
        }
      }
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

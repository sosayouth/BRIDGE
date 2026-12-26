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
    let controls,read,lock;
    if(q.type==="text"||q.type==="short"){
      const t=q.type==="short"?input("text",val||""):txt(val||"");t.maxLength=q.type==="short"?300:2000;t.disabled=disabled;controls=t;read=()=>t.value.trim();lock=(value=true)=>{t.disabled=value;};
    }else if(q.type==="multi"){
      const checks=q.options.map(opt=>{const c=check(Array.isArray(val)&&val.includes(opt));c.disabled=disabled;return [opt,c];});
      controls=layout("bridge-part-choices",...checks.map(([opt,c])=>field(opt,c)));read=()=>checks.filter(([,c])=>c.checked).map(([opt])=>opt);lock=(value=true)=>checks.forEach(([,c])=>{c.disabled=value;});
    }else if(q.type==="rank"){
      const opts=[["","선택 안 함"],...q.options.map(x=>[x,x])];
      const selects=Array.from({length:Math.min(q.rank_max||3,q.options.length)},(_,i)=>{const c=select(opts,val?.[i]||"");c.disabled=disabled;return c;});
      controls=layout("bridge-part-stack",...selects.map((c,i)=>field((i+1)+"순위",c)));read=()=>{const values=selects.map(c=>c.value);let last=values.length-1;while(last>=0&&!values[last])last--;if(values.slice(0,last+1).some(v=>!v))throw Error("순위는 1순위부터 빈칸 없이 선택해 주세요: "+q.label);return values.slice(0,last+1);};lock=(value=true)=>selects.forEach(c=>{c.disabled=value;});
    }else if(q.type==="scale"){
      const max=q.scale_max||5,group="scale-"+crypto.randomUUID();
      const minText=q.min_label||"전혀 그렇지 않다",maxText=q.max_label||"매우 그렇다";
      const meanings=max===5?[minText,"그렇지 않은 편이다","보통이다","그런 편이다",maxText]:null;
      const choices=Array.from({length:max},(_,i)=>{
        const c=input("radio");c.name=group;c.value=String(i+1);c.checked=val!=null&&Number(val)===i+1;c.disabled=disabled;
        const meaning=meanings?.[i]||(i===0?minText:i===max-1?maxText:"");
        c.setAttribute("aria-label",(i+1)+"점"+(meaning?" · "+meaning:""));
        const row=el("label",null,"bridge-scale-choice");row.append(el("span",String(i+1)),c);return {c,row};
      });
      const options=layout("bridge-scale-options",...choices.map(x=>x.row));
      controls=layout("bridge-scale-horizontal",el("span",minText,"bridge-scale-end bridge-scale-min"),options,el("span",maxText,"bridge-scale-end bridge-scale-max"));
      controls.setAttribute("role","radiogroup");controls.setAttribute("aria-label",q.label);
      read=()=>{const selected=choices.find(x=>x.c.checked);return selected?Number(selected.c.value):null;};
      lock=(value=true)=>choices.forEach(({c})=>{c.disabled=value;});
    }else{
      const c=select([["","선택하세요"],...(q.options||[]).map(x=>[x,x])],val==null?"":String(val));c.disabled=disabled;controls=c;read=()=>c.value||null;lock=(value=true)=>{c.disabled=value;};
    }
    if(controls.matches?.("input,textarea,select"))controls.setAttribute("aria-label",q.label);
    return {node:layout("bridge-part-question",el("h4",q.label+(q.required?" *":"")),...(q.description?[el("p",q.description,"bridge-part-text")]:[]),controls),read,lock};
  }
  function studentSurvey(db,person){return asyncRegion(async(root,status)=>{
    const rows=await call(db,"student_list",{person})||[];
    if(!rows.length){root.append(card(el("h2","아직 참여할 설문이 없어요"),el("p","교육 신청이나 평가가 열리면 이곳에서 참여할 수 있어요.")));return;}
    const ordered=[...rows].sort((a,b)=>Number(b.available&&!b.answered)-Number(a.available&&!a.answered));
    const progress=el("p","");const refreshProgress=()=>{progress.textContent="참여 가능 "+rows.filter(s=>s.available&&!s.answered).length+"건 · 응답 완료 "+rows.filter(s=>s.answered).length+"건 · 전체 "+rows.length+"건";};refreshProgress();root.append(progress);
    for(const s of ordered){
      const headline=el("p",labels(kinds,s.kind)+" · "+(s.answered?"응답 완료":s.available?"참여 가능":s.status==="closed"?"종료":"참여 기간 아님"));
      const section=card(el("h2",s.title),headline,el("p","마감: "+date(s.closes_at)));
      if(s.description)section.append(el("p",s.description,"bridge-part-text"));
      if(s.allow_revision===false)section.append(el("p","이 설문은 제출 후 응답 수정이 제한됩니다."));
      if(s.anonymous)section.append(el("p","종료 후 5명 이상 참여하면 관리자는 응답자 정보 없이 문항별 결과와 자유 응답을 확인합니다. 이름, 연락처 등 본인이나 타인을 알아볼 수 있는 정보는 적지 마세요."));
      const fields=[];
      for(const q of s.questions){
        const control=questionControl(q,s.answers?.[q.id],!s.available);
        section.append(control.node);if(control.read)fields.push([q,control.read,control.lock]);
      }
      const info=errorLine();section.append(info);
      if(s.available){const submit=action(info,s.answered?"응답 수정":"응답 제출",async()=>{
        const answers=Object.fromEntries(fields.map(([q,read])=>[q.id,read()]));
        for(const [q] of fields){const val=answers[q.id];if(q.required&&(val==null||val===""||(Array.isArray(val)&&!val.length)))throw Error("필수 문항: "+q.label);if(q.type==="rank"&&new Set(val).size!==val.length)throw Error("순위는 중복 없이 선택해 주세요: "+q.label);}
        fields.forEach(([, ,lock])=>lock?.(true));try{await call(db,"submit",{person,id:s.id,answers});}catch(e){fields.forEach(([, ,lock])=>lock?.(false));throw e;}s.answered=true;info.textContent="응답을 저장했어요. 참여해 주셔서 고마워요!";headline.textContent=labels(kinds,s.kind)+" · 응답 완료";refreshProgress();
        if(s.allow_revision===false){s.available=false;fields.forEach(([, ,lock])=>lock?.());submit.remove();info.textContent="응답을 저장했어요. 제출 후 응답은 수정할 수 없습니다.";}else{fields.forEach(([, ,lock])=>lock?.(false));submit.textContent="응답 수정";}
      },true);section.append(submit);}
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
  function surveyEditor(root,db,org,cohorts,reload,existing,copySource,institutions=[],questionSources=[],focusIndex=-1){
    const s=existing||copySource||{};const isCopy=!!copySource;
    const kind=select(kinds,s.kind||"ot"),title=input("text",isCopy?(s.title+" (복사)").slice(0,120):s.title||"");title.maxLength=120;
    const description=txt(s.description||"",2000);
    const selectedOrg=isCopy?[]:(s.target_institutions||[]);
    const selectedRounds=isCopy?[]:(s.target_cohorts?.length?s.target_cohorts:s.cohort_id?[s.cohort_id]:[]);
    const orgChoices=(org==="all"?institutions:[]).map(i=>[i,check(selectedOrg.includes(i.id))]);
    const roundChoices=cohorts.map(c=>[c,check(selectedRounds.includes(c.id))]);
    const orgList=layout("bridge-part-choices",...orgChoices.map(([i,c])=>field(i.name,c)));
    const orgPanel=org==="all"?layout("bridge-part-target",el("h4","대상 기관"),el("p","선택하지 않으면 전체 기관"),orgList):layout("bridge-part-target",el("h4","대상 기관"),el("p",institutions.find(i=>i.id===org)?.name||org));
    const roundRows=roundChoices.map(([c,b])=>[c,b,field((org==="all"?(institutions.find(i=>i.id===c.institution_id)?.name||c.institution_id)+" · ":"")+c.name,b)]);
    const roundPanel=layout("bridge-part-target",el("h4","대상 차수"),el("p","선택하지 않으면 선택 기관의 전체 차수"),layout("bridge-part-choices",...roundRows.map(x=>x[2])));
    const readOrgs=()=>orgChoices.filter(([,b])=>b.checked).map(([i])=>i.id);
    function filterRounds(){const ids=readOrgs();for(const [c,b,row] of roundRows){row.hidden=ids.length>0&&!ids.includes(c.institution_id);if(row.hidden)b.checked=false;}}
    orgChoices.forEach(([,b])=>b.addEventListener("change",filterRounds));filterRounds();
    const revision=check(s.allow_revision!==false);
    const anonymous=check(s.anonymous),opens=dateInput(isCopy?null:s.opens_at),closes=dateInput(isCopy?null:s.closes_at);
    const questions=layout("bridge-part-stack");let entries=[];
    const status=errorLine(),preview=layout("bridge-part-stack");preview.hidden=true;
    const summary=el("p","", "bridge-part-count");
    const randomId=()=>("q"+crypto.randomUUID().replaceAll("-","").slice(0,28));
    const questionJump=select([["","문항 선택"]],"");
    function refresh(){
      const selectedJump=questionJump.value;questionJump.replaceChildren();const placeholder=el("option","문항 선택");placeholder.value="";questionJump.append(placeholder);
      entries.forEach((e,i)=>{const opt=el("option",(i+1)+"번 · "+(e.read().label||"제목 없는 문항"));opt.value=e.id;questionJump.append(opt);});questionJump.value=entries.some(e=>e.id===selectedJump)?selectedJump:"";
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
        function moveOption(d){const i=optionInputs.indexOf(item),j=i+d;if(j<0||j>=optionInputs.length)return;[optionInputs[i],optionInputs[j]]=[optionInputs[j],optionInputs[i]];optionInputs.forEach(o=>options.append(o.line));}
        line.append(button("↑",()=>moveOption(-1)),button("↓",()=>moveOption(1)),button("삭제",()=>{const i=optionInputs.indexOf(item);if(i>=0)optionInputs.splice(i,1);line.remove();}));optionInputs.push(item);options.append(line);}
      (q.options?.length?q.options:["",""]).forEach(addOption);
      const bulk=txt("",3000);bulk.placeholder="한 줄에 하나씩";
      const optionPanel=layout("bridge-part-stack",el("h4","선택지"),options,button("선택지 추가",()=>addOption()),field("선택지 일괄 입력 (선택)",bulk),button("일괄 입력 적용",()=>{const values=bulk.value.split("\n").map(v=>v.trim()).filter(Boolean);if(values.length<2||values.length>30||new Set(values).size!==values.length||values.some(v=>v.length>100)){status.textContent="중복 없이 2~30개, 각 100자 이하로 입력하세요.";return;}if(!confirm("기존 선택지를 일괄 입력 내용으로 바꿀까요?"))return;optionInputs.splice(0);options.replaceChildren();values.forEach(addOption);bulk.value="";}));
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
    const library=layout("bridge-part-target");library.hidden=true;
    const librarySearch=input("search","");librarySearch.placeholder="문항 내용 또는 설문명 검색";
    const libraryList=layout("bridge-part-stack"),libraryStatus=errorLine(),chosen=new Map();
    const sources=questionSources.filter(x=>!x.deleted_at&&!x.archived_at).flatMap(x=>(x.questions||[]).filter(q=>q.type!=="section").map(q=>({survey:x,question:q,key:x.id+":"+q.id})));
    function drawLibrary(){
      libraryList.replaceChildren();
      const term=librarySearch.value.trim().toLowerCase();
      const matches=sources.filter(x=>!term||(x.question.label+" "+x.survey.title+" "+labels(types,x.question.type)).toLowerCase().includes(term));
      libraryStatus.textContent=matches.length+"개 문항 · 선택 "+chosen.size+"개";
      for(const item of matches){
        const b=check(chosen.has(item.key));b.addEventListener("change",()=>{if(b.checked)chosen.set(item.key,item);else chosen.delete(item.key);libraryStatus.textContent=matches.length+"개 문항 · 선택 "+chosen.size+"개";});
        libraryList.append(layout("bridge-part-option",field(item.question.label,b),el("small",item.survey.title+" · "+labels(types,item.question.type))));
      }
      if(!matches.length)libraryList.append(el("p","조건에 맞는 문항이 없습니다."));
    }
    librarySearch.addEventListener("input",drawLibrary);
    library.append(el("h4","기존 문항 찾기·선택"),field("문항 검색",librarySearch),libraryStatus,libraryList,
      button("선택 문항 편집에 추가",()=>{
        if(!chosen.size){libraryStatus.textContent="추가할 문항을 선택해 주세요.";return;}
        if(entries.length+chosen.size>40){libraryStatus.textContent="구역 포함 최대 40개까지 추가할 수 있습니다.";return;}
        for(const item of chosen.values())add(item.question,null,true);
        chosen.clear();drawLibrary();library.hidden=true;
      },true),button("문항 목록 닫기",()=>{library.hidden=true;}));
    drawLibrary();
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
      const qs=readQuestions();await call(db,"save_survey",{id:asNew?null:existing?.id||null,institution:org,cohort:null,target_institutions:asTemplate?[]:readOrgs(),target_cohorts:asTemplate?[]:roundChoices.filter(([,b])=>b.checked).map(([c])=>c.id),allow_revision:revision.checked,title:title.value.trim(),description:description.value.trim(),kind:kind.value,anonymous:anonymous.checked,is_template:asTemplate,opens:asTemplate?null:iso(opens.value),closes:asTemplate?null:iso(closes.value),questions:qs});await reload();
    }
    const form=card(el("h2",existing?(s.is_template?"템플릿 수정":"설문 수정"):isCopy?"복사하여 새 설문 만들기":"새 설문 만들기"),
      field("설문 유형",kind),button("유형별 기본 문항 불러오기",()=>{if(confirm("현재 문항을 기본 문항으로 바꿀까요?"))reset();}),field("설문 제목",title),field("설문 안내 (목적·참여 방법)",description),
      layout("bridge-part-settings",orgPanel,roundPanel,field("익명 설문",anonymous),field("제출 후 응답 수정 허용",revision),field("공개 시작 (한국시간)",opens),field("마감 (한국시간)",closes)),
      el("h3","질문지 편집"),el("p","단답형·장문형 문항은 결과 조회 시 키워드 분석에 자동 포함됩니다. 첫날 OT 질문도 동일하게 분석됩니다."),summary,button("기존 문항 찾기·선택",()=>{library.hidden=!library.hidden;if(!library.hidden)library.scrollIntoView({block:"nearest"});}),library,layout("bridge-part-actions",field("현재 질문지 문항 선택",questionJump),button("선택 문항으로 이동",()=>{const e=entries.find(x=>x.id===questionJump.value);if(e)e.row.scrollIntoView({block:"center",behavior:"smooth"});})),questions,layout("bridge-part-actions",button("+ 문항 추가",()=>add(),true),button("+ 구역 추가",()=>add({label:"",type:"section",options:[],required:false}))),status,
      layout("bridge-part-actions",button("실습생 화면 미리보기",showPreview),action(status,existing?.is_template?"템플릿 저장":"초안 저장",()=>save(!!existing?.is_template),true),
        ...(existing?.is_template?[]:[action(status,"별도 템플릿으로 저장",()=>save(true,true))]),button("닫기",()=>{if(confirm("편집 화면을 닫을까요? 저장하지 않은 내용은 사라집니다."))root.replaceChildren();})),preview);
    root.replaceChildren(form);
    if(focusIndex>=0&&entries[focusIndex])entries[focusIndex].row.scrollIntoView({block:"center",behavior:"smooth"});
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

  function xml(v){return String(v??"").replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
  function zipStore(files){
    const enc=new TextEncoder(),chunks=[],central=[];let offset=0,centralSize=0;
    const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let n=0;n<8;n++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
    const header=(n)=>{const b=new Uint8Array(n);return [b,new DataView(b.buffer)];};
    for(const [name,content] of files){
      const key=enc.encode(name),data=enc.encode(content),sum=crc(data);
      const [local,l]=header(30);l.setUint32(0,0x04034b50,true);l.setUint16(4,20,true);l.setUint16(6,0x800,true);l.setUint32(14,sum,true);l.setUint32(18,data.length,true);l.setUint32(22,data.length,true);l.setUint16(26,key.length,true);
      const [cent,c]=header(46);c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x800,true);c.setUint32(16,sum,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,key.length,true);c.setUint32(42,offset,true);
      chunks.push(local,key,data);central.push(cent,key);offset+=local.length+key.length+data.length;centralSize+=cent.length+key.length;
    }
    const [end,e]=header(22);e.setUint32(0,0x06054b50,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);e.setUint32(12,centralSize,true);e.setUint32(16,offset,true);
    return new Blob([...chunks,...central,end],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  }
  function xlsxBlob(sheets){
    const NS="http://schemas.openxmlformats.org/spreadsheetml/2006/main",REL="http://schemas.openxmlformats.org/officeDocument/2006/relationships",PKG="http://schemas.openxmlformats.org/package/2006/relationships";
    const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const files=[["[Content_Types].xml",decl+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("")+'</Types>'],
      ["_rels/.rels",decl+'<Relationships xmlns="'+PKG+'"><Relationship Id="rId1" Type="'+REL+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ["xl/workbook.xml",decl+'<workbook xmlns="'+NS+'" xmlns:r="'+REL+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name.slice(0,31))+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+'</sheets></workbook>'],
      ["xl/_rels/workbook.xml.rels",decl+'<Relationships xmlns="'+PKG+'">'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+REL+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join("")+'</Relationships>']];
    const column=i=>{let r="";for(i++;i>0;i=Math.floor((i-1)/26))r=String.fromCharCode(65+(i-1)%26)+r;return r;};
    sheets.forEach((s,i)=>{let rows=s.rows.map((row,j)=>'<row r="'+(j+1)+'">'+row.map((v,k)=>{const ref=column(k)+(j+1);return typeof v==="number"&&Number.isFinite(v)?'<c r="'+ref+'"><v>'+v+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';}).join("")+'</row>').join("");
      files.push(["xl/worksheets/sheet"+(i+1)+".xml",decl+'<worksheet xmlns="'+NS+'"><sheetData>'+rows+'</sheetData></worksheet>']);});
    return zipStore(files);
  }
  function xlsx(name,sheets){const url=URL.createObjectURL(xlsxBlob(sheets));const a=el("a");a.href=url;a.download=name+".xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const percent=(n,d)=>Number(d)>0?Math.round(Number(n||0)/Number(d)*1000)/10:0;
  function metric(label,n){return layout("bridge-part-metric",el("small",label),el("strong",String(n)));}
  function surveyMetrics(count,total,scores=null){
    return layout(scores?"bridge-part-metrics bridge-part-score-metrics":"bridge-part-metrics",metric("대상",total+"명"),metric("응답",count+"명"),metric("미응답",Math.max(0,total-count)+"명"),metric("응답률",percent(count,total)+"%"),
      ...(scores?[metric("5점 척도 종합 평균",scores.average==null?"—":scores.average.toFixed(2)+" / 5"),metric("100점 환산점수",scores.average==null?"—":score100(scores.average,5).toFixed(2)+" / 100")]:[]));
  }
  function overallFiveScore(s,r){
    const qs=(s.questions||[]).filter(q=>q.type==="scale"&&(q.scale_max||5)===5);
    if(!qs.length||r?.suppressed)return null;
    let sum=0,n=0;
    for(const q of qs){const st=(r?.stats||[]).find(x=>x.id===q.id);if(st&&st.average!=null&&Number(st.answered)>0&&Number(st.average)>=1&&Number(st.average)<=5){sum+=Number(st.average)*Number(st.answered);n+=Number(st.answered);}}
    return {average:n?sum/n:null,count:n};
  }
  function bar(label,n,d,detail=""){
    const rate=percent(n,d),fill=el("div",null,"bridge-part-bar-fill");fill.style.width=Math.max(0,Math.min(rate,100))+"%";
    return layout("bridge-part-bar-row",layout("bridge-part-toolbar",el("span",label),el("strong",n+"명 · "+rate+"%")),layout("bridge-part-bar-track",fill),...(detail?[el("small",detail)]:[]));
  }

  function scaleDistribution(q,denom){
    const max=q.scale_max||5,counts=q.counts||[];
    const cells=Array.from({length:max},(_,i)=>{
      const score=i+1,item=counts.find(c=>parseInt(String(c.option),10)===score),n=Number(item?.count||0),rate=percent(n,denom);
      const fill=el("div",null,"bridge-part-bar-fill");fill.style.width=Math.max(0,Math.min(rate,100))+"%";
      return layout("bridge-distribution-cell",el("strong",score+"점"),el("span",n+"명 · "+rate+"%"),layout("bridge-part-bar-track",fill));
    });
    const row=layout("bridge-distribution-row",...cells);row.style.cssText="--scale-count:"+max;
    return layout("bridge-distribution-scroll",row);
  }

  function allocationPanel(s,r){
    const qopts=s.questions.filter(q=>q.type==="rank");
    if(s.anonymous||!qopts.length)return null;
    if(s.status!=="closed")return card(el("h3","프로그램 배정"),el("p","설문을 종료하면 배정안을 생성할 수 있습니다."));
    const status=errorLine(),question=select(qopts.map(q=>[q.id,q.label]),qopts[0].id),caps=layout("bridge-part-target"),output=layout("bridge-part-stack");
    let inputs=[];
    function reset(){
      output.replaceChildren();caps.replaceChildren(el("h4","프로그램별 정원"));
      const q=qopts.find(q=>q.id===question.value);inputs=q.options.map(opt=>{const c=input("number","");c.min="0";c.max="10000";c.step="1";caps.append(field(opt,c));return [opt,c];});
    }
    question.addEventListener("change",reset);reset();
    function generate(){
      status.textContent="";
      const q=qopts.find(q=>q.id===question.value);
      const capacities=new Map(inputs.map(([opt,c])=>[opt,c.value===""?NaN:Number(c.value)]));
      if([...capacities.values()].some(n=>!Number.isInteger(n)||n<0||n>10000)){status.textContent="모든 프로그램 정원을 0 이상의 정수로 입력하세요.";return;}
      const rows=(r.responses||[]).map((e,i)=>({e,i,prefs:Array.isArray(e.answers?.[q.id])?e.answers[q.id]:[],assigned:""}));
      rows.sort((a,b)=>String(a.e.submitted_at||"").localeCompare(String(b.e.submitted_at||""))||a.i-b.i);
      const used=new Map([...capacities.keys()].map(x=>[x,0]));
      for(let rank=0;rank<Math.min(q.rank_max||3,q.options.length);rank++)for(const row of rows){
        const choice=row.prefs[rank];if(!row.assigned&&capacities.has(choice)&&used.get(choice)<capacities.get(choice)){row.assigned=choice;used.set(choice,used.get(choice)+1);}
      }
      const summary=layout("bridge-part-stack"),members=layout("bridge-part-stack"),summaryLine=el("p","");
      function reportRows(){return [["이름","기관","배정 프로그램","배정 순위",...Array.from({length:Math.min(q.rank_max||3,q.options.length)},(_,i)=>(i+1)+"순위")],...rows.map(row=>[row.e.name,row.e.institution,row.assigned||"미배정",row.assigned?(row.prefs.indexOf(row.assigned)>=0?row.prefs.indexOf(row.assigned)+1:"수동 배정"):"",...Array.from({length:Math.min(q.rank_max||3,q.options.length)},(_,i)=>row.prefs[i]||"")])];}
      function refresh(){summary.replaceChildren(...[...capacities].map(([p,c])=>el("p",p+" · "+used.get(p)+" / "+c+"명")));summaryLine.textContent="배정 "+rows.filter(x=>x.assigned).length+"명 · 미배정 "+rows.filter(x=>!x.assigned).length+"명";}
      for(const row of rows){
        const sel=select([["","미배정"],...q.options.map(x=>[x,x])],row.assigned);sel.addEventListener("change",()=>{
          if(sel.value&&sel.value!==row.assigned&&used.get(sel.value)>=capacities.get(sel.value)){sel.value=row.assigned;status.textContent="해당 프로그램은 정원이 가득 찼습니다.";return;}
          if(row.assigned)used.set(row.assigned,used.get(row.assigned)-1);row.assigned=sel.value;if(row.assigned)used.set(row.assigned,used.get(row.assigned)+1);status.textContent="";refresh();
        });
        members.append(card(el("h4",(row.e.name||"이름 미확인")+" · "+row.e.institution),el("p","선호: "+(row.prefs.join(" → ")||"미선택")),field("배정 프로그램",sel)));
      }
      refresh();output.replaceChildren(el("h4","배정 결과"),summaryLine,summary,members,layout("bridge-part-actions",button("배정 명단 Excel 저장",()=>xlsx("BRIDGE_프로그램배정",[{name:"배정 명단",rows:reportRows()},{name:"프로그램 정원",rows:[["프로그램","정원","배정 인원"],...[...capacities].map(([p,c])=>[p,c,used.get(p)])]}]),true),button("배정 명단 CSV 저장",()=>csv("BRIDGE_프로그램배정",reportRows()))));
    }
    return card(el("h3","프로그램 배정"),el("p","순위 우선으로 정원 내 배정합니다. 동일 순위의 경우 응답 제출 순서가 우선하며, 담당자가 수동으로 조정할 수 있습니다. 배정안은 현재 화면에서만 유지되므로 다운로드하세요."),field("배정 기준 문항",question),caps,button("배정안 생성",generate,true),status,output);
  }

  function tableView(rows){
    const box=layout("bridge-part-table-wrap"),table=el("table",null,"bridge-part-table"),head=el("thead"),body=el("tbody");
    rows.forEach((row,i)=>{const tr=el("tr");row.forEach(v=>tr.append(el(i===0?"th":"td",String(v??"—"))));(i===0?head:body).append(tr);});
    table.append(head,body);box.append(table);return box;
  }
  const finiteRate=(n,d)=>d>0?percent(n,d):null;
  const difference=(a,b)=>a==null||b==null?null:Math.round((b-a)*100)/100;
  const formatDelta=(v,unit)=>v==null?"—":(v>0?"+":"")+v+unit;
  const surveyYear=s=>s.created_at?new Intl.DateTimeFormat("en",{year:"numeric",timeZone:"Asia/Seoul"}).format(new Date(s.created_at)):"미지정";
  const questionSignature=q=>JSON.stringify([q.label?.trim(),q.type,q.description||"",q.type==="scale"?[q.scale_max||5,q.min_label||"",q.max_label||""]:q.type==="rank"?[q.rank_max||3,[...(q.options||[])].sort()]:[...(q.options||[])].sort()]);
  const comparable=q=>["single","multi","rank","scale"].includes(q.type);
  const score100=(average,max=5)=>average==null||!Number.isFinite(Number(average))||max<=1?null:Math.round((Number(average)-1)/(max-1)*100*100)/100;
  function statRows(q,stat){
    if(!stat)return [];
    const denom=stat.answered??0;
    if(q.type==="scale")return [{key:"평균 ("+(q.scale_max||5)+"점 척도)",n:denom,value:stat.average??null,unit:"점"},{key:"100점 환산",n:denom,value:score100(stat.average,q.scale_max||5),unit:"점"}];
    return (stat.counts||[]).flatMap(c=>q.type==="rank"?(c.rank_counts||[c.first||0]).map((n,i)=>({key:String(c.option)+" · "+(i+1)+"순위",n:denom,value:finiteRate(n,denom),unit:"%"})):[{key:String(c.option),n:denom,value:finiteRate(c.count,denom),unit:"%"}]);
  }
  function groupPanel(s,r,cohorts,institutions){
    if(s.anonymous)return null;
    const qs=s.questions.filter(comparable);if(!qs.length)return null;
    const question=select(qs.map(q=>[q.id,q.label]),qs[0].id),dimension=select([["institution","기관별"],["cohort","차수별"]],"institution"),output=layout("bridge-part-stack");
    const root=card(el("h3","기관·차수별 문항 분석"),el("p","제출 시점의 소속 기준입니다. 비율 분모는 그룹 내 해당 문항의 유효 응답자이며, 미응답자는 제외합니다."),layout("bridge-part-settings",field("비교 기준",dimension),field("분석 문항",question)),output);
    function draw(){
      output.replaceChildren();const q=qs.find(q=>q.id===question.value),dim=dimension.value;const groups=new Map();
      for(const entry of r.responses||[]){const id=entry[dim]||"미지정";if(!groups.has(id))groups.set(id,[]);groups.get(id).push(entry);}
      const rows=[["그룹","제출자 수","문항 응답자 수","항목","선택 수","선택 비율 (%)","평균 (점)","100점 환산"]];
      for(const [id,entries] of groups){const n=dim==="institution"?institutions.find(x=>x.id===id):cohorts.find(x=>x.id===id);const group=n?.name||id;
        const values=entries.map(e=>e.answers?.[q.id]).filter(v=>v!=null&&v!==""&&(!Array.isArray(v)||v.length));
        if(q.type==="scale"){const valid=values.filter(v=>typeof v==="number"&&Number.isFinite(v)&&v>=1&&v<=(q.scale_max||5));const avg=valid.length?valid.reduce((a,b)=>a+b,0)/valid.length:null;rows.push([group,entries.length,valid.length,"평균","",null,avg==null?null:Math.round(avg*100)/100,score100(avg,q.scale_max||5)]);}
        else for(const opt of q.options||[]){const ranks=q.type==="rank"?Math.min(q.rank_max||3,q.options.length):1;for(let pos=0;pos<ranks;pos++){const count=values.filter(v=>q.type==="rank"?Array.isArray(v)&&v[pos]===opt:Array.isArray(v)?v.includes(opt):v===opt).length;rows.push([group,entries.length,values.length,opt+(q.type==="rank"?" · "+(pos+1)+"순위":""),count,finiteRate(count,values.length),""]);}}
      }
      if(rows.length===1){output.append(el("p","비교할 응답이 없습니다."));return;}
      output.append(tableView(rows),button("그룹 비교 Excel 저장",()=>xlsx("BRIDGE_기관차수별분석",[{name:"문항 비교",rows}])));
    }
    dimension.addEventListener("change",draw);question.addEventListener("change",draw);draw();return root;
  }
  function reportPanel(s,r){
    const meta=[["항목","내용"],["설문명",s.title],["설문 구분",labels(kinds,s.kind)],["응답 방식",s.anonymous?"익명":"기명"],["설문 상태",s.status==="closed"?"종료":"진행 중"],["작성 시각",date(new Date().toISOString())],["대상",r.total||0],["응답",r.count||0],["응답률 (%)",finiteRate(r.count||0,r.total||0)],["개인정보","개별 응답·자유 서술 내용 제외"]];
    const rows=[["문항","문항 응답수","항목","수치","단위"]];
    for(const q of s.questions.filter(q=>q.type!=="section")){const stat=(r.stats||[]).find(x=>x.id===q.id);if(!stat)continue;const entries=statRows(q,stat);if(entries.length)entries.forEach(e=>rows.push([q.label,e.n,e.key,e.value,e.unit]));else rows.push([q.label,stat.answered??0,"자유 응답 건수",stat.answered??0,"건"]);}
    const note=txt("",3000);note.placeholder="담당자의 분석 및 개선·환류 계획을 작성하세요.";
    function htmlReport(){
      const t=rows=>"<table><thead><tr>"+rows[0].map(v=>"<th>"+xml(v)+"</th>").join("")+"</tr></thead><tbody>"+rows.slice(1).map(row=>"<tr>"+row.map(v=>"<td>"+xml(v??"—")+"</td>").join("")+"</tr>").join("")+"</tbody></table>";
      const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>BRIDGE 설문 평가 결과보고서</title><style>@page{size:A4;margin:16mm}body{font-family:system-ui,sans-serif;color:#182c36;max-width:880px;margin:24px auto;padding:8px}h1{border-bottom:3px solid #456b89;padding-bottom:10px}table{width:100%;border-collapse:collapse;font-size:12px;margin:12px 0 24px}th,td{border:1px solid #c6d2de;padding:7px;text-align:left;overflow-wrap:anywhere}th{background:#edf3f8}tr{break-inside:avoid}thead{display:table-header-group}p{white-space:pre-wrap;overflow-wrap:anywhere} @media print{body{margin:0;padding:0}}</style></head><body><h1>설문·평가 결과보고서</h1><h2>1. 조사 개요</h2>'+t(meta)+'<h2>2. 문항별 분석</h2>'+t(rows)+'<p>선택 비율은 문항별 유효 응답자 기준이며, 복수 응답 비율의 합은 100%를 초과할 수 있습니다.</p><h2>3. 결과 해석 및 개선·환류 계획</h2><p>'+xml(note.value.trim()||"담당자 작성 필요")+'</p></body></html>';
      const url=URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"})),a=el("a");a.href=url;a.download="BRIDGE_설문평가결과보고서.html";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    return card(el("h3","평가 결과보고서"),el("p","조사 개요와 집계 결과를 자동 구성합니다. 개인 응답 및 자유서술 원문은 포함하지 않습니다. 담당자 의견은 다운로드 시에만 반영됩니다."),field("결과 해석 및 개선·환류 계획",note),layout("bridge-part-actions",button("보고서 Excel 저장",()=>xlsx("BRIDGE_평가결과보고서",[{name:"조사 개요",rows:meta},{name:"문항 분석",rows},{name:"개선 및 환류",rows:[["결과 해석 및 개선·환류 계획"],[note.value.trim()||"담당자 작성 필요"]]}])),button("인쇄용 보고서(HTML) 저장",htmlReport)));
  }
  function analyticsPanel(db,surveys){
    const all=surveys.filter(s=>!s.is_template&&!s.deleted_at&&s.status!=="draft");
    const closed=all.filter(s=>s.status==="closed");
    const years=[...new Set(all.map(surveyYear))].sort().reverse();
    const year=select([["all","전체 연도"],...years.map(y=>[y,y])],"all"),overview=layout("bridge-part-stack"),output=layout("bridge-part-stack"),status=errorLine();
    const opts=[["","선택"],...closed.map(s=>[s.id,s.title+" ("+surveyYear(s)+")"])];
    const before=select(opts,""),after=select(opts,"");
    const root=card(el("h3","설문 평가·누적 분석"),el("p","연도는 설문 생성일 기준입니다. 응답 건수는 설문별 합계로, 같은 실습생이 여러 번 포함될 수 있습니다."),field("조회 연도",year),overview,el("h4","사전·사후 / 차수 간 설문 비교"),el("p","종료된 설문의 문항명, 설명, 유형, 선택지·척도가 동일한 문항만 비교합니다. 개인별 변화가 아닌 집단 간 응답 차이입니다."),layout("bridge-part-settings",field("기준 설문",before),field("비교 설문",after)),status,action(status,"설문 비교 분석",async()=>{
      status.textContent="";output.replaceChildren();const a=closed.find(s=>s.id===before.value),b=closed.find(s=>s.id===after.value);if(!a||!b||a.id===b.id){status.textContent="서로 다른 종료 설문 2건을 선택하세요.";return;}
      const [ar,br]=await Promise.all([call(db,"results",{id:a.id}),call(db,"results",{id:b.id})]);
      if(ar.suppressed||br.suppressed){status.textContent="익명 보호 기준을 충족하지 않는 설문은 비교할 수 없습니다.";return;}
      const rows=[["문항","항목","기준 응답수","기준 값","비교 응답수","비교 값","차이"]];
      for(const q of a.questions.filter(comparable)){const sig=questionSignature(q),matches=b.questions.filter(x=>questionSignature(x)===sig);if(matches.length!==1||a.questions.filter(x=>questionSignature(x)===sig).length!==1)continue;
        const left=statRows(q,(ar.stats||[]).find(x=>x.id===q.id)),right=statRows(matches[0],(br.stats||[]).find(x=>x.id===matches[0].id));
        for(const l of left){const rr=right.find(v=>v.key===l.key);if(!rr)continue;rows.push([q.label,l.key,l.n,l.value==null?"—":l.value+l.unit,rr.n,rr.value==null?"—":rr.value+rr.unit,formatDelta(difference(l.value,rr.value),l.unit==="%"?"%p":"점")]);}
      }
      if(rows.length===1){output.append(el("p","비교 가능한 동일 문항이 없습니다."));return;}
      output.append(el("p",a.title+" → "+b.title),tableView(rows),button("설문 비교 Excel 저장",()=>xlsx("BRIDGE_설문비교",[{name:"비교 개요",rows:[["구분","설문"],["기준",a.title],["비교",b.title],["해석","집단 평균 비교, 개인별 변화 아님"]]},{name:"비교 분석",rows}])));
    },true),output);
    const scoreCache=new Map();let activated=false,loadVersion=0;
    function draw(){
      overview.replaceChildren();
      const picked=all.filter(s=>year.value==="all"||surveyYear(s)===year.value);
      const rows=[["연도","설문 수","대상 건수","응답 건수","응답률 (%)","5점 척도 평균","100점 환산점수"]];
      const scoreFor=s=>scoreCache.get(s.id)?.score||null;
      for(const y of [...new Set(picked.map(surveyYear))].sort()){
        const group=picked.filter(s=>surveyYear(s)===y),total=group.reduce((t,s)=>t+Number(s.target_count||0),0),count=group.reduce((t,s)=>t+Number(s.response_count||0),0);
        let sum=0,n=0;for(const s of group){const v=scoreFor(s);if(v?.average!=null&&v.count){sum+=v.average*v.count;n+=v.count;}}
        const avg=n?sum/n:null;
        rows.push([y,group.length,total,count,finiteRate(count,total),avg==null?"—":Math.round(avg*100)/100,avg==null?"—":score100(avg,5)]);
      }
      if(rows.length===1){overview.append(el("p","조회할 설문이 없습니다."));return;}
      const detail=[["연도","설문명","설문 상태","대상","응답","응답률 (%)","5점 척도 평균","100점 환산점수"],...picked.map(s=>{
        const avg=scoreFor(s)?.average;
        return [surveyYear(s),s.title,s.status==="closed"?"종료":"게시",s.target_count||0,s.response_count||0,finiteRate(s.response_count||0,s.target_count||0),avg==null?"—":Math.round(avg*100)/100,avg==null?"—":score100(avg,5)];
      })];
      overview.append(tableView(rows),tableView(detail),el("p","5점 평균은 유효한 5점 척도 응답을 기준으로 집계합니다. 연도별 점수는 문항 응답 수로 가중하며 100점 환산은 (평균 − 1) ÷ 4 × 100을 적용합니다. 척도 없는 설문과 비공개 결과는 제외합니다."),
        button("누적 통계 Excel 저장",()=>xlsx("BRIDGE_누적설문통계",[{name:"연도별 통계",rows},{name:"설문별 통계",rows:detail}])));
    }
    async function loadScores(){
      activated=true;const version=++loadVersion;for(const [id,v] of scoreCache)if(v.error)scoreCache.delete(id);
      const pending=all.filter(s=>(year.value==="all"||surveyYear(s)===year.value)&&(s.questions||[]).some(q=>q.type==="scale"&&(q.scale_max||5)===5)&&!scoreCache.has(s.id));
      async function worker(){while(pending.length){
        const s=pending.shift();
        try{const r=await call(db,"results",{id:s.id});scoreCache.set(s.id,{score:overallFiveScore(s,r)});}
        catch(e){scoreCache.set(s.id,{score:null,error:true});}
      }}
      await Promise.all(Array.from({length:Math.min(3,pending.length)},()=>worker()));
      if(version===loadVersion){draw();if([...scoreCache.values()].some(v=>v.error))overview.append(el("p","일부 설문의 점수를 불러오지 못했습니다. 다시 열어 확인해 주세요."));}
    }
    root.loadScores=loadScores;
    year.addEventListener("change",()=>{draw();if(activated)loadScores();});draw();return root;
  }
  // Domain terms are counted once per answer. Anonymous analysis uses this allowlist only.
  const textThemes=[
    ["교육·내용",["프로그램 기획","프로그램 평가","청소년 정책","청소년지도","청소년 활동","교육","강의","설명","자료","사례","정책","기획","평가"]],
    ["현장·소통",["청소년","소통","대화","관계","참여","자치","상담","현장","방과후아카데미","기관 방문"]],
    ["지도·지원",["지도자","지도","피드백","질문","멘토링","지원","안내","담당자","직원","궁금","걱정","기대"]],
    ["실습·역량",["실습일지","보고서","공문서","예산","면접","자기소개서","진로","역량","실습","기자재","목공","드론","가죽","3D"]],
    ["운영·환경",["실습시간","일정","시간","장소","공간","시설","냉방","식사","안전","환경","장비","접근성","운영"]]
  ];
  const compactText=v=>String(v||"").normalize("NFKC").toLowerCase().replace(/\s+/g,"");
  function keywordCloud(matches,total,onSelect){
    if(typeof document==="undefined")return layout("bridge-part-stack",...matches.map(item=>button(item.term,()=>onSelect(item))));
    const ns="http://www.w3.org/2000/svg",make=(tag)=>document.createElementNS(ns,tag);
    const shell=el("div",null,"bridge-keyword-cloud"),svg=make("svg");
    const width=720,height=410;
    svg.setAttribute("viewBox","0 0 "+width+" "+height);
    svg.setAttribute("role","group");svg.setAttribute("aria-label","키워드 워드클라우드. 단어를 선택하면 관련 응답을 볼 수 있습니다.");
    svg.style.cssText="display:block;width:100%;height:auto;max-width:900px;margin:auto";
    shell.style.cssText="background:#fff;border:1px solid #d6e0e9;border-radius:12px;padding:8px;margin:12px 0";
    shell.append(svg);
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    const font="system-ui, 'Malgun Gothic', sans-serif";
    const colors=["#167ca7","#6846a5","#b74d2e","#23735c","#4263a9","#965086","#94610d","#2c7585"];
    const occupied=[],max=matches[0]?.hits.length||1,min=matches.at(-1)?.hits.length||1;
    for(const [index,item] of matches.slice(0,45).entries()){
      const relative=max===min?0.45:(Math.sqrt(item.hits.length)-Math.sqrt(min))/(Math.sqrt(max)-Math.sqrt(min));
      const size=Math.round(17+relative*45);
      if(ctx)ctx.font="600 "+size+"px "+font;
      const w=(ctx?ctx.measureText(item.term).width:item.term.length*size)+12,h=size*1.23+4;
      let box=null;
      for(let k=0;k<2600;k++){
        const angle=k*2.3999632297,rad=Math.sqrt(k/2599);
        const x=width/2+Math.cos(angle)*rad*(width/2-8),y=height/2+Math.sin(angle)*rad*(height/2-8);
        const candidate={x:x-w/2,y:y-h/2,w,h};
        if(candidate.x<5||candidate.y<5||candidate.x+w>width-5||candidate.y+h>height-5)continue;
        if(occupied.some(b=>candidate.x<b.x+b.w&&candidate.x+w>b.x&&candidate.y<b.y+b.h&&candidate.y+h>b.y))continue;
        box=candidate;break;
      }
      if(!box)continue;
      occupied.push(box);
      const word=make("text");word.textContent=item.term;
      word.setAttribute("x",box.x+w/2);word.setAttribute("y",box.y+h/2);
      word.setAttribute("text-anchor","middle");word.setAttribute("dominant-baseline","central");
      word.setAttribute("font-family",font);word.setAttribute("font-size",size);word.setAttribute("font-weight","600");
      word.setAttribute("fill",colors[index%colors.length]);word.setAttribute("tabindex","0");word.setAttribute("role","button");
      word.setAttribute("aria-label",item.term+" "+item.hits.length+"건, "+percent(item.hits.length,total)+"%");
      word.style.cursor="pointer";
      const title=make("title");title.textContent=item.term+" · "+item.hits.length+"건";word.append(title);
      word.addEventListener("click",()=>onSelect(item));
      word.addEventListener("keydown",event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onSelect(item);}});
      svg.append(word);
    }
    shell.append(el("p","단어 크기는 언급 답변 수에 따라 달라집니다. 단어를 선택하면 관련 응답을 볼 수 있습니다."));
    return shell;
  }
  const ignoredTerms=new Set([
    "없음","없다","없어요","없습니다","있음","있다","있어요","감사","감사합니다","고맙습니다","안녕하세요",
    "정말","너무","조금","매우","많이","이번","관련","대한","정도","생각","생각합니다","부분","내용","사항",
    "무엇","어떤","그냥","아직","모두","해서","하고","하는","되는","위해","통해","같아요","좋겠습니다",
    "궁금합니다","좋았습니다","했습니다","있습니다","드립니다","바랍니다","주세요","있나요","할까요"
  ]);
  function extractTerms(value){
    const cleaned=String(value||"").normalize("NFKC")
      .replace(/https?:\/\/\S+|www\.\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi," ");
    const found=new Set();
    for(let token of cleaned.match(/[가-힣]{2,14}|[A-Za-z]{3,20}/g)||[]){
      token=token.toLowerCase();
      if(ignoredTerms.has(token)||/니다$|까요$|나요$|어요$|아요$|했어요$|였습니다$|겠습니다$/.test(token))continue;
      if(/^[가-힣]+$/.test(token)){
        const stem=token.replace(/(에서는|으로는|에게서|으로|에서|에게|까지|부터|처럼|에는|은|는|을|를|의|에|와|과|가|이)$/,"");
        if(stem.length>=2)token=stem;
      }
      if(token.length<2||ignoredTerms.has(token)||/^(하다|이다|그리고|또한|하지만|위해서|대해서)$/.test(token))continue;
      found.add(token);
    }
    return found;
  }
  function textAnalysis(docs,source,{allowOpenTerms=true}={}){
    const valid=docs.filter(d=>typeof d.text==="string"&&d.text.trim());
    const root=card(el("h3","서술형 키워드 분석"),el("p",source+" · 자유 응답 "+valid.length+"건"),
      el("p","실습 관련 용어와 "+(allowOpenTerms?"응답에서 추출한 단어":"등록된 사전 용어")+"를 답변별로 한 번씩 집계합니다. 한 답변이 여러 영역에 포함될 수 있습니다."));

    const matches=[];
    for(const [theme,terms] of textThemes)for(const term of terms){
      const hits=valid.filter(d=>compactText(d.text).includes(compactText(term)));
      if(hits.length)matches.push({theme,term,hits});
    }
    if(allowOpenTerms){
      const known=new Set(matches.map(m=>compactText(m.term)));
      const found=new Map();
      for(const doc of valid)for(const term of extractTerms(doc.text)){
        if(known.has(compactText(term)))continue;
        if(!found.has(term))found.set(term,[]);
        found.get(term).push(doc);
      }
      for(const [term,hits] of [...found].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0],"ko")).slice(0,100))
        matches.push({theme:"응답 추출",term,hits});
    }
    matches.sort((a,b)=>b.hits.length-a.hits.length||a.term.localeCompare(b.term,"ko"));
    const detail=layout("bridge-part-stack");
    const rows=[["영역","키워드","언급 답변 수","자유 응답 대비 비율 (%)"]];
    for(const item of matches)rows.push([item.theme,item.term,item.hits.length,percent(item.hits.length,valid.length)]);
    const themes=el("p","영역별 언급 · "+textThemes.map(([theme,terms])=>{
      const n=valid.filter(d=>terms.some(t=>compactText(d.text).includes(compactText(t)))).length;return theme+" "+n+"건";
    }).join(" / "));
    root.append(themes);
    const signals=[
      ["도움·긍정 표현",/도움|유익|좋았|좋은|만족|유용|뜻깊|흥미/],
      ["문의·보완 표현",/궁금|질문|걱정|아쉬|어려|부족|필요|개선|보완|했으면/]
    ];
    root.append(el("p","표현 참고 · "+signals.map(([label,re])=>label+" "+valid.filter(d=>re.test(d.text)).length+"건").join(" / ")),
      el("p","표현 일치 기준으로 집계하며 부정문과 맥락은 원문에서 확인해 주세요."));
    const selectKeyword=item=>{
      detail.replaceChildren(el("h4",item.term+" · 관련 응답 "+item.hits.length+"건"));
      for(const hit of item.hits)detail.append(el("p",hit.label+" · "+hit.text,"bridge-part-text"));
    };
    const emptyText=()=>el("p",valid.length?"분석할 만한 단어가 없습니다. 개별 응답을 확인해 주세요.":"아직 분석할 자유 응답이 없습니다.");
    const cloudView=layout("bridge-part-stack",matches.length?keywordCloud(matches,valid.length,selectKeyword):emptyText());
    const analysisView=layout("bridge-part-stack");analysisView.hidden=true;
    const table=el("table",null,"bridge-part-table"),head=el("thead"),hr=el("tr"),body=el("tbody");
    for(const h of ["영역","키워드","언급 답변 수","비율 (%)"])hr.append(el("th",h));
    head.append(hr);
    for(const item of matches){
      const tr=el("tr"),term=el("td");
      term.append(button(item.term,()=>selectKeyword(item)));
      tr.append(el("td",item.theme),term,el("td",String(item.hits.length)),el("td",percent(item.hits.length,valid.length)+"%"));
      body.append(tr);
    }
    table.append(head,body);analysisView.append(matches.length?layout("bridge-part-table-wrap",table):emptyText());
    const switcher=layout("bridge-part-actions");switcher.setAttribute("role","group");switcher.setAttribute("aria-label","서술형 분석 보기 방식");
    let active="cloud";
    const cloudButton=button("워드클라우드 보기",()=>change("cloud"));
    const analysisButton=button("키워드 분석 보기",()=>change("analysis"));
    function change(mode){
      active=mode;cloudView.hidden=mode!=="cloud";analysisView.hidden=mode!=="analysis";
      cloudView.style.display=mode==="cloud"?"":"none";analysisView.style.display=mode==="analysis"?"":"none";
      cloudButton.setAttribute("aria-pressed",String(mode==="cloud"));
      analysisButton.setAttribute("aria-pressed",String(mode==="analysis"));
      cloudButton.classList?.toggle("pr-primary",mode==="cloud");
      analysisButton.classList?.toggle("pr-primary",mode==="analysis");
    }
    switcher.append(cloudButton,analysisButton);change(active);
    root.append(switcher,cloudView,analysisView,detail,button("키워드 집계 CSV 저장",()=>csv("BRIDGE_키워드분석",rows)));
    return root;
  }
  function surveyTextAnalysis(s,r){
    if(r.suppressed)return null;
    const qs=s.questions.filter(q=>["text","short"].includes(q.type));if(!qs.length)return null;
    const docs=s.anonymous?qs.flatMap(q=>(r.stats||[]).find(x=>x.id===q.id)?.texts?.map(t=>({label:q.label,text:t}))||[]):
      (r.responses||[]).flatMap(entry=>qs.map(q=>({label:q.label,text:entry.answers?.[q.id]})));
    return textAnalysis(docs,s.anonymous?"익명 응답 · 공개 기준 충족":"설문 자유 응답",{allowOpenTerms:!s.anonymous});
  }
  function renderResults(root,s,r,cohorts=[],institutions=[]){
    root.replaceChildren(el("h3","문항별 결과"));
    if(r.suppressed){root.append(el("p","익명 설문은 종료 후 5명 이상 응답한 경우에만 문항별 결과를 표시합니다."));return;}
    const analysis=surveyTextAnalysis(s,r);
    if(analysis)root.append(analysis);
    const maxRank=Math.max(0,...(r.stats||[]).map(q=>q.rank_max||0));
    const rows=[["문항","선택","문항 응답자 수","선택 응답 수","선택 비율 (%)","평균",...Array.from({length:maxRank},(_,i)=>[(i+1)+"순위 수",(i+1)+"순위 비율 (%)"]).flat(),"100점 환산"]];
    const anonymousTexts=[["문항","자유 응답"]];
    for(const q of r.stats||[]){
      const denom=q.answered??r.count??0;
      const block=card(el("h4",q.label),el("p","문항 응답 "+denom+"명 기준"));
      if(s.anonymous&&["text","short"].includes(q.type)){
        block.append(el("p","자유 응답 "+(q.texts||[]).length+"건"));
        for(const val of q.texts||[]){block.append(el("p",val,"bridge-part-text"));anonymousTexts.push([q.label,val]);}
      }
      if(q.type==="scale"&&q.average!=null){const max=q.scale_max||5;block.append(el("p",max+"점 척도 평균 "+q.average+" / "+max+"점 · 100점 환산 "+score100(q.average,max)+" / 100점"),el("p","환산식 · (평균 − 1) ÷ ("+max+" − 1) × 100"));}
      if(q.type==="rank")block.append(el("p","막대는 1순위 비율, 아래 수치는 순위별 비율입니다. 모든 비율은 해당 문항 응답자 수 기준입니다."));
      if(q.type==="multi")block.append(el("p","복수 응답 항목의 선택 비율 합계는 100%를 넘을 수 있습니다."));
      if(q.type==="scale"&&q.average!=null)rows.push([q.label,"척도 평균",denom,"","",q.average,...Array(maxRank*2).fill(""),score100(q.average,q.scale_max||5)]);
      if(q.type==="scale")block.append(scaleDistribution(q,denom));
      const counts=q.type==="rank"?[...(q.counts||[])].sort((a,b)=>(b.rank_counts?.[0]??b.first??0)-(a.rank_counts?.[0]??a.first??0)):q.counts||[];
      for(const c of counts){
        const rankCounts=c.rank_counts||[c.first||0];
        const details=q.type==="rank"?rankCounts.map((n,i)=>(i+1)+"순위 "+percent(n,denom)+"%").join(" · ")+" · 전체 선택 "+percent(c.count,denom)+"%":"";
        if(q.type!=="scale")block.append(bar(String(c.option),q.type==="rank"?rankCounts[0]||0:c.count,denom,details));
        rows.push([q.label,c.option,denom,c.count,percent(c.count,denom),q.average,...Array.from({length:maxRank},(_,i)=>q.type==="rank"&&i<rankCounts.length?[rankCounts[i],percent(rankCounts[i],denom)]:["",""]).flat()]);
      }
      root.append(block);
    }
    const sheets=[{name:"집계",rows}];
    root.append(button("집계 CSV 저장",()=>csv("BRIDGE_설문집계",rows)));
    if(s.anonymous&&anonymousTexts.length>1){sheets.push({name:"익명 자유 응답",rows:anonymousTexts});root.append(button("익명 자유 응답 CSV 저장",()=>csv("BRIDGE_익명자유응답",anonymousTexts)));}
    if(!s.anonymous){
      const raw=responseCsvRows(s,r.responses||[]);
      const responseList=layout("bridge-part-stack");
      for(const entry of r.responses||[]){
        const c=card(el("h4",entry.name||"이름 미확인"));
        for(const q of s.questions.filter(q=>q.type!=="section")){const val=entry.answers?.[q.id];c.append(el("p",q.label+": "+(Array.isArray(val)?val.join(" → "):val??"미응답")));}
        responseList.append(c);
      }
      const responseDetails=el("details");responseDetails.append(el("summary","개별 응답 ("+(r.responses||[]).length+"명)"),responseList);root.append(responseDetails);

      const missing=[["이름","기관"],...(r.missing||[]).map(e=>[e.name,e.institution])];
      const detail=el("details");detail.append(el("summary","미응답자 ("+(r.missing||[]).length+"명)"),...(r.missing||[]).map(e=>el("p",e.name+" · "+e.institution)));root.append(detail);
      sheets.unshift({name:"응답 목록",rows:raw});sheets.push({name:"미응답",rows:missing});
      root.append(layout("bridge-part-actions",button("응답 CSV 저장",()=>csv("BRIDGE_설문응답",raw)),button("응답 목록 Excel 저장",()=>xlsx("BRIDGE_설문응답목록",[{name:"응답 목록",rows:raw}]),true)));
      const assignment=allocationPanel(s,r);if(assignment)root.append(assignment);
    }
    root.append(button("설문 결과 Excel 저장",()=>xlsx("BRIDGE_설문결과",sheets),true));
    const groups=groupPanel(s,r,cohorts,institutions);if(groups)root.append(groups);
    root.append(reportPanel(s,r));
  }
  // 교육 일정에 따른 기관별 만족도 조사 초안
  const educationSchedule=[
    [1,"01-12","오리엔테이션(기관소개)"],
    [1,"01-12","대학생 현장실습생 소통의 시간"],
    [1,"01-13","청소년지도자의 가치와 태도"],
    [1,"01-13","프로그램 기획과 운영 실제·프로그램 평가 실제"],
    [1,"01-14","청소년지도 이해①(청운위, 참여·자치기구)"],
    [1,"01-14","청소년지도 이해②(방과후아카데미)"],
    [1,"01-14","청소년 정책 이해"],
    [1,"01-15","청소년활동 이해①(목공, 가죽)"],
    [1,"01-15","청소년활동 이해②(3D, 드론)"],
    [2,"01-19","프로그램 기획과 운영 실제①(홍보와 모집)"],
    [2,"01-20","프로그램 기획과 운영 실제②(인증제)"],
    [2,"01-21","행정사무의 실제①(공문서 작성과 문서관리)"],
    [2,"01-21","행정사무의 실제②(예산 이해)"],
    [2,"01-21","보고서 작성법"],
    [2,"01-22","프로그램 활용 기자재 사용법①"],
    [2,"01-22","프로그램 활용 기자재 사용법②"],
    [3,"01-26","기관 방문"],
    [3,"01-27","청소년 정책과 교육 정책 보고"],
    [3,"01-28","청소년 이슈 토론"],
    [3,"01-29","입사지원과 면접 실제 준비"],
    [3,"01-29","입사지원과 면접 실제"]
  ];
  function scheduleSurveys(root,db,org,cohorts,institutions,getData,reload){
    const panel=layout("bridge-part-stack"),status=errorLine(),year=input("number","2027");year.min="2020";year.max="2100";
    const centers=org==="all"?institutions:institutions.filter(i=>i.id===org);
    const center=select([["","기관 선택"],...centers.map(i=>[i.id,i.name])],org==="all"?"":org);
    const round=select([["","차수 선택"]],"");
    function refreshRounds(){const rows=cohorts.filter(c=>c.institution_id===center.value);round.replaceChildren();const blank=el("option","차수 선택");blank.value="";round.append(blank);for(const c of rows){const o=el("option",c.name);o.value=c.id;round.append(o);}if(rows.length===1)round.value=rows[0].id;}
    center.addEventListener("change",refreshRounds);refreshRounds();

    const commonTargets=centers.map(i=>{
      const enabled=check(false),roundSelect=select([["","차수 선택"],...cohorts.filter(c=>c.institution_id===i.id).map(c=>[c.id,c.name])],"");
      const available=cohorts.filter(c=>c.institution_id===i.id);if(available.length===1)roundSelect.value=available[0].id;
      return {id:i.id,enabled,roundSelect,node:layout("bridge-part-option",field(i.name,enabled),roundSelect)};
    });
    const commonPanel=layout("bridge-part-target",el("h4","공통 수업 참여 기관·차수"),el("p","공통으로 표시한 교육은 아래에서 선택한 기관·차수에 하나의 설문으로 배포됩니다."),...commonTargets.map(x=>x.node));
    const publishCommon=check(true);
    const entries=educationSchedule.map(([week,day,name])=>({week,day,name,enabled:check(true),common:check(false),title:input("text",name)}));
    const groups=layout("bridge-part-stack");
    for(const week of [1,2,3]){
      const rows=entries.filter(e=>e.week===week);
      groups.append(layout("bridge-part-target",el("h4",week+"주차"),button("주차 전체 선택",()=>rows.forEach(e=>e.enabled.checked=true)),button("주차 선택 해제",()=>rows.forEach(e=>e.enabled.checked=false)),...rows.map(e=>layout("bridge-part-option",field(e.day+" 교육 조사 포함",e.enabled),e.title,...(org==="all"?[field("공통 수업",e.common)]:[])))));
    }
    const create=action(status,"선택 교육 만족도 초안 생성",async()=>{
      const y=Number(year.value),c=center.value,r=round.value;
      if(!Number.isInteger(y)||y<2020||y>2100)throw Error("일정 연도를 확인해 주세요.");
      const selected=entries.filter(e=>e.enabled.checked);
      if(!selected.length||selected.some(e=>!e.title.value.trim()))throw Error("교육을 선택하고 제목을 입력해 주세요.");
      const hasCommon=org==="all"&&selected.some(e=>e.common.checked),targets=commonTargets.filter(t=>t.enabled.checked);
      if(selected.some(e=>org!=="all"||!e.common.checked)&&(!c||!r))throw Error("개별 수업의 기관과 차수를 선택해 주세요.");
      if(hasCommon&&(targets.length<2||targets.some(t=>!t.roundSelect.value)))throw Error("공통 수업은 참여 기관 2곳 이상과 각 기관의 차수를 선택해 주세요.");
      const items=selected.map(e=>({title:"["+y+"."+e.day+"] "+e.title.value.trim()+" 만족도 조사",day:e.day,common:org==="all"&&e.common.checked}));
      if(new Set(items.map(e=>e.title)).size!==items.length)throw Error("중복된 교육 제목을 수정해 주세요.");
      const pending=items.filter(e=>!getData().some(s=>!s.deleted_at&&s.title===e.title&&
        (e.common?targets.some(t=>(s.target_cohorts||[]).includes(t.roundSelect.value)):(s.target_cohorts||[]).includes(r))));
      if(!pending.length){status.textContent="같은 차수에 동일한 제목의 설문이 있습니다.";return;}
      if(!confirm(pending.length+"건의 설문을 생성할까요? "+(hasCommon&&publishCommon.checked?"공통 수업은 선택한 기관·차수에 즉시 게시합니다.":"생성 후 초안에서 게시할 수 있습니다.")))return;
      const q=(label,type,required)=>({id:"q"+crypto.randomUUID().replaceAll("-","").slice(0,28),label,type,required,options:[],...(type==="scale"?{scale_max:5,min_label:"전혀 그렇지 않다",max_label:"매우 그렇다"}:{})});
      let saved=0;
      try{for(const item of pending){
        const created=await call(db,"save_survey",{id:null,institution:org,cohort:null,target_institutions:item.common?targets.map(t=>t.id):org==="all"?[c]:[],target_cohorts:item.common?targets.map(t=>t.roundSelect.value):[r],allow_revision:true,title:item.title,description:"교육 내용을 바탕으로 만족도 조사에 참여해 주세요.",kind:"custom",anonymous:false,is_template:false,opens:null,closes:null,questions:[
          ...["교육 내용이 실습에 도움이 되었다.","교육 내용을 이해하기 쉬웠다.","교육 진행과 운영에 만족한다.","전반적으로 이 교육에 만족한다."].map(t=>q(t,"scale",true)),q("기타 문의사항","text",false)]});saved++;
        if(item.common&&publishCommon.checked)await call(db,"publish",{id:created.id});
      }}catch(e){await reload();throw Error(saved+"건 생성 후 중단되었습니다. 목록을 확인해 주세요. "+(e?.message||""));}
      await reload();status.textContent=saved+"건 생성 완료. "+(hasCommon&&publishCommon.checked?"공통 수업 즉시 게시 · ":"")+"중복 "+(items.length-pending.length)+"건 제외.";
    },true);
    panel.append(el("h3","일정표 기반 만족도 조사"),el("p","2027년 유한대학교 일정표의 교육 기본값입니다. 전체 관리자 화면에서 공통 수업을 표시하고 참여 기관·차수를 지정할 수 있습니다. 기관별 수업은 대상 기관·차수에만 배포됩니다."),field("일정 연도",year),field("대상 기관",center),field("대상 차수",round),...(org==="all"?[commonPanel,field("공통 수업 생성 후 바로 게시",publishCommon)]:[]),groups,status,create);
    root.replaceChildren(panel);
  }
  function staffSurvey(db,org,cohorts,institutions=[]){
    const root=layout("bridge-part"),status=errorLine(),editor=layout("bridge-part-stack"),list=layout("bridge-part-stack"),analytics=layout("bridge-part-stack");
    const schedule=layout("bridge-part-stack");
    const search=input("search",""),filter=select([["all","전체 (보관·휴지통 제외)"],["draft","초안"],["published","게시"],["closed","종료"],["templates","템플릿"],["archive","보관함"],["trash","휴지통"]],"all");search.placeholder="설문 제목·문항 내용 검색";
    let data=[];
    const begin=(s,copy=false,focusIndex=-1)=>{if(editor.children.length&&!confirm("현재 편집을 닫고 새 화면을 열까요? 저장하지 않은 내용은 사라집니다."))return;surveyEditor(editor,db,org,cohorts,reload,copy?null:s,copy?s:null,institutions,data,focusIndex);if(focusIndex<0)editor.scrollIntoView({block:"start",behavior:"smooth"});};
    const finder=layout("bridge-part-stack");finder.hidden=true;
    const surveyCards=new Map();
    function goSurvey(s,mode){
      search.value="";filter.value="all";draw();
      const item=surveyCards.get(s.id);if(!item)return;
      if(mode==="edit"){begin(s,s.status!=="draft");return;}
      item.card.scrollIntoView({block:"start",behavior:"smooth"});
      if(mode==="results")item.refresh().catch(e=>{item.info.textContent=e?.message||"결과를 불러오지 못했습니다.";});
    }
    function openFinder(){
      if(!finder.hidden){finder.hidden=true;return;}
      finder.hidden=false;
      const term=input("search",""),results=layout("bridge-part-stack"),count=el("p","");term.placeholder="설문명 또는 문항 내용 검색";
      function drawFinder(){
        const q=term.value.trim().toLowerCase();
        const matches=data.filter(s=>!s.deleted_at&&!s.archived_at&&!s.is_template&&(!q||(s.title+" "+(s.questions||[]).map(x=>x.label).join(" ")).toLowerCase().includes(q)));
        count.textContent=matches.length+"개 설문"+(matches.length>100?" · 처음 100개 표시":"");
        results.replaceChildren();
        for(const s of matches.slice(0,100)){
          const state={draft:"초안",published:"게시",closed:"종료"}[s.status]||s.status;
          results.append(layout("bridge-part-target",el("strong",s.title),el("small",state+" · "+targetName(s)+" · 응답 "+(s.response_count||0)+"명"),
            layout("bridge-part-actions",button("해당 설문으로 이동",()=>goSurvey(s,"view")),button("결과 보기",()=>goSurvey(s,"results")),button(s.status==="draft"?"수정하기":"복사하여 수정",()=>goSurvey(s,"edit")))));
        }
        if(!matches.length)results.append(el("p","조건에 맞는 설문이 없습니다."));
      }
      term.addEventListener("input",drawFinder);finder.replaceChildren(card(el("h3","설문 찾기·관리"),field("설문 검색",term),count,results,button("설문 찾기 닫기",()=>{finder.hidden=true;})));drawFinder();finder.scrollIntoView({block:"nearest"});
    }
    const targetName=s=>{const orgText=s.institution_id?institutions.find(i=>i.id===s.institution_id)?.name||s.institution_id:s.target_institutions?.length?s.target_institutions.map(id=>institutions.find(i=>i.id===id)?.name||id).join(", "):"전체 기관";const ids=s.target_cohorts?.length?s.target_cohorts:s.cohort_id?[s.cohort_id]:[];return orgText+" · "+(ids.length?ids.map(id=>cohorts.find(c=>c.id===id)?.name||id).join(", "):"전체 차수");};
    root.append(el("h2","교육·설문·평가"),el("p",org==="all"?"전체 또는 선택한 여러 기관·차수에 설문을 배포합니다.":"현재 기관의 전체 또는 선택한 여러 차수에 배포합니다."),layout("bridge-survey-toolbar",button("새 설문 만들기",()=>begin(null),true),button("일정표 기반 만족도 조사",()=>{if(schedule.children.length){schedule.replaceChildren();return;}scheduleSurveys(schedule,db,org,cohorts,institutions,()=>data,reload);}),button("설문 찾기·관리",openFinder)),finder,schedule,status,editor,layout("bridge-part-settings",field("설문·문항 검색",search),field("상태",filter)),analytics,list);
    function draw(){
      list.replaceChildren();surveyCards.clear();
      const selected=filter.value,keyword=search.value.trim().toLowerCase();
      const rows=data.filter(s=>{
        if(keyword&&!s.title.toLowerCase().includes(keyword)&&!(s.questions||[]).some(q=>(q.label||"").toLowerCase().includes(keyword)))return false;
        if(selected==="trash")return !!s.deleted_at;
        if(selected==="archive")return !!s.archived_at&&!s.deleted_at;
        if(s.deleted_at||s.archived_at)return false;
        if(selected==="templates")return !!s.is_template;
        if(selected==="all")return true;
        return !s.is_template&&s.status===selected;
      });
      const pending=[];
      for(const template of [false,true]){
        const group=rows.filter(s=>!!s.is_template===template);if(!group.length)continue;
        list.append(el("h3",template?"저장된 템플릿":"설문 목록"));
        for(const s of group){
          const result=layout("bridge-part-stack"),info=errorLine();
          const statusText=s.deleted_at?"휴지통":s.archived_at?"보관":template?"템플릿":({draft:"초안",published:"게시",closed:"종료"}[s.status]);
          const metrics=layout("bridge-part-stack",surveyMetrics(s.response_count||0,s.target_count||0,overallFiveScore(s,null)));
          const c=card(el("h3",s.title),el("p",labels(kinds,s.kind)+" · "+statusText+" · "+(s.anonymous?"익명 설문":"기명 응답")+" · 문항 "+s.questions.filter(q=>q.type!=="section").length+"개"),el("p","대상: "+targetName(s)),...(!template?[el("p","마감: "+date(s.closes_at)),metrics]:[]),info);
          let loading=false;
          async function loadResult(){
            if(loading)return;loading=true;
            try{const r=await call(db,"results",{id:s.id});metrics.replaceChildren(surveyMetrics(r.count||0,r.total||0,overallFiveScore(s,r)));renderResults(result,s,r,cohorts,institutions);}
            finally{loading=false;}
          }
          const buttons=layout("bridge-part-actions");
          const run=(label,act,prompt,primary=false)=>action(info,label,async()=>{if(editor.children.length&&!confirm("편집 중인 내용이 있습니다. 저장하지 않고 진행할까요?"))return;if(!confirm(prompt))return;await call(db,act,{id:s.id});await reload();},primary);
          if(s.deleted_at)buttons.append(run("복구","restore_draft","이 초안을 복구할까요?"));
          else{
            buttons.append(button(template?"이 템플릿으로 새 설문":"설문 복사",()=>begin(s,true)));
            if(s.status==="draft"){buttons.append(button("수정",()=>begin(s)),run("휴지통","delete_draft","응답이 없는 초안을 휴지통으로 이동할까요?"));}
            if(!template&&s.status==="draft")buttons.append(run("게시","publish","실습생에게 이 설문을 게시할까요?",true));
            if(!template&&s.status==="published")buttons.append(run("종료","close","응답 기간을 종료할까요?"));
            if(!template&&s.status==="closed")buttons.append(s.archived_at?run("보관 해제","unarchive","보관을 해제할까요?"):run("보관","archive","종료된 설문을 보관할까요?"));
            if(org==="all"&&!template&&s.institution_id==null&&!s.archived_at&&["draft","published"].includes(s.status)&&(s.target_institutions||[]).length&&(s.target_cohorts||[]).length){
              const share=layout("bridge-part-target");share.hidden=true;
              const options=cohorts.filter(c=>!s.target_cohorts.includes(c.id)).map(c=>[c,check(false)]);
              const shareStatus=errorLine();
              share.append(el("h4","공통 참여 기관·차수 추가"),el("p","기존 응답을 유지하며 선택한 차수에 참여 권한을 추가합니다."),...options.map(([c,b])=>field((institutions.find(i=>i.id===c.institution_id)?.name||c.institution_id)+" · "+c.name,b)),shareStatus,
                action(shareStatus,"참여 대상 추가",async()=>{
                  const ids=options.filter(([,b])=>b.checked).map(([c])=>c.id);
                  if(!ids.length)throw Error("추가할 차수를 선택해 주세요.");
                  if(!confirm("선택한 "+ids.length+"개 차수를 이 설문의 참여 대상으로 추가할까요?"))return;
                  const res=await db.rpc("bridge_extend_shared_survey",{p_id:s.id,p_cohorts:ids});if(res.error)throw res.error;
                  await reload();status.textContent="공통 참여 대상이 추가되었습니다.";
                }));
              buttons.append(button("공통 참여 대상 조정",()=>{share.hidden=!share.hidden;}));c.append(share);
            }
            if(!template)buttons.append(action(info,"결과 조회·새로고침",loadResult));
          }
          c.append(buttons,result);list.append(c);surveyCards.set(s.id,{card:c,refresh:loadResult,info});
          if(!template&&!s.deleted_at&&s.status!=="draft"&&!Number(s.response_count))result.append(el("p","아직 응답이 없습니다. 응답이 들어오면 결과가 표시됩니다."));
          if(!template&&!s.deleted_at&&s.status!=="draft"&&Number(s.response_count)>0)pending.push(()=>loadResult().catch(e=>{info.textContent=e?.message||"결과를 불러오지 못했습니다.";}));

        }
      }
      if(!list.children.length)list.append(el("p","조건에 맞는 설문이 없습니다."));
      async function worker(){while(pending.length){const task=pending.shift();await task();}}
      for(let i=0;i<Math.min(3,pending.length);i++)queueMicrotask(()=>worker());
    }
    async function reload(){editor.replaceChildren();const rows=await call(db,"staff_list")||[];data=rows.filter(s=>org==="all"?s.institution_id==null:s.institution_id===org);const details=el("details"),panel=analyticsPanel(db,org==="all"?rows:data);details.append(el("summary","종합 평가·누적 분석 열기"),panel);details.addEventListener("toggle",()=>{if(details.open)panel.loadScores?.();});analytics.replaceChildren(details);draw();}
    search.addEventListener("input",draw);filter.addEventListener("change",draw);queueMicrotask(()=>reload().catch(e=>status.textContent=e.message));return root;
  }
  function suggestions(db,person,manage=false){
    const root=layout("bridge-part");const info=errorLine(),category=select(categories,"idea"),title=input("text"),body=txt("",3000),list=layout("bridge-part-stack"),analysis=layout("bridge-part-stack");title.maxLength=120;
    root.append(card(el("h2","의견 보내기"),el("p","작은 불편이나 아이디어도 좋아요. 함께 더 나은 BRIDGE를 만들어 봐요."),field("구분",category),field("제목",title),field("내용 (개인정보 제외)",body),info,action(info,"보내기",async()=>{await call(db,"suggestion_add",{person,category:category.value,title:title.value,body:body.value});title.value="";body.value="";info.textContent="접수되었습니다. 감사합니다!";await reload();},true)),el("h2",manage?"접수·처리 현황":"내가 보낸 의견"),...(manage?[analysis]:[]),list);
    async function reload(){const rows=await call(db,"suggestion_list",{person})||[];list.replaceChildren();
      if(manage)analysis.replaceChildren(textAnalysis(rows.map(s=>({label:s.title,text:s.title+" "+s.body})),"접수된 BRIDGE 의견"));
      for(const s of rows){const c=card(el("h3",s.title),el("p",labels(categories,s.category)+" · "+labels(statuses,s.status)+" · "+date(s.created_at)),el("p",s.body,"bridge-part-text"));if(s.reply)c.append(el("p","관리자 답변: "+s.reply,"bridge-part-text"));
        if(manage){const status=select(statuses,s.status),reply=txt(s.reply,3000),notice=errorLine();c.append(field("처리 상태",status),field("답변",reply),notice,action(notice,"처리 저장",async()=>{await call(db,"suggestion_update",{id:s.id,status:status.value,reply:reply.value});await reload();}));}
        list.append(c);
      }if(!list.children.length)list.append(el("p","접수된 의견이 없습니다."));
    }queueMicrotask(()=>reload().catch(e=>info.textContent=e.message));return root;
  }
  window.BridgeParticipation={studentSurvey,staffSurvey,suggestions};
})();

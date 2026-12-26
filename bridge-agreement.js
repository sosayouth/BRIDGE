(() => {
  "use strict";
  const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!==undefined&&txt!==null)n.textContent=txt;if(cls)n.className=cls;return n;};
  const call=async(db,id,action,payload={})=>{
    const {data,error}=await db.rpc("practicum_agreement",{p_person:id,p_action:action,p_payload:payload});
    if(error||!data)throw new Error("서약·동의 정보를 확인하지 못했습니다. 다시 시도해 주세요.");
    return data;
  };
  const date=v=>v?new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",dateStyle:"long",timeStyle:"short"}).format(new Date(v)):"";
  const btn=(label,fn)=>{const b=el("button",label,"pr-btn");b.type="button";b.addEventListener("click",fn);return b;};
  function details(doc){
    const dl=el("dl");
    for(const [key,label] of [["collector","개인정보 처리기관"],["purpose","수집·이용 목적"],["items","수집·이용 항목"],["retention","보유기간"],["refusal","동의 거부 안내"]]){
      dl.append(el("dt",label),el("dd",doc[key]));
    }
    if(doc.third_party)for(const [key,label] of [["recipient","제공받는 자"],["purpose","제공 목적"],["items","제공 항목"],["retention","제공받는 자 보유기간"],["refusal","제공 동의 거부 안내"]]){
      dl.append(el("dt",label),el("dd",doc.third_party[key]));
    }
    return dl;
  }
  function paperDetails(doc){
    const table=el("table",null,"bridge-agreement-table");
    const body=el("tbody");
    const entries=[["개인정보 처리기관",doc.collector],["수집·이용 목적",doc.purpose],["수집·이용 항목",doc.items],["보유기간",doc.retention],["동의 거부 안내",doc.refusal]];
    if(doc.third_party)entries.push(["제공받는 자",doc.third_party.recipient],["제공 목적",doc.third_party.purpose],["제공 항목",doc.third_party.items],["제공받는 자 보유기간",doc.third_party.retention],["제공 거부 안내",doc.third_party.refusal]);
    for(const [label,value] of entries){const row=el("tr");row.append(el("th",label),el("td",value));body.append(row);}
    table.append(body);return table;
  }
  function paper(rec){
    const d=rec.document,i=rec.identity;
    const wrap=el("div");
    const style=el("style");
    style.textContent="@media print{.bridge-agreement-paper{color:#111;font:12pt/1.65 serif}.bridge-agreement-paper h1{text-align:center;font-size:20pt}.bridge-agreement-paper h2{font-size:15pt}.bridge-agreement-sheet{break-after:page}.bridge-agreement-sheet:last-child{break-after:auto}.bridge-agreement-paper dt{font-weight:bold}.bridge-agreement-paper dd{margin:0 0 8px 0;border-bottom:1px solid #aaa}}";
    style.textContent+=" .bridge-agreement-table{width:100%;border-collapse:collapse;font-size:10pt}.bridge-agreement-table th,.bridge-agreement-table td{border:1px solid #888;padding:7px;text-align:left;vertical-align:top}.bridge-agreement-table th{width:25%;background:#eee}.bridge-agreement-sheet h1{text-align:center;margin-bottom:24px}.bridge-agreement-sheet{padding:12px 0 24px}";
    wrap.append(style);
    const pledge=el("section",null,"bridge-agreement-sheet");
    pledge.append(el("h1",d.pledge_title),el("p",i.institution+" 기관 귀중"));
    d.pledges.forEach(t=>pledge.append(el("p",t)));
    pledge.append(el("p",date(rec.confirmed_at)),el("p","소속(학교/학과)  "+[i.school,i.department].filter(Boolean).join(" / ")),
      el("p","실습생  "+i.name+"  (본인 계정 전자 확인)"));
    const privacy=el("section",null,"bridge-agreement-sheet");
    privacy.append(el("h1",d.privacy_title),paperDetails(d),el("p","수집·이용  □ 동의  □ 미동의".replace("□ 동의  □ 미동의",rec.collection?"☑ 동의  □ 미동의":"□ 동의  ☑ 미동의")));
    if(d.third_party)privacy.append(el("p","제3자 제공  "+(rec.third_party?"☑ 동의  □ 미동의":"□ 동의  ☑ 미동의")));
    privacy.append(el("p",date(rec.confirmed_at)),el("p","학번  "+(i.student_no||"미기재")),el("p","성명  "+i.name+"  (본인 계정 전자 확인)"));
    wrap.append(pledge,privacy);
    return wrap;
  }
  function showRecord(rec){
    const dialog=el("dialog");
    dialog.style.cssText="max-width:min(92vw,720px);max-height:88vh;overflow:auto;padding:24px;border:1px solid #aaa;border-radius:12px";
    const content=el("div",null,"bridge-agreement-paper");
    if(rec)content.append(paper(rec));else content.append(el("p","아직 제출된 서약·동의 기록이 없습니다."));
    dialog.append(content);
    if(rec)dialog.append(btn("인쇄 / PDF 저장",()=>{
      const output=el("div",null,"pr-print-only");
      const page=el("div",null,"bridge-agreement-paper");page.append(paper(rec));output.append(page);
      window.EorapPracticum.showPrint(output);
    }));
    dialog.append(btn("닫기",()=>dialog.close()));
    dialog.addEventListener("close",()=>dialog.remove(),{once:true});
    document.body.append(dialog);dialog.showModal();
  }
  function mount({db,person,status,onDone}){
    const d=status.policy.document;
    const section=el("section",null,"pr-panel");
    section.append(el("h1","실습 시작 전 서약·동의 확인"),el("p","처음 한 번 내용을 확인하고 제출해 주세요. 제출 후 개인 화면에서 출력할 수 있습니다."));
    const form=el("form");
    const pledge=el("fieldset");pledge.append(el("legend",d.pledge_title));
    const checks=[];
    for(const t of d.pledges){const label=el("label");label.style.display="block";const c=el("input");c.type="checkbox";c.required=true;checks.push(c);label.append(c," "+t);pledge.append(label);}
    const privacy=el("fieldset");privacy.append(el("legend",d.privacy_title),details(d));
    function choice(name,title){
      const group=el("fieldset");group.append(el("legend",title));
      for(const [v,t] of [["yes","동의합니다"],["no","동의하지 않습니다"]]){
        const label=el("label");label.style.marginRight="16px";const c=el("input");c.type="radio";c.name=name;c.value=v;c.required=true;label.append(c," "+t);group.append(label);
      }return group;
    }
    privacy.append(choice("collection","개인정보 수집·이용"));
    if(d.third_party)privacy.append(choice("third","개인정보 제3자 제공"));
    const identity=el("fieldset");identity.append(el("legend","본인 확인"),el("p",person.name+" · "+person.institution+" · "+person.cohort));
    for(const [key,title] of [["school","소속 대학"],["department","학과"],["student_no","학번"]]){
      const label=el("label",title+" (선택) ");label.style.display="block";const c=el("input");c.name=key;c.maxLength=key==="student_no"?40:100;label.append(c);identity.append(label);
    }
    const confirm=el("label");const c=el("input");c.type="checkbox";c.name="confirmed";c.required=true;confirm.append(c," 본인이 내용을 확인하고 제출합니다.");identity.append(confirm);
    const msg=el("p");msg.setAttribute("role","status");
    const submit=el("button","확인 및 제출","pr-btn pr-primary");submit.type="submit";
    form.append(pledge,privacy,identity,msg,submit);
    form.addEventListener("submit",async e=>{
      e.preventDefault();submit.disabled=true;
      const f=new FormData(form);
      try{
        const result=await call(db,person.id,"submit",{version:status.policy.version,pledge:checks.every(c=>c.checked),collection:f.get("collection")==="yes",third_party:d.third_party?f.get("third")==="yes":null,confirmed:c.checked,school:f.get("school"),department:f.get("department"),student_no:f.get("student_no")});
        status=result;
        if(result.complete)await onDone();
        else msg.textContent="동의하지 않은 항목이 있습니다. 담당자에게 문의해 주세요. 선택을 변경하려면 다시 제출할 수 있습니다.";
      }catch(err){msg.textContent=err.message;}finally{submit.disabled=false;}
    });
    section.append(form);return section;
  }
  window.BridgeAgreement={call,mount,showRecord};
})();
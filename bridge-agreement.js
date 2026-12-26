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
  function paper(rec){
    const d=rec.document,i=rec.identity;
    const wrap=el("div",null,"bridge-agreement-paper");
    const style=el("style");
    style.textContent=`
      .bridge-agreement-paper {color:#171717;font-family:"맑은 고딕","Malgun Gothic",sans-serif}
      .bridge-agreement-paper .bridge-agreement-sheet {box-sizing:border-box;background:white;position:relative;padding:7%;margin:0 auto 20px;aspect-ratio:210/297;border:1px solid #ddd;display:flex;flex-direction:column;overflow-wrap:anywhere}
      .bridge-agreement-paper h1 {text-align:center;line-height:1.3;letter-spacing:.08em;font-weight:700;color:#111;margin:0}
      .bridge-agreement-paper .agreement-pledge-title {font-size:clamp(20px,3.5vw,30px);border:1px solid #999;background:#eee;padding:1.7% 2%}
      .bridge-agreement-paper .agreement-pledge-body {margin-top:23%;font-size:clamp(13px,2vw,17px);line-height:1.9;text-align:justify;word-break:keep-all}
      .bridge-agreement-paper .agreement-pledge-body p {margin:0 0 1.8em;text-indent:1em}
      .bridge-agreement-paper .agreement-pledge-date {margin-top:auto;text-align:center;font-size:1.05em;letter-spacing:.08em}
      .bridge-agreement-paper .agreement-sign {text-align:right;line-height:1.9;margin:5% 0 0;font-size:1em}
      .bridge-agreement-paper .agreement-addressee {text-align:center;font-weight:700;font-size:1.2em;margin:7% 0 0}
      .bridge-agreement-paper .agreement-privacy-title {font-size:clamp(18px,3vw,26px);margin:0 0 4%}
      .bridge-agreement-paper .agreement-intro {font-size:.88em;line-height:1.55;margin:0 0 3%;word-break:keep-all}
      .bridge-agreement-paper .agreement-section-title {font-size:1em;margin:2% 0 1%;font-weight:700}
      .bridge-agreement-paper .agreement-table {border-collapse:collapse;width:100%;table-layout:fixed;font-size:.78em;line-height:1.45}
      .bridge-agreement-paper .agreement-table th,.bridge-agreement-paper .agreement-table td {border:1px solid #777;padding:5px 4px;text-align:center;vertical-align:middle;word-break:normal;overflow-wrap:anywhere;color:#171717}
      .bridge-agreement-paper .agreement-table th {background:#e6e6e6;font-weight:700}
      .bridge-agreement-paper .agreement-refusal {font-size:.82em;line-height:1.55;margin:3% 0}
      .bridge-agreement-paper .agreement-choice {text-align:center;font-size:1.05em;font-weight:700;margin:3% 0}
      .bridge-agreement-paper .agreement-confirm {font-size:.85em;border-top:2px solid #333;padding-top:3%;line-height:1.6;margin-top:2%}
      .bridge-agreement-paper .agreement-privacy-date {text-align:center;margin:3% 0;font-size:1em}
      .bridge-agreement-paper .agreement-privacy-sign {text-align:right;margin-top:auto;line-height:1.7}
      @media print {
        .pr-print-only .bridge-agreement-paper .bridge-agreement-sheet {width:100%;height:258mm;min-height:0;aspect-ratio:auto;border:0;margin:0;padding:5mm;break-after:page;break-inside:avoid;font:12pt/1.5 "맑은 고딕","Malgun Gothic",sans-serif}
        .pr-print-only .bridge-agreement-paper .bridge-agreement-sheet:last-child {break-after:auto}
        .pr-print-only .bridge-agreement-paper h1.agreement-pledge-title {font-size:23pt;padding:3mm 2mm;margin:0}
        .pr-print-only .bridge-agreement-paper .agreement-pledge-body {margin-top:24mm;font-size:12pt;line-height:1.9}
        .pr-print-only .bridge-agreement-paper .agreement-pledge-date {margin-top:auto;font-size:13pt}
        .pr-print-only .bridge-agreement-paper .agreement-sign {font-size:12pt;margin:12mm 0 0}
        .pr-print-only .bridge-agreement-paper .agreement-addressee {font-size:15pt;margin:12mm 0 4mm}
        .pr-print-only .bridge-agreement-paper h1.agreement-privacy-title {font-size:18pt;margin:0 0 7mm}
        .pr-print-only .bridge-agreement-paper .agreement-intro {font-size:10pt;margin:0 0 4mm}
        .pr-print-only .bridge-agreement-paper .agreement-section-title {font-size:11pt;margin:3mm 0 1.5mm}
        .pr-print-only .bridge-agreement-paper .agreement-table {font-size:9pt}
        .pr-print-only .bridge-agreement-paper .agreement-table th,.pr-print-only .bridge-agreement-paper .agreement-table td {padding:2mm 1.4mm;border: .6pt solid #777}
        .pr-print-only .bridge-agreement-paper .agreement-refusal,.pr-print-only .bridge-agreement-paper .agreement-confirm {font-size:10pt}
      }`;
    wrap.append(style);
    const dateOnly=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",year:"numeric",month:"long",day:"numeric"}).format(new Date(rec.confirmed_at));
    const pledge=el("section",null,"bridge-agreement-sheet");
    pledge.append(el("h1",d.pledge_title,"agreement-pledge-title"));
    const body=el("div",null,"agreement-pledge-body");
    body.append(el("p",d.pledges[0]),el("p",d.pledges.slice(1).join(" ")));
    pledge.append(body,el("p",dateOnly,"agreement-pledge-date"));
    const sign=el("div",null,"agreement-sign");
    sign.append(el("div","소속(학교/학과) : "+([i.school,i.department].filter(Boolean).join(" / ")||"________________")),
      el("div","실 습 생 : "+i.name+"  (본인 계정 전자 확인)"));
    pledge.append(sign,el("p",i.institution+" 기관 귀중","agreement-addressee"));
    function grid(headers,values,widths){
      const t=el("table",null,"agreement-table"),cols=el("colgroup"),head=el("thead"),hr=el("tr"),tb=el("tbody"),row=el("tr");
      widths.forEach(w=>{const c=el("col");c.style.width=w+"%";cols.append(c);});
      headers.forEach(h=>hr.append(el("th",h)));values.forEach(v=>row.append(el("td",v)));
      head.append(hr);tb.append(row);t.append(cols,head,tb);return t;
    }
    const privacy=el("section",null,"bridge-agreement-sheet");
    privacy.append(el("h1",d.privacy_title,"agreement-privacy-title"),
      el("p","현장실습 신청 및 운영과 관련하여 아래 개인정보 처리 내용을 확인하고 동의 여부를 표시해 주시기 바랍니다.","agreement-intro"),
      el("h2","1. [개인정보 수집 및 이용 동의]","agreement-section-title"),
      grid(["수집·이용 대상","수집·이용 개인정보 항목","개인정보 수집·이용 목적","보유기간"],
        ["청소년기관 현장실습 신청(실습생)",d.items,d.purpose,d.retention],[16,33,26,25]),
      el("h2","2. [개인정보의 제3자 제공]","agreement-section-title"));
    const third=d.third_party;
    privacy.append(grid(["개인정보를 제공받는 자","제공하는 개인정보 항목","제공받는 자의 이용 목적","보유기간"],
      third?[third.recipient,third.items,third.purpose,third.retention]:["해당 없음","제공 동의 대상 없음","해당 없음","해당 없음"],[20,30,25,25]));
    privacy.append(el("p","※ "+d.refusal+(third?" "+third.refusal:""),"agreement-refusal"));
    const choice=el("p","수집·이용  "+(rec.collection?"☑ 동의함   □ 동의하지 않음":"□ 동의함   ☑ 동의하지 않음"),"agreement-choice");
    privacy.append(choice);
    if(third)privacy.append(el("p","제3자 제공  "+(rec.third_party?"☑ 동의함   □ 동의하지 않음":"□ 동의함   ☑ 동의하지 않음"),"agreement-choice"));
    privacy.append(el("p","본인은 위 개인정보 동의 내용을 확인하고 본인의 의사에 따라 제출합니다.","agreement-confirm"),
      el("p",dateOnly,"agreement-privacy-date"));
    const ps=el("div",null,"agreement-privacy-sign");
    ps.append(el("div","학 번 : "+(i.student_no||"________________")),el("div","성 명 : "+i.name+"  (본인 계정 전자 확인)"));
    privacy.append(ps);wrap.append(pledge,privacy);return wrap;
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
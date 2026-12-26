const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const crypto=require("node:crypto");
const path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"..","bridge-participation.js"),"utf8");
class Node{
 constructor(tag,text="",cls=""){this.tag=tag;this.textContent=text??"";this.className=cls;this.children=[];this.value="";this.events={};this.hidden=false;this.disabled=false;this.checked=false;this.attrs={};this.style={};}
 append(...nodes){for(const n of nodes){if(n.parent)n.remove();n.parent=this;this.children.push(n);}}
 prepend(n){if(n.parent)n.remove();n.parent=this;this.children.unshift(n);}
 remove(){if(this.parent){const i=this.parent.children.indexOf(this);if(i>=0)this.parent.children.splice(i,1);this.parent=null;}}
 replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.append(...nodes);}
 addEventListener(name,fn){this.events[name]=fn;}
 setAttribute(k,v){this.attrs[k]=v;}
 matches(s){return s.split(",").includes(this.tag);}
 scrollIntoView(){}
 async click(){if(!this.disabled)await this.events.click?.({currentTarget:this});}
 change(v){this.value=v;this.events.change?.({currentTarget:this});}
}
const el=(t,v,c)=>new Node(t,v,c);
const layout=(c,...nodes)=>{const n=el("div","",c);n.append(...nodes);return n;};
const button=(v,fn)=>{const n=el("button",v);n.addEventListener("click",fn);return n;};
const field=(v,n)=>{const x=el("label",v);x.append(n);return x;};
const input=(type,v="")=>{const n=el("input");n.type=type;n.value=v;return n;};
const select=(opts,v="")=>{const n=el("select");n.options=opts;n.value=v;return n;};
function nodes(n,p){const a=p(n)?[n]:[];return a.concat(...n.children.map(c=>nodes(c,p)));}
function find(n,p){const hit=nodes(n,p)[0];assert.ok(hit,"element missing");return hit;}
const btn=(n,t)=>find(n,x=>x.tag==="button"&&x.textContent===t);
const label=(n,t)=>find(n,x=>x.tag==="label"&&x.textContent===t).children[0];
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function context(db,capture){const window={EorapPracticum:{el,layout,button,field,input,select,panel:layout}};vm.runInNewContext(source,{window,crypto:crypto.webcrypto,confirm:()=>true,queueMicrotask, setTimeout,URL:capture?{createObjectURL(blob){capture(blob);return "blob:test";},revokeObjectURL(){}}:URL,Blob,TextEncoder,console});return window.BridgeParticipation;}
test("builder can add, duplicate, reorder, preview and save reusable templates",async()=>{
 let payload;const db={rpc:async(fn,{p_action,p_data})=>{if(p_action==="staff_list")return {data:[]};if(p_action==="save_survey"){payload=p_data;return {data:{id:"survey"}};}throw Error(p_action);}};
 const bridge=context(db),root=bridge.staffSurvey(db,"sosa",[]);await flush();await btn(root,"새 설문 만들기").click();
 const row=nodes(root,n=>n.className==="bridge-part-card").find(n=>nodes(n,x=>x.tag==="label"&&x.textContent==="응답 유형").length&&n.children.some(x=>x.className==="bridge-part-toolbar"));
 assert.ok(row);
 label(row,"응답 유형").change("multi");const opt=nodes(row,n=>n.tag==="input"&&n.maxLength===100);assert.equal(opt.length,2);opt[0].value="A";opt[1].value="B";await btn(row,"복제").click();
 const qrows=nodes(root,n=>n.className==="bridge-part-card"&&n.children.some(x=>x.className==="bridge-part-toolbar"));assert.equal(qrows.length,4);
 await btn(qrows[1],"↓ 아래로").click();await btn(root,"+ 구역 추가").click();const sections=nodes(root,n=>n.className==="bridge-part-card"&&n.children.some(x=>x.className==="bridge-part-toolbar"));label(sections[4],"질문 / 구역 제목").value="마무리";
 await btn(root,"실습생 화면 미리보기").click();assert.ok(find(root,n=>n.textContent==="이 화면은 미리보기이며 응답이 저장되지 않습니다."));
 await btn(root,"별도 템플릿으로 저장").click();assert.ok(payload);assert.equal(payload.is_template,true);assert.equal(payload.id,null);assert.equal(payload.questions.filter(q=>q.type==="multi").length,2);assert.equal(payload.questions.filter(q=>q.type==="section").length,1);assert.equal(new Set(payload.questions.map(q=>q.id)).size,5);
});
test("student multi and scale control submit correct JSON; section omitted",async()=>{
 let payload;const db={rpc:async(fn,{p_action,p_data})=>{if(p_action==="student_list")return {data:[{id:"survey",title:"QA",kind:"custom",available:true,questions:[{id:"s",type:"section",label:"구역"},{id:"m",type:"multi",label:"복수",options:["A","B"],required:true},{id:"v",type:"scale",label:"척도",scale_max:7,required:true}]}]};if(p_action==="submit"){payload=p_data;return {data:{ok:true}};}throw Error(p_action);}};
 const root=context(db).studentSurvey(db,"person");await flush();label(root,"A").checked=true;const scale=find(root,n=>n.tag==="input"&&n.type==="radio"&&n.value==="7");scale.checked=true;assert.equal(nodes(root,n=>n.tag==="input"&&n.type==="radio").length,7);await btn(root,"응답 제출").click();assert.ok(payload);assert.equal(JSON.stringify(payload.answers),JSON.stringify({m:["A"],v:7}));assert.ok(!("s" in payload.answers));
});

test("rank CSV expands all configured places into individual columns, including blanks",async()=>{
 let blob;const q={id:"r",type:"rank",label:"특성화 선호도",rank_max:4,options:["A","B","C","D"]};
 const surveys=[{id:"s",title:"선호도",kind:"specialty",status:"closed",institution_id:"sosa",questions:[q]}];
 const db={rpc:async(fn,{p_action})=>{if(p_action==="staff_list")return {data:surveys};if(p_action==="results")return {data:{count:2,total:2,stats:[],responses:[{name:"응답1",institution:"sosa",submitted_at:"2026-12-18",answers:{r:["A","B","C","D"]}},{name:"응답2",institution:"sosa",submitted_at:"2026-12-18",answers:{r:["D","A"]}}]}};throw Error(p_action);}};
 const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();await btn(root,"응답 CSV 저장").click();
 const csv=await blob.text();
 assert.ok(csv.includes('"이름","기관","제출 시각","1순위","2순위","3순위","4순위"'));
 assert.ok(csv.includes('"응답1","sosa","2026-12-18","A","B","C","D"'));
 assert.ok(csv.includes('"응답2","sosa","2026-12-18","D","A","",""'));
});
test("mixed surveys disambiguate multiple rank columns and retain non-rank values",async()=>{
 let blob;const q=(id,label)=>({id,type:"rank",label,options:["A","B","C"]});
 const surveys=[{id:"s",title:"복합 조사",kind:"custom",status:"closed",institution_id:"sosa",questions:[q("r1","교육"),{id:"m",type:"multi",label:"분야",options:["X","Y"]},q("r2","방문")]}];
 const db={rpc:async(fn,{p_action})=>{if(p_action==="staff_list")return {data:surveys};if(p_action==="results")return {data:{count:1,total:1,stats:[],responses:[{name:"응답1",institution:"sosa",submitted_at:"2026-12-18",answers:{r1:["A"],m:["X","Y"],r2:["C","B"]}}]}};throw Error(p_action);}};
 const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();await btn(root,"응답 CSV 저장").click();
 const csv=await blob.text();
 assert.ok(csv.includes('"교육 - 1순위","교육 - 2순위","교육 - 3순위","분야","방문 - 1순위","방문 - 2순위","방문 - 3순위"'));
 assert.ok(csv.includes('"A","","","X → Y","C","B",""'));
});

test("rank preference uses percent; named survey assignment respects capacities and xlsx export",async()=>{
 let blob;const q={id:"r",type:"rank",label:"선호도",options:["목공","디지털"],rank_max:2};
 const surveys=[{id:"s",title:"배정",kind:"specialty",status:"closed",institution_id:"sosa",response_count:2,target_count:3,questions:[q]}];
 const result={count:2,total:3,stats:[{id:"r",type:"rank",label:"선호도",answered:2,rank_max:2,counts:[{option:"목공",count:2,first:2,rank_counts:[2,0]},{option:"디지털",count:2,first:0,rank_counts:[0,2]}]}],responses:[{name:"A",institution:"sosa",submitted_at:"2026-12-18T09:00",answers:{r:["목공","디지털"]}},{name:"B",institution:"sosa",submitted_at:"2026-12-18T09:01",answers:{r:["목공","디지털"]}}],missing:[{name:"C",institution:"sosa"}]};
 const db={rpc:async(fn,{p_action})=>{if(p_action==="staff_list")return {data:surveys};if(p_action==="results")return {data:result};throw Error(p_action);}};
 const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();
 assert.ok(nodes(root,n=>n.textContent.includes("1순위 100%")).length>0);
 const cap1=label(root,"목공"),cap2=label(root,"디지털");cap1.value="1";cap2.value="1";await btn(root,"배정안 생성").click();assert.ok(find(root,n=>n.textContent==="배정 2명 · 미배정 0명"));
 const assigned=nodes(root,n=>n.tag==="label"&&n.textContent==="배정 프로그램").map(n=>n.children[0].value);assert.deepEqual(assigned,["목공","디지털"]);
 await btn(root,"배정 명단 Excel 저장").click();assert.ok(blob);const bytes=Buffer.from(await blob.arrayBuffer());assert.equal(bytes.readUInt32LE(0),0x04034b50);assert.ok(bytes.includes(Buffer.from("xl/worksheets/sheet2.xml")));
 await btn(root,"설문 결과 Excel 저장").click();const bytes2=Buffer.from(await blob.arrayBuffer());assert.ok(bytes2.includes(Buffer.from("xl/worksheets/sheet3.xml")));
 if(process.env.BRIDGE_XLSX_QA)fs.writeFileSync(process.env.BRIDGE_XLSX_QA,bytes2);
});
test("anonymous results do not offer allocation or individual export",async()=>{
 const s={id:"s",title:"익명",kind:"custom",status:"closed",anonymous:true,institution_id:"sosa",questions:[{id:"r",type:"rank",label:"순위",options:["A","B"]}]};
 const db={rpc:async(fn,{p_action})=>({data:p_action==="staff_list"?[s]:{count:3,total:5,suppressed:true}})};
 const root=context(db).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();
 assert.ok(nodes(root,n=>n.textContent.includes("5명 이상")).length>0);assert.equal(nodes(root,n=>n.tag==="button"&&n.textContent.includes("배정")).length,0);assert.equal(nodes(root,n=>n.tag==="button"&&n.textContent==="응답 CSV 저장").length,0);
});
test("multi institution and cohort targeting is submitted with selected checkboxes",async()=>{
 let payload;const db={rpc:async(fn,{p_action,p_data})=>{if(p_action==="staff_list")return {data:[]};if(p_action==="save_survey"){payload=p_data;return {data:{id:"s"}};}throw Error(p_action);}};
 const root=context(db).staffSurvey(db,"all",[{id:"c1",name:"1차",institution_id:"a"},{id:"c2",name:"2차",institution_id:"b"}],[{id:"a",name:"기관 A"},{id:"b",name:"기관 B"}]);await flush();await btn(root,"새 설문 만들기").click();
 label(root,"기관 A").checked=true;label(root,"기관 B").checked=true;label(root,"기관 A · 1차").checked=true;label(root,"기관 B · 2차").checked=true;
 await btn(root,"초안 저장").click();assert.ok(payload);assert.equal(JSON.stringify(payload.target_institutions),'["a","b"]');assert.equal(JSON.stringify(payload.target_cohorts),'["c1","c2"]');
});

test("phase5 group analysis uses valid question response denominators and cohort labels",async()=>{
 let blob;const q={id:"q",type:"rank",label:"선호",options:["A","B"],rank_max:2};
 const survey={id:"s",title:"조사",status:"closed",institution_id:"sosa",questions:[q]};
 const result={count:3,total:3,stats:[],responses:[{institution:"sosa",cohort:"c1",answers:{q:["A","B"]}},{institution:"sosa",cohort:"c1",answers:{}},{institution:"sosa",cohort:"c2",answers:{q:["B","A"]}}]};
 const db={rpc:async(fn,{p_action})=>({data:p_action==="staff_list"?[survey]:result})};const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[{id:"c1",name:"1차"},{id:"c2",name:"2차"}]);await flush();await btn(root,"결과 조회·새로고침").click();label(root,"비교 기준").change("cohort");assert.ok(nodes(root,n=>n.tag==="td"&&n.textContent==="1차").length);await btn(root,"그룹 비교 Excel 저장").click();const bytes=Buffer.from(await blob.arrayBuffer());assert.ok(bytes.includes(Buffer.from("1차")));assert.ok(bytes.includes(Buffer.from("<v>100</v>")));
});
test("phase5 compare identical questions only and show percentage point differences",async()=>{
 let blob;const q={id:"q",type:"single",label:"만족",options:["예","아니오"]};const surveys=[{id:"a",title:"사전",status:"closed",institution_id:"sosa",created_at:"2026-01-01",questions:[q]},{id:"b",title:"사후",status:"closed",institution_id:"sosa",created_at:"2026-02-01",questions:[{...q,id:"q2"}]}];
 const db={rpc:async(fn,{p_action,p_data})=>p_action==="staff_list"?{data:surveys}:{data:{count:10,total:10,stats:[{id:p_data.id==="a"?"q":"q2",answered:10,counts:[{option:"예",count:p_data.id==="a"?5:8},{option:"아니오",count:p_data.id==="a"?5:2}]}]}}};
 const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();label(root,"기준 설문").value="a";label(root,"비교 설문").value="b";await btn(root,"설문 비교 분석").click();assert.ok(nodes(root,n=>n.textContent==="+30%p").length);await btn(root,"설문 비교 Excel 저장").click();assert.ok(Buffer.from(await blob.arrayBuffer()).includes(Buffer.from("+30%p")));surveyChange();
 function surveyChange(){assert.ok(nodes(root,n=>n.textContent==="2026").length);}
});
test("phase5 report escapes user content and omits personal response data",async()=>{
 let blob;const q={id:"q",type:"text",label:"의견"};const survey={id:"s",title:"<script>test</script>",status:"closed",institution_id:"sosa",questions:[q]};const result={count:1,total:1,stats:[{id:"q",answered:1}],responses:[{name:"PRIVATE_PERSON",answers:{q:"PRIVATE_ANSWER"}}]};
 const db={rpc:async(fn,{p_action})=>({data:p_action==="staff_list"?[survey]:result})};const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();label(root,"결과 해석 및 개선·환류 계획").value="<img onerror=alert(1)>";await btn(root,"인쇄용 보고서(HTML) 저장").click();const html=await blob.text();assert.ok(html.includes("&lt;script&gt;"));assert.ok(html.includes("&lt;img"));assert.ok(!html.includes("PRIVATE_PERSON"));assert.ok(!html.includes("PRIVATE_ANSWER"));
});

test("rank gaps and duplicates rejected; locked submission disables every answer field",async()=>{
 let writes=0,last;const s={id:"s",title:"순위",kind:"specialty",status:"published",available:true,allow_revision:false,questions:[{id:"r",type:"rank",label:"순위",options:["A","B","C"],required:true,rank_max:3}]};const db={rpc:async(fn,{p_action,p_data})=>p_action==="student_list"?{data:[s]}:(writes++,last=p_data,{data:{ok:true}})};
 const root=context(db).studentSurvey(db,"p");await flush();const one=label(root,"1순위"),two=label(root,"2순위"),three=label(root,"3순위");three.value="C";await btn(root,"응답 제출").click();assert.equal(writes,0);assert.ok(nodes(root,n=>n.textContent.includes("빈칸 없이")).length);one.value="A";two.value="A";await btn(root,"응답 제출").click();assert.equal(writes,0);assert.ok(nodes(root,n=>n.textContent.includes("중복 없이")).length);two.value="B";await btn(root,"응답 제출").click();assert.equal(writes,1);assert.equal(JSON.stringify(last.answers.r),'["A","B","C"]');assert.ok(one.disabled&&two.disabled&&three.disabled);assert.equal(nodes(root,n=>n.tag==="button"&&n.textContent==="응답 제출").length,0);assert.ok(nodes(root,n=>n.textContent.includes("응답 완료 1건")).length);
});
test("editable survey switches to revision button and failed save keeps controls editable",async()=>{
 let attempts=0;const s={id:"s",title:"단답",kind:"custom",status:"published",available:true,allow_revision:true,questions:[{id:"q",type:"short",label:"질문",required:true}]};
 const db={rpc:async(fn,{p_action})=>p_action==="student_list"?{data:[s]}:++attempts===1?{error:{message:"네트워크 오류"}}:{data:{ok:true}}};
 const root=context(db).studentSurvey(db,"p");await flush();const field=find(root,n=>n.tag==="input"&&n.type==="text");field.value="응답";await btn(root,"응답 제출").click();assert.ok(!field.disabled);assert.ok(nodes(root,n=>n.textContent==="네트워크 오류").length);await btn(root,"응답 제출").click();assert.ok(!field.disabled);assert.ok(btn(root,"응답 수정"));field.value="수정";await btn(root,"응답 수정").click();assert.equal(attempts,3);
});
test("staff publish, student submit, staff close and export complete a survey lifecycle",async()=>{
 let blob;let responses=[];const s={id:"s",title:"통합 테스트",kind:"specialty",status:"draft",institution_id:"sosa",questions:[{id:"r",type:"rank",label:"희망 프로그램",required:true,rank_max:2,options:["A","B"]}],allow_revision:true,target_count:1};
 const db={rpc:async(fn,{p_action,p_data})=>{switch(p_action){case "staff_list":return {data:[{...s,response_count:responses.length}]};case "publish":s.status="published";return {data:{ok:true}};case "student_list":return {data:[{...s,available:s.status==="published",answered:responses.length>0}]};case "submit":assert.equal(s.status,"published");responses=[{name:"QA",institution:"sosa",cohort:"c1",submitted_at:"2026-12-18T10:00",answers:p_data.answers}];return {data:{ok:true}};case "close":s.status="closed";return {data:{ok:true}};case "results":return {data:{count:responses.length,total:1,responses,stats:[{id:"r",label:"희망 프로그램",type:"rank",answered:1,rank_max:2,counts:[{option:"A",count:1,rank_counts:[1,0]},{option:"B",count:1,rank_counts:[0,1]}]}]}};default:throw Error(p_action);}}};
 const bridge=context(db,b=>blob=b),admin=bridge.staffSurvey(db,"sosa",[]);await flush();await btn(admin,"게시").click();assert.equal(s.status,"published");const student=bridge.studentSurvey(db,"qa");await flush();label(student,"1순위").value="A";label(student,"2순위").value="B";await btn(student,"응답 제출").click();assert.equal(responses.length,1);await btn(admin,"종료").click();assert.equal(s.status,"closed");await btn(admin,"결과 조회·새로고침").click();await btn(admin,"응답 CSV 저장").click();assert.ok((await blob.text()).includes('"A","B"'));await btn(admin,"보고서 Excel 저장").click();assert.equal(Buffer.from(await blob.arrayBuffer()).readUInt32LE(0),0x04034b50);
});

function zipEntry(bytes,path){
 let offset=0;while(offset+30<=bytes.length&&bytes.readUInt32LE(offset)===0x04034b50){const length=bytes.readUInt32LE(offset+18),nameLength=bytes.readUInt16LE(offset+26),extraLength=bytes.readUInt16LE(offset+28);const name=bytes.subarray(offset+30,offset+30+nameLength).toString("utf8");const start=offset+30+nameLength+extraLength;if(name===path)return bytes.subarray(start,start+length).toString("utf8");offset=start+length;}throw Error("No ZIP entry "+path);
}
test("preference Excel opens with individual rank columns D through G and separate list export matches",async()=>{
 let blob;const q={id:"r",type:"rank",label:"특성화 프로그램",rank_max:"4",options:["소사청 목공","소사청 디지털","고리울 영상","산울림 환경"]};
 const survey={id:"s",title:"선호도 조사",kind:"specialty",institution_id:"sosa",status:"published",questions:[q]};
 const result={count:1,total:1,stats:[{id:"r",type:"rank",label:q.label,answered:1,rank_max:4,counts:q.options.map((option,i)=>({option,count:i<3?1:0,rank_counts:Array.from({length:4},(_,j)=>i===j&&i<3?1:0)}))}],responses:[{name:"점검",institution:"sosa",submitted_at:"2026-12-18T06:00:39Z",answers:{r:q.options.slice(0,3)}}]};
 const db={rpc:async(fn,{p_action})=>({data:p_action==="staff_list"?[survey]:result})};const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();
 await btn(root,"설문 결과 Excel 저장").click();const bytes=Buffer.from(await blob.arrayBuffer()),wb=zipEntry(bytes,"xl/workbook.xml");assert.ok(wb.indexOf('name="응답 목록"')<wb.indexOf('name="집계"'));const sheet=zipEntry(bytes,"xl/worksheets/sheet1.xml");
 for(const [cell,val] of [["D1","1순위"],["E1","2순위"],["F1","3순위"],["G1","4순위"],["D2","소사청 목공"],["E2","소사청 디지털"],["F2","고리울 영상"],["G2",""]])assert.ok(sheet.includes('<c r="'+cell+'" t="inlineStr"><is><t xml:space="preserve">'+val+'</t>'),cell);
 await btn(root,"응답 목록 Excel 저장").click();const single=Buffer.from(await blob.arrayBuffer());assert.equal(zipEntry(single,"xl/worksheets/sheet1.xml"),sheet);assert.ok(!zipEntry(single,"xl/workbook.xml").includes('name="집계"'));if(process.env.BRIDGE_RANK_QA)fs.writeFileSync(process.env.BRIDGE_RANK_QA,single);
});

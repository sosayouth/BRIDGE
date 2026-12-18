// Guest-only read adapter. No Supabase client, network, or persistent storage.
export async function createGuestClient(role) {
  const {createDemo}=await import("./practicum-demo.js?v=6");
  const ui=window.EorapPracticum;
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  const dayAt=n=>new Date(Date.parse(today)+n*86400000).toISOString().slice(0,10);
  const demo=createDemo(today,ui.diaryMinutes);
  const org={id:"guest-center",name:"예시 청소년센터",is_active:true,sort_order:1};
  const cohort={id:"guest-cohort",institution_id:org.id,name:"2027년 1차 (예시)",year:2027,start_date:dayAt(-1),end_date:dayAt(21),target_hours:130,created_at:today};
  const profile={user_id:"guest-preview",email:"guest@example.invalid",display_name:"게스트 체험",role:"institution_admin",institution_id:org.id,status:"active",created_at:today};
  const person={...demo.person,institution:org.name,cohort:cohort.name,institution_id:org.id,cohort_id:cohort.id,role:"trainee",status:"in_progress",practice_status:"in_progress",account:"active",reviewer_id:"guest-instructor",reviewer_name:"예시 실습지도자",co_reviewers:[],email:"student@example.invalid",created_at:today};
  const reviewer={id:"guest-instructor",user_id:"guest-instructor",name:"예시 실습지도자",label:"예시 실습지도자",email:"instructor@example.invalid"};
  const days=[dayAt(-1),today,dayAt(1)].map(day=>({day,cancelled:false,due_at:day+"T18:00:00+09:00"}));
  const items=demo.progress().items.map(i=>({...i,person_name:person.name,institution:org.name,cohort:cohort.name,can_review:true}));
  const template={code:"demo-report",family:"demo-report",title:"기관 운영분석 보고서",fields:items.find(i=>!i.day).fields,revision:1,active:true,position:1};
  const board={can_manage:true,roster:[person],reviewers:[reviewer],items,days,today,diary_deadline:{delay_days:1,cutoff:"18:00"},templates:[template],report_catalog:[template],assignments:[],multi_reviewer_enabled:true};
  const notice={id:"guest-notice",institution_id:org.id,kind:"notice",title:"실습 오리엔테이션 안내 (예시)",body:"실습 첫날에는 기관 소개, 안전교육, 실습 목표 설정을 진행합니다.",published:true,created_at:today+"T09:00:00+09:00"};
  const survey={id:"guest-survey",institution_id:org.id,cohort_id:cohort.id,title:"특성화 교육 선호도 조사 (예시)",kind:"specialty",status:"published",available:true,answered:false,anonymous:false,allow_revision:true,description:"참여하고 싶은 교육을 순서대로 선택해 주세요.",questions:[{id:"q1",type:"rank",label:"참여하고 싶은 교육",options:["목공","디지털","영상"],rank_max:3,required:true}],created_at:today+"T09:00:00+09:00",closes_at:dayAt(7)+"T18:00:00+09:00",response_count:2,total:3};
  const rows={institutions:[org],cohorts:[cohort],people:[person],staff_profiles:[profile,{...profile,user_id:reviewer.id,email:reviewer.email,display_name:reviewer.name,role:"instructor"}],manual_editors:[],monthly_metrics:[{id:"guest-month",institution_id:org.id,month:today.slice(0,7)+"-01",participants:1,days:2,hours:8,education:1,projects:1,completions:0,created_at:today}],instructor_profiles:[],instructor_career_entries:[],audit_logs:[]};
  const denied=()=>({data:null,error:{message:"게스트는 조회 전용입니다. 실제 기록은 저장하거나 변경할 수 없습니다."}});
  const ok=data=>({data:structuredClone(data),error:null});
  const entry={id:person.id,name:person.name,start_time:"09:00",end_time:"18:00",raw_start:"09:00",raw_end:"18:00",history:[],minutes:480,revision:1};
  const time={starts:"09:00",ends:"18:00",break_minutes:60};
  const report={person:person.name,person_name:person.name,rows:days.filter(d=>d.day<=today).map(d=>({day:d.day,entry,minutes:480,diary_minutes:480,starts:"09:00",ends:"18:00",break_minutes:60}))};
  function from(table){
    let result=rows[table]||[],blocked=false;
    const q={select(){return this},eq(k,v){result=result.filter(x=>x[k]===v||(k==="month"&&String(x[k]).slice(0,7)===String(v).slice(0,7)));return this},in(k,v){result=result.filter(x=>v.includes(x[k]));return this},is(k,v){return this.eq(k,v)},order(){return this},limit(n){result=result.slice(0,n);return this},range(a,b){result=result.slice(a,b+1);return this},insert(){blocked=true;return this},update(){blocked=true;return this},upsert(){blocked=true;return this},delete(){blocked=true;return this},single:async()=>blocked?denied():ok(result[0]||null),maybeSingle:async()=>blocked?denied():ok(result[0]||null),then(resolve,reject){return Promise.resolve(blocked?denied():ok(result)).then(resolve,reject)}};
    return q;
  }
  const db={from,auth:{getUser:async()=>({data:{user:{id:profile.user_id}},error:null}),getSession:async()=>({data:{session:null},error:null}),updateUser:async()=>denied()},functions:{invoke:async()=>denied()},storage:{from:()=>({download:async()=>denied(),upload:async()=>denied(),remove:async()=>denied(),createSignedUrl:async()=>denied()})},async rpc(name,args={}){
    switch(name){
      case "practicum_home":return ok([person]);
      case "practicum_student":return ok({...demo.progress(),items});
      case "practicum_item":case "practicum_open":{const item=items.find(i=>i.id===(args.p_work||args.p_item));return item?ok(item):denied();}
      case "practicum_board":return ok(board);
      case "practicum_today_tasks":return ok([]);
      case "practicum_attendance_status":return ok({...time,configured:true,available:true,day:args.p_day||today,can_record:false,can_request:false,entry});
      case "practicum_attendance_manage":return ok({...time,enabled:true,available:true,day:args.p_day||today,today,local_time:"18:00",day_starts:time.starts,day_ends:time.ends,day_break_minutes:60,active_from:dayAt(-1),days:days.map(d=>d.day),rows:[entry],tag:null});
      case "practicum_attendance_report":return ok(report);
      case "practicum_shared_list":return ok([notice]);
      case "practicum_archive_list":case "bridge_admin_trash_list":case "practicum_integrity_summary":return ok([]);
      case "bridge_staff_email_status":return ok(rows.staff_profiles.map(p=>({user_id:p.user_id,verified:true})));
      case "bridge_print_defaults":return args.p_settings==null?ok({settings:null,revision:0}):denied();
      case "bridge_operation_defaults":return args.p_settings==null?ok({settings:{...time,delay_days:1,cutoff:"18:00"},revision:1}):denied();
      case "practicum_roster_profile":return ok(person);
      case "bridge_participation":switch(args.p_action){
        case "student_list":case "staff_list":return ok([survey]);
        case "suggestion_list":return ok([{id:"guest-suggestion",title:"실습 일정 확인 개선 (예시)",category:"idea",body:"실습 일정과 준비물을 한눈에 볼 수 있으면 좋겠습니다.",status:"reviewing",created_at:today}]);
        case "results":return ok({count:2,total:3,responses:[],stats:[{...survey.questions[0],answered:2,counts:[{option:"목공",count:2,rank_counts:[1,1,0]},{option:"디지털",count:2,rank_counts:[1,0,1]},{option:"영상",count:2,rank_counts:[0,1,1]}]}]});
        default:return denied();
      }
      default:return denied();
    }
  }};
  return {db,profile,person,progress:{...demo.progress(),items},org,cohort};
}

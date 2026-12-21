(() => {
  "use strict";
  const form=document.getElementById("setup"),status=document.getElementById("status"),save=document.getElementById("save"),password=document.getElementById("password"),confirm=document.getElementById("confirm-password");
  const params=new URLSearchParams(location.hash.slice(1));
  let token=params.get("token_hash"),verified=false,complete=false;
  if(params.getAll("token_hash").length!==1||! /^[a-f0-9]{56,64}$/i.test(token||"")||[...params.keys()].some(k=>k!=="token_hash")){
    status.textContent="가입 링크가 없거나 올바르지 않습니다. 기관관리자에게 새 링크를 요청하세요.";return;
  }
  // The fragment is never sent to the page hosting server. Do not consume on page load.
  // A separate in-memory Auth client prevents replacing an already signed-in staff session.
  const cfg=window.EORAPSHOW_CONFIG||{};
  if(!window.supabase||!cfg.url||!cfg.publishableKey){status.textContent="인증 서버 준비에 실패했습니다. 잠시 후 다시 접속하세요.";return;}
  const db=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:"bridge-staff-setup-only"}});
  form.hidden=false;status.textContent="가입할 본인의 비밀번호를 입력하세요.";
  form.addEventListener("submit",async event=>{
    event.preventDefault();if(save.disabled||complete)return;
    const value=password.value;
    if(value.length<10||value.length>1024||!value.trim()||value!==confirm.value){status.textContent="10자 이상의 동일한 비밀번호를 입력하세요.";return;}
    save.disabled=true;status.textContent="가입 및 비밀번호 설정 중입니다.";
    try{
      if(!verified){
        const result=await db.auth.verifyOtp({token_hash:token,type:"invite"});
        if(result.error||!result.data?.user?.id||!result.data?.session){status.textContent="가입 링크가 만료되었거나 사용되었습니다. 기관관리자에게 새 링크를 요청하세요.";return;}
        token=null;history.replaceState(null,"",location.pathname);
        const user=result.data.user;
        const profile=await db.from("staff_profiles").select("user_id,email,status").eq("user_id",user.id).single();
        if(profile.error||profile.data?.user_id!==user.id||profile.data.email!==user.email||!["pending","active"].includes(profile.data.status)){status.textContent="등록된 직원 계정을 확인할 수 없습니다. 기관관리자에게 문의하세요.";await db.auth.signOut({scope:"local"});form.hidden=true;return;}
        verified=true;
      }
      const result=await db.auth.updateUser({password:value});
      if(result.error){status.textContent="비밀번호 설정에 실패했습니다. 화면을 닫지 말고 다시 시도하세요.";return;}
      complete=true;password.value=confirm.value="";form.hidden=true;
      await db.auth.signOut({scope:"local"});
      status.textContent="가입과 비밀번호 설정이 완료되었습니다. 기관관리자 승인 후 직원 로그인에서 이용하세요.";
    }catch{status.textContent=complete?"비밀번호 설정 완료. 직원 로그인으로 이동하세요.":"처리 결과를 확인하지 못했습니다. 화면을 닫지 말고 다시 시도하세요.";}
    finally{save.disabled=false;}
  });
})();

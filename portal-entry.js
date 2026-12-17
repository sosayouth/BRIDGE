(() => {
  "use strict";

  const entrance = document.getElementById("entrance");
  const status = document.createElement("p");
  status.className = "hint";
  status.hidden = true;
  status.setAttribute("role", "status");
  entrance.append(status);
  const scripts = new Map();
  let loading = false;
  let guideLoaded = false;
  let client = null;
  let accessCheck = false;
  const staffRoles = new Set(["super_admin","foundation_admin","institution_admin","instructor","viewer"]);
  const inGuide = () => !!location.hash && location.hash !== "#entrance";

  function loadScript(url) {
    if (scripts.has(url)) return scripts.get(url);
    const pending = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.onload = resolve;
      script.onerror = () => {
        script.remove();
        scripts.delete(url);
        reject(new Error("안내 자료를 열지 못했습니다."));
      };
      document.head.append(script);
    });
    scripts.set(url, pending);
    return pending;
  }

  window.EORAPSHOW_LOAD_MANUAL_TOOLS = async () => {
    await Promise.all([
      loadScript("./supabase-config.js"),
      loadScript("./dompurify.min.js?v=1.4"),
      loadScript("./manual-layout.js?v=1.5")
    ]);
    await loadScript("./manual-online.js?v=1.6");
  };

  function loginRequired() {
    status.hidden = false;
    const login = document.createElement("a");
    login.className = "btn";
    login.href = "./admin.html";
    login.textContent = "직원 계정 로그인";
    const retry = document.createElement("button");
    retry.className = "btn";
    retry.type = "button";
    retry.textContent = "직원 권한 다시 확인";
    retry.addEventListener("click", openGuide, { once:true });
    status.replaceChildren("직원·기관 공간은 승인된 직원만 접속할 수 있습니다. 실습생은 실습생 공간을 이용해 주세요. 직원은 로그인 후 상단의 안내서 보기를 선택하세요. ",login," ",retry);
  }

  async function verifiedStaff() {
    if (!client) {
      await loadScript("./supabase-config.js");
      if (!window.supabase) await loadScript("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2");
      const cfg = window.EORAPSHOW_CONFIG || {};
      if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(cfg.url || "") || !/^(sb_publishable_|eyJ)/.test(cfg.publishableKey || "") || !window.supabase) return false;
      // The employee login uses the default key. Never reuse the separate trainee session.
      client = window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{detectSessionInUrl:false}});
      client.auth.onAuthStateChange(event=>{
        if (event==="SIGNED_OUT" && guideLoaded) lockGuide();
      });
    }
    const result = await client.auth.getUser();
    if (result.error || !result.data?.user?.id) return false;
    const profile = await client.from("staff_profiles").select("user_id,role,status,institution_id").eq("user_id",result.data.user.id).maybeSingle();
    return !profile.error && profile.data?.user_id===result.data.user.id && profile.data.status==="active" &&
      staffRoles.has(profile.data.role) && (["super_admin","foundation_admin"].includes(profile.data.role) || !!profile.data.institution_id);
  }

  function lockGuide() {
    // Discard the already mounted guide, including currently displayed local data.
    document.getElementById("staff-guide").hidden = true;
    location.replace("./?staff=locked");
  }

  async function recheck() {
    if (!guideLoaded || accessCheck || document.hidden) return;
    accessCheck = true;
    try { if (!await verifiedStaff()) lockGuide(); }
    catch { lockGuide(); }
    finally { accessCheck = false; }
  }

  async function openGuide() {
    if (!inGuide()) {
      status.hidden = true;
      return;
    }
    if (guideLoaded) { await recheck(); return; }
    if (loading) return;
    loading = true;
    status.hidden = false;
    status.textContent = "직원 계정 권한을 확인하고 있습니다.";
    try {
      if (!await verifiedStaff()) {
        if (inGuide()) loginRequired();
        return;
      }
      if (!inGuide()) return;
      status.textContent = "직원·기관 안내서를 불러오고 있습니다.";
      await loadScript("./staff-guide-data.js?v=1");
      await loadScript("./staff-guide.js?v=4");
      guideLoaded = true;
      status.hidden = true;
      window.addEventListener("focus",recheck);
      window.addEventListener("pageshow",recheck);
      document.addEventListener("visibilitychange",recheck);
      window.setInterval(recheck,30000);
    } catch {
      if (inGuide()) loginRequired();
    } finally {
      loading = false;
    }
  }

  window.addEventListener("hashchange", openGuide);
  if (new URLSearchParams(location.search).get("staff")==="locked") loginRequired();
  else openGuide();
})();

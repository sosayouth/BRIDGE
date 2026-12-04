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

  async function openGuide() {
    if (!location.hash || location.hash === "#entrance") {
      status.hidden = true;
      return;
    }
    if (loading) return;
    loading = true;
    status.hidden = false;
    status.textContent = "직원·기관 안내서를 불러오고 있습니다.";
    try {
      await loadScript("./staff-guide-data.js?v=1");
      await loadScript("./staff-guide.js?v=1");
      window.removeEventListener("hashchange", openGuide);
      status.remove();
    } catch (error) {
      if (location.hash && location.hash !== "#entrance") {
        const retry = document.createElement("button");
        retry.className = "btn";
        retry.type = "button";
        retry.textContent = "다시 열기";
        retry.addEventListener("click", openGuide, { once: true });
        status.replaceChildren(error.message + " ", retry);
      }
    } finally {
      loading = false;
    }
  }

  window.addEventListener("hashchange", openGuide);
  openGuide();
})();

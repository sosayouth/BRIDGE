import { createMfaPilot } from "./admin-mfa.mjs";

// Standalone pilot view. Must never mount automatically in production.
// The host is responsible for passing a properly authenticated client.
export function mountMfaPilot(root, db) {
  const api = createMfaPilot(db);
  let closed = false;
  let pending = false;
  let busy = false;
  let secretText = null;

  const node = (tag, value, className) => {
    const item = document.createElement(tag);
    if (value != null) item.textContent = value;
    if (className) item.className = className;
    return item;
  };
  const title = node("h1", "최고관리자 추가 인증 시범운영");
  const introduction = node("p", "추가 인증은 중요 관리 기능 보호를 위한 준비 단계입니다. 현재 화면만으로 서버 측 MFA가 강제되는 것은 아닙니다.");
  const status = node("p", "", "pilot-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const devices = node("section");
  devices.setAttribute("aria-label", "인증 기기");
  const action = node("section");
  action.setAttribute("aria-label", "인증 작업");
  const body = node("div", null, "pilot-layout");
  body.append(title, introduction, status, devices, action);
  root.replaceChildren(body);

  function notify(message, error = false) {
    status.textContent = message;
    status.setAttribute("role", error ? "alert" : "status");
  }
  function cleanSecret() {
    if (secretText) secretText.textContent = "";
    secretText = null;
  }
  async function work(fn) {
    if (closed || busy) return;
    busy = true;
    for (const button of body.querySelectorAll("button")) button.disabled = true;
    try { await fn(); } catch (error) {
      if (!closed) notify(error?.message && /^[가-힣]/.test(error.message) ? error.message : "인증을 확인하지 못했습니다.", true);
    } finally {
      busy = false;
      if (!closed) for (const button of body.querySelectorAll("button")) button.disabled = false;
    }
  }
  function button(value, callback) {
    const b = node("button", value);
    b.type = "button";
    b.addEventListener("click", () => work(callback));
    return b;
  }
  function codeInput() {
    const label = node("label", "인증 앱의 6자리 코드");
    const input = node("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "one-time-code";
    input.pattern = "[0-9]{6}";
    input.maxLength = 6;
    input.required = true;
    label.append(input);
    return { label, input };
  }
  async function refresh() {
    cleanSecret();
    const info = await api.inspect();
    if (closed) return null;
    devices.replaceChildren(node("h2", "인증 기기"));
    const message = info.level === "aal2"
      ? "이 세션은 추가 인증(AAL2)이 완료되었습니다."
      : "추가 인증(AAL1)이 필요합니다.";
    devices.append(node("p", message));
    if (!info.devices.length) devices.append(node("p", "등록된 인증 앱이 없습니다."));
    for (const factor of info.devices) {
      const item = node("div", null, "pilot-device");
      item.append(node("span", factor.name), button("인증하기", async () => {
        action.replaceChildren(node("h2", "인증 앱 확인"));
        const { label, input } = codeInput();
        action.append(label, button("추가 인증 확인", async () => {
          const code = input.value;
          input.value = "";
          await api.authenticate(factor.id, code);
          await refresh();
          notify("추가 인증이 완료되었습니다.");
        }));
      }));
      if (info.devices.length > 1 && info.level === "aal2") {
        item.append(button("인증 앱 해제", async () => {
          cleanSecret();
          action.replaceChildren(
            node("h2", "인증 앱 해제 확인"),
            node("p", factor.name + " 인증 앱의 등록을 해제하시겠습니까? 이 작업은 인증된 기기가 2개 이상일 때만 가능합니다."),
            button("해제 확정", async () => {
              await api.removeVerified(factor.id);
              await refresh();
              notify("인증 앱 등록을 해제했습니다.");
            }),
            button("해제 취소", refresh)
          );
        }));
      }
      devices.append(item);
    }
    if (info.devices.length === 1) {
      devices.append(node("p", "마지막 인증 앱은 직접 해제할 수 없습니다. 인증 앱을 분실했다면 관리자 복구 절차를 이용해 주세요."));
    }
    if (info.pending.length) {
      devices.append(node("h2", "미완료 등록"));
      devices.append(node("p", "중단되거나 완료되지 않은 인증 앱 등록이 있습니다. 확인 후 정리할 수 있습니다."));
      for (const factor of info.pending) {
        const item = node("div", null, "pilot-device");
        item.append(node("span", factor.name), button("미완료 등록 정리", async () => {
          await api.discardUnverified(factor.id);
          await refresh();
          notify("미완료 인증 앱 등록을 정리했습니다.");
        }));
        devices.append(item);
      }
    }
    action.replaceChildren(node("h2", "새 기기 등록"));
    const nameLabel = node("label", "인증 앱 이름");
    const nameInput = node("input");
    nameInput.type = "text";
    nameInput.maxLength = 40;
    const usedNames = new Set([...info.devices, ...info.pending].map(factor => factor.name));
    const baseName = "BRIDGE 추가 인증";
    let suggestedName = baseName;
    for (let suffix = 2; usedNames.has(suggestedName); suffix++) {
      suggestedName = baseName + " " + suffix;
    }
    nameInput.value = suggestedName;
    nameLabel.append(nameInput);
    const begin = button("인증 앱 등록 시작", async () => {
      const result = await api.beginEnrollment(nameInput.value);
      if (closed) return; // Do not render a secret after sign-out.
      pending = true;
      action.replaceChildren(node("h2", "새 기기 인증"));
      action.append(node("p", "인증 앱에 다음 일회성 설정키를 입력한 후 6자리 코드를 확인해 주세요. 설정키를 화면 밖에 기록하거나 공유하지 마세요."));
      secretText = node("code", result.secret);
      action.append(secretText);
      const { label, input } = codeInput();
      action.append(label, button("등록 확인", async () => {
        const code = input.value;
        input.value = "";
        await api.finishEnrollment(code);
        pending = false;
        cleanSecret();
        await refresh();
        notify("인증 앱 등록을 완료했습니다.");
      }), button("미완료 등록 취소", async () => {
        await api.cancelEnrollment();
        pending = false;
        cleanSecret();
        await refresh();
        notify("미완료 등록을 취소했습니다.");
      }));
    });
    action.append(nameLabel, begin);
    return info;
  }
  async function destroy() {
    if (closed) return;
    closed = true;
    cleanSecret();
    if (pending) {
      // UI cleanup never forcibly changes a user's verification status.
      // The enrollment is unverified; user/admin must reconcile it later.
      pending = false;
    }
    api.dispose();
    root.replaceChildren();
  }
  const subscription = db.auth.onAuthStateChange?.(event => {
    if (event === "SIGNED_OUT") void destroy();
  });
  const ready = work(refresh);
  return { ready, destroy: async () => {
    subscription?.data?.subscription?.unsubscribe?.();
    await destroy();
  } };
}

// Isolated MFA pilot. NOT imported by the production admin page.
// Client-side eligibility checks are UX only; server-side AAL enforcement is required.
const fail = message => { throw new Error(message); };
const generic = "추가 인증을 완료하지 못했습니다. 연결 또는 인증 코드를 확인해 주세요.";
const activeAdmin = "최고관리자 활성 계정만 시범 기능을 사용할 수 있습니다.";

export function createMfaPilot(db) {
  let pendingFactor = null;
  let busy = false;
  let disposed = false;
  let owner = null;
  async function eligible() {
    if (disposed) fail("인증 화면을 다시 열어 주세요.");
    const u = await db.auth.getUser();
    if (u.error || !u.data?.user?.id) fail(activeAdmin);
    const id = u.data.user.id;
    const p = await db.from("staff_profiles").select("user_id,role,status").eq("user_id", id).maybeSingle();
    if (disposed || p.error || p.data?.user_id !== id || p.data?.role !== "super_admin" || p.data?.status !== "active") fail(activeAdmin);
    if (owner && owner !== id) fail("계정이 변경되었습니다. 인증 화면을 다시 열어 주세요.");
    owner = id;
    return id;
  }
  async function invoke(task) {
    if (busy) fail("추가 인증 요청을 처리 중입니다.");
    busy = true;
    try {
      await eligible();
      return await task();
    } finally { busy = false; }
  }
  async function factors() {
    const r = await db.auth.mfa.listFactors();
    if (r.error || !Array.isArray(r.data?.all)) fail(generic);
    return r.data.all;
  }
  async function level() {
    const r = await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if (r.error || !["aal1","aal2"].includes(r.data?.currentLevel)) fail(generic);
    return r.data.currentLevel;
  }
  async function summary() {
    const rows = await factors();
    const totp = rows.filter(f => f.factor_type === "totp")
      .map(f => ({ id: f.id, name: f.friendly_name || "인증 앱", status: f.status }));
    return {
      level: await level(),
      devices: totp.filter(f => f.status === "verified"),
      pending: totp.filter(f => f.status === "unverified")
    };
  }
  function checkCode(code) {
    if (typeof code !== "string" || !/^\d{6}$/.test(code)) fail("인증 앱의 6자리 숫자를 입력해 주세요.");
  }
  async function verify(id, code) {
    checkCode(code);
    const challenge = await db.auth.mfa.challenge({ factorId: id });
    if (challenge.error || !challenge.data?.id) fail(generic);
    await eligible();
    const r = await db.auth.mfa.verify({ factorId: id, challengeId: challenge.data.id, code });
    if (r.error) fail(generic);
    await eligible();
    if (await level() !== "aal2") fail("추가 인증 수준을 확인하지 못했습니다. 다시 로그인해 주세요.");
    return { level: "aal2" };
  }
  return Object.freeze({
    inspect: () => invoke(summary),
    beginEnrollment: (name = "BRIDGE 인증 앱") => invoke(async () => {
      if (pendingFactor) fail("진행 중인 등록을 먼저 완료하거나 취소해 주세요.");
      const rows = await factors();
      if (rows.some(f => f.factor_type === "totp" && f.status === "verified") && await level() !== "aal2")
        fail("기존 인증 앱으로 추가 인증을 완료한 뒤 기기를 등록해 주세요.");
      if (typeof name !== "string" || !name.trim() || name.trim().length > 40) fail("기기 이름을 1~40자로 입력해 주세요.");
      const r = await db.auth.mfa.enroll({ factorType: "totp", friendlyName: name.trim() });
      if (r.error || !r.data?.id || !r.data?.totp?.secret) fail(generic);
      pendingFactor = r.data.id;
      await eligible();
      // Return once for in-memory display only. Never log, persist or embed as HTML.
      return { secret: r.data.totp.secret };
    }),
    finishEnrollment: code => invoke(async () => {
      if (!pendingFactor) fail("등록할 인증 앱이 없습니다.");
      const result = await verify(pendingFactor, code);
      pendingFactor = null;
      return result;
    }),
    authenticate: (id, code) => invoke(async () => {
      const rows = await factors();
      if (!rows.some(f => f.id === id && f.factor_type === "totp" && f.status === "verified")) fail("등록된 인증 앱을 선택해 주세요.");
      return verify(id, code);
    }),
    discardUnverified: id => invoke(async () => {
      if (typeof id !== "string" || !id) fail("정리할 미완료 등록을 선택해 주세요.");
      const rows = await factors();
      const factor = rows.find(f => f.id === id);
      if (!factor || factor.factor_type !== "totp" || factor.status !== "unverified")
        fail("미완료 등록만 정리할 수 있습니다.");
      const r = await db.auth.mfa.unenroll({ factorId: id });
      if (r.error) fail(generic);
      if (pendingFactor === id) pendingFactor = null;
      await eligible();
      return true;
    }),
    removeVerified: id => invoke(async () => {
      if (typeof id !== "string" || !id) fail("해제할 인증 앱을 선택해 주세요.");
      const rows = await factors();
      const verified = rows.filter(f => f.factor_type === "totp" && f.status === "verified");
      if (!verified.some(f => f.id === id)) fail("등록된 인증 앱을 확인해 주세요.");
      if (verified.length < 2)
        fail("마지막 인증 앱은 이 화면에서 해제할 수 없습니다. 복구 절차를 확인해 주세요.");
      if (await level() !== "aal2")
        fail("인증 앱을 해제하려면 먼저 추가 인증(AAL2)을 완료해 주세요.");
      await eligible();
      const r = await db.auth.mfa.unenroll({ factorId: id });
      if (r.error) fail(generic);
      const refreshed = await db.auth.refreshSession();
      if (refreshed.error) fail("인증 앱 해제 후 세션을 새로고침하지 못했습니다. 다시 로그인해 주세요.");
      await eligible();
      return true;
    }),
    cancelEnrollment: () => invoke(async () => {
      if (!pendingFactor) return false;
      const rows = await factors();
      const row = rows.find(f => f.id === pendingFactor);
      if (row?.status !== "unverified" || row.factor_type !== "totp")
        fail("미완료 등록만 취소할 수 있습니다.");
      const r = await db.auth.mfa.unenroll({ factorId: pendingFactor });
      if (r.error) fail(generic);
      pendingFactor = null;
      await eligible();
      return true;
    }),
    dispose() { disposed = true; pendingFactor = null; owner = null; }
  });
}

const test = require("node:test");
const assert = require("node:assert/strict");

async function fixture(options = {}) {
  const { createMfaPilot } = await import("../pilot/admin-mfa.mjs");
  const state = { user: "mock-admin", role: "super_admin", status: "active", level: "aal1", rows: [], calls: [], ...options };
  const db = {
    auth: {
      getUser: async () => ({ data: { user: { id: state.user } } }),
      mfa: {
        listFactors: async () => ({ data: { all: state.rows } }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: state.level } }),
        enroll: async (params) => {
          state.calls.push(["enroll", params.factorType]);
          state.rows.push({ id: "new-device", factor_type: "totp", status: "unverified" });
          return { data: { id: "new-device", totp: { secret: "SYNTHETIC-SECRET-NOT-A-REAL-FACTOR" } } };
        },
        challenge: async ({ factorId }) => {
          state.calls.push(["challenge", factorId]);
          return state.challengeError ? { error: { message: "private upstream failure" } } : { data: { id: "mock-challenge" } };
        },
        verify: async ({ factorId, code }) => {
          state.calls.push(["verify", factorId]);
          if (code !== "123456") return { error: { message: "private upstream failure" } };
          const row = state.rows.find(f => f.id === factorId);
          if (row) row.status = "verified";
          if (!state.stayAal1) state.level = "aal2";
          return { data: { access_token: "mock-token-not-for-display" } };
        },
        unenroll: async ({ factorId }) => {
          state.calls.push(["unenroll", factorId]);
          state.rows = state.rows.filter(f => f.id !== factorId);
          return { data: {} };
        }
      }
    },
    from(table) {
      assert.equal(table, "staff_profiles");
      return { select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{user_id:state.user,role:state.role,status:state.status}}) };
    }
  };
  return { state, pilot: createMfaPilot(db), db };
}
const verified = () => ({id:"verified-device",factor_type:"totp",status:"verified",friendly_name:"가상 인증 앱"});

test("MFA pilot denies inactive and non-super-admin accounts", async () => {
  for (const options of [{role:"viewer"},{status:"rejected"},{role:"institution_admin"}]) {
    const {pilot,state}=await fixture(options);
    await assert.rejects(pilot.beginEnrollment(), /최고관리자/);
    assert.equal(state.calls.length,0);
  }
});
test("MFA pilot enrolls and verifies a synthetic TOTP factor", async () => {
  const {pilot,state}=await fixture();
  const enrollment=await pilot.beginEnrollment("검증용 앱");
  assert.deepEqual(Object.keys(enrollment),["secret"]);
  assert.deepEqual(await pilot.finishEnrollment("123456"),{level:"aal2"});
  const summary=await pilot.inspect();
  assert.equal(summary.level,"aal2");
  assert.equal(summary.devices.length,1);
  assert.equal(JSON.stringify(summary).includes(enrollment.secret),false);
  assert.equal(state.calls.length,3);
});
test("MFA pilot rejects malformed codes before making a challenge", async () => {
  const {pilot,state}=await fixture({rows:[verified()]});
  await assert.rejects(pilot.authenticate("verified-device","abc123"),/6자리/);
  assert.equal(state.calls.length,0);
});
test("MFA pilot rejects unverified and unknown factors", async () => {
  const {pilot,state}=await fixture({rows:[{id:"unknown",factor_type:"totp",status:"unverified"}]});
  await assert.rejects(pilot.authenticate("unknown","123456"),/등록된/);
  await assert.rejects(pilot.authenticate("other","123456"),/등록된/);
  assert.equal(state.calls.length,0);
});
test("MFA pilot normalizes failed authentication without exposing tokens or upstream messages", async () => {
  const {pilot,state}=await fixture({rows:[verified()]});
  await assert.rejects(pilot.authenticate("verified-device","000000"),e=>!e.message.includes("private upstream")&&/추가 인증/.test(e.message));
  assert.equal(state.level,"aal1");
});
test("MFA pilot requires server-reported aal2 after verification", async () => {
  const {pilot}=await fixture({rows:[verified()],stayAal1:true});
  await assert.rejects(pilot.authenticate("verified-device","123456"),/인증 수준/);
});
test("MFA pilot requires existing MFA before adding a backup factor", async () => {
  const {pilot,state}=await fixture({rows:[verified()]});
  await assert.rejects(pilot.beginEnrollment(),/기존 인증 앱/);
  assert.equal(state.calls.length,0);
  await pilot.authenticate("verified-device","123456");
  await pilot.beginEnrollment("예비 인증 앱");
  assert.equal(state.rows.length,2);
});
test("MFA pilot cancellation removes only the pending unverified factor", async () => {
  const {pilot,state}=await fixture({rows:[verified()],level:"aal2"});
  await pilot.beginEnrollment();
  assert.equal(await pilot.cancelEnrollment(),true);
  assert.deepEqual(state.rows,[verified()]);
  assert.deepEqual(state.calls.at(-1),["unenroll","new-device"]);
});
test("MFA pilot rejects repeated enrollment and account switches", async () => {
  const {pilot,state}=await fixture();
  await pilot.beginEnrollment();
  await assert.rejects(pilot.beginEnrollment(),/진행 중/);
  state.user="different-admin";
  await assert.rejects(pilot.finishEnrollment("123456"),/계정이 변경/);
  assert.equal(state.calls.length,1);
});
test("MFA pilot disposal prevents further requests", async () => {
  const {pilot,state}=await fixture();
  pilot.dispose();
  await assert.rejects(pilot.beginEnrollment(),/다시 열어/);
  assert.equal(state.calls.length,0);
});

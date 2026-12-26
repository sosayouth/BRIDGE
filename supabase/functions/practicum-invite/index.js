const defaultPublicSite = "https://sosayouth.github.io/BRIDGE/";

function resolveTraineePage() {
  try {
    const base = new URL(Deno.env.get("PUBLIC_SITE_URL") || defaultPublicSite);
    if (base.protocol !== "https:") throw new Error("PUBLIC_SITE_URL must use HTTPS");
    base.search = "";
    base.hash = "";
    if (!base.pathname.endsWith("/")) base.pathname += "/";
    return new URL("trainee.html", base).href;
  } catch {
    return new URL("trainee.html", defaultPublicSite).href;
  }
}

const traineePage = resolveTraineePage();
const origin = new URL(traineePage).origin;
const cors = {
  "access-control-allow-origin": origin,
  "access-control-allow-headers": "authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "access-control-allow-methods": "POST, OPTIONS",
  "cache-control": "no-store",
  "vary": "Origin"
};
function reply(status, value) {
  return new Response(JSON.stringify(value), {
    status, headers: { ...cors, "content-type": "application/json; charset=utf-8" }
  });
}

const throttled = { error: "인증 요청이 많습니다. 잠시 후 다시 시도해 주세요." };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

async function activate(api, anon, body) {
  const { tokenHash, type, password } = body;
  const linkLabel = type === "recovery" ? "재설정 링크" : "가입 링크";
  if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512 || !["invite", "magiclink", "recovery"].includes(type))
    return reply(400, { error: "개별 " + linkLabel + "를 확인해 주세요." });
  // The signed one-time link and cohort check are the only activation gates.
  // Legacy clients may still send temporaryPassword, but it grants no access.
  if (typeof password !== "string" || password.length < 10 || password.length > 1024 || !password.trim())
    return reply(400, { error: "10자 이상의 새 비밀번호를 입력해 주세요." });

  const publicHeaders = { apikey: anon, authorization: "Bearer " + anon, "content-type": "application/json" };
  let verified;
  try {
    verified = await fetch(api + "/auth/v1/verify", {
      method: "POST",
      headers: publicHeaders,
      body: JSON.stringify({ token_hash: tokenHash, type })
    });
  } catch {
    return reply(503, { error: "인증 서버에 연결하지 못했습니다. 기존 " + linkLabel + "를 다시 열어 주세요." });
  }
  const session = await verified.json().catch(() => ({}));
  if (verified.status === 429) return reply(429, throttled);
  if (!verified.ok || typeof session?.access_token !== "string" || typeof session?.refresh_token !== "string")
    return reply(400, { error: "사용했거나 만료된 " + linkLabel + "입니다. 이미 설정했다면 새 비밀번호로 로그인하세요. 필요한 경우 담당자에게 재발급받으세요." });

  // The one-time token authenticates the trainee. Only a linked enrollee can complete this setup.
  const userHeaders = { ...publicHeaders, authorization: "Bearer " + session.access_token };
  try {
    const permitted = await fetch(api + "/rest/v1/rpc/practicum_home", {
      method: "POST", headers: userHeaders, body: "{}"
    });
    if (permitted.status === 429) return reply(429, throttled);
    const memberships = permitted.ok ? await permitted.json() : null;
    if (!Array.isArray(memberships) || memberships.length === 0)
      return reply(403, { error: "이 링크에 연결된 실습 차수가 없습니다. 담당자에게 확인해 주세요." });
    const updated = await fetch(api + "/auth/v1/user", {
      method: "PUT", headers: userHeaders, body: JSON.stringify({ password })
    });
    if (updated.status === 429) return reply(429, throttled);
    if (!updated.ok)
      return reply(409, { error: "비밀번호를 저장하지 못했습니다. 다른 비밀번호를 준비하고 담당자에게 " + linkLabel + "를 재발급받아 주세요." });

    return reply(200, { access_token: session.access_token, refresh_token: session.refresh_token });
  } catch {
    return reply(503, { error: "설정 결과를 확인하지 못했습니다. 새 비밀번호로 로그인해 보고, 접속이 되지 않으면 담당자에게 링크를 재발급받으세요." });
  }
}

async function issue(api, anon, authorization, body) {
  const { personId, email, reviewerId } = body || {};
  if (body?.action === "send_invite" && (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || /@[^@]*\.invalid$/i.test(email.trim())))
    return reply(400, { error: "실습생이 실제로 수신할 수 있는 이메일을 입력해 주세요." });
  if (typeof personId !== "string" || !uuid.test(personId) ||
    (reviewerId != null && (typeof reviewerId !== "string" || !uuid.test(reviewerId))) ||
    typeof email !== "string" || email.length > 254)
    return reply(400, { error: "실습생의 연락처와 지도자를 확인해 주세요." });

  // PostgREST authenticates the caller and the RPC checks their active role and cohort.
  const permission = await fetch(api + "/rest/v1/rpc/practicum_issue_invite", {
    method: "POST",
    headers: { apikey: anon, authorization, "content-type": "application/json" },
    body: JSON.stringify({ p_person: personId, p_email: email, p_reviewer: reviewerId ?? null })
  });
  if (permission.status === 429) return reply(429, throttled);
  if (!permission.ok) {
    const error = await permission.json().catch(() => ({}));
    return reply(permission.status === 401 || permission.status === 403 ? 403 : 400, {
      error: typeof error.message === "string" && /^[가-힣]/.test(error.message)
        ? error.message : "해당 실습생의 초대 링크를 발급할 권한 또는 입력값을 확인해 주세요."
    });
  }
  const invite = await permission.json();
  if (!invite.email || (!invite.existing && !invite.ticket)) return reply(409, { error: "초대 상태를 다시 확인해 주세요." });
  const send = body.action === "send_invite";
  if (send && /@[^@]*\.invalid$/i.test(invite.email)) return reply(400, { error: "실습생이 실제로 수신할 수 있는 이메일을 등록해 주세요." });
  if (invite.existing) return await issueExistingAccount(api, anon, authorization, personId, null, !invite.setup, send);
  if (send) return await sendAuthMail(api, anon, "invite", invite.email, invite.ticket);
  return await generateLink(api, "invite", invite.email, invite.ticket);
}

async function issueExistingAccount(api, anon, authorization, personId, cohortId, recovery, send = false) {
  const permission = await fetch(api + "/rest/v1/rpc/practicum_account_link_target", {
    method: "POST",
    headers: { apikey: anon, authorization, "content-type": "application/json" },
    body: JSON.stringify({ p_person: personId, p_cohort: cohortId, p_recovery: recovery })
  });
  const target = await permission.json().catch(() => null);
  if (permission.status === 429) return reply(429, throttled);
  if (!permission.ok) {
    return reply(permission.status === 401 || permission.status === 403 ? 403 : 400, {
      error: typeof target?.message === "string" && /^[가-힣]/.test(target.message)
        ? target.message : "해당 실습생의 계정 링크를 발급할 권한을 확인해 주세요."
    });
  }
  if (typeof target !== "string" || !target) return reply(409, { error: "실습생 계정 상태를 확인해 주세요." });
  if (send) return await sendAuthMail(api, anon, "recovery", target);
  return await generateLink(api, recovery ? "recovery" : "magiclink", target);
}

// Auth sends through the project's configured SMTP provider. Never return the one-time link.
async function sendAuthMail(api, anon, type, email, ticket = null) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (type === "invite" && !key) return reply(503, { error: "인증 서버 설정을 확인해 주세요." });
  const endpoint = new URL(api + "/auth/v1/" + (type === "invite" ? "invite" : "recover"));
  endpoint.searchParams.set("redirect_to", new URL("trainee.html", defaultPublicSite).href);
  const credential = type === "invite" ? key : anon;
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { apikey: credential, authorization: "Bearer " + credential, "content-type": "application/json" },
      body: JSON.stringify({ email, ...(ticket ? { data: { eorapshow_invitation: ticket } } : {}) })
    });
  } catch { return reply(503, { error: "메일 발송 서버에 연결하지 못했습니다. 발송 상태를 확인한 뒤 다시 시도해 주세요." }); }
  if (response.status === 429) return reply(429, throttled);
  if (!response.ok) return reply(502, { error: "가입 안내메일 발송 요청에 실패했습니다. SMTP 설정과 계정 상태를 확인해 주세요." });
  return reply(200, { sent: true });
}

async function generateLink(api, type, email, ticket = null) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) return reply(503, { error: "인증 서버 설정을 확인해 주세요." });
  const auth = await fetch(api + "/auth/v1/admin/generate_link", {
    method: "POST",
    headers: { apikey: key, authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify({ type, email, ...(ticket ? { data: { eorapshow_invitation: ticket } } : {}) })
  });
  const result = await auth.json().catch(() => ({}));
  if (auth.status === 429) return reply(429, throttled);
  if (!auth.ok || typeof result.hashed_token !== "string" || !result.hashed_token) {
    return reply(502, { error: "인증 서버에서 링크를 만들지 못했습니다. 잠시 후 다시 발급해 주세요." });
  }
  const page = new URL(traineePage);
  const reset = type === "recovery";
  page.hash = new URLSearchParams({ [reset ? "reset_token" : "setup_token"]: result.hashed_token, type }).toString();
  return reply(200, { url: page.href, setup: !reset, reset });
}

Deno.serve(async request => {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin) return reply(403, { error: "지원되지 않는 사이트입니다." });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply(405, { error: "요청 방식을 확인해 주세요." });

  const api = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!api || !anon) return reply(503, { error: "인증 서버 설정을 확인해 주세요." });
  try {
    const body = await request.json();
    if (body?.action === "activate") return await activate(api, anon, body);
    const authorization = request.headers.get("authorization");
    if (!authorization?.startsWith("Bearer ")) return reply(401, { error: "직원 로그인이 필요합니다." });
    if (body?.action === "reset") {
      if (typeof body.personId !== "string" || !uuid.test(body.personId) ||
          typeof body.cohortId !== "string" || !uuid.test(body.cohortId))
        return reply(400, { error: "초기화할 실습생과 차수를 선택해 주세요." });
      return await issueExistingAccount(api, anon, authorization, body.personId, body.cohortId, true);
    }
    return await issue(api, anon, authorization, body);
  } catch {
    return reply(400, { error: "계정 링크를 처리하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요." });
  }
});

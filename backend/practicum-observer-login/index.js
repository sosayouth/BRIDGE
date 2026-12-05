const origin = "https://sosayouth.github.io";
const cors = {
  "access-control-allow-origin": origin,
  "access-control-allow-headers": "authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "access-control-allow-methods": "POST, OPTIONS",
  "cache-control": "no-store",
  "vary": "Origin"
};
const invalid = { error: "옵저버 ID 또는 비밀번호를 확인해 주세요." };
const unavailable = { error: "로그인 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요." };

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors,
    "content-type": "application/json; charset=utf-8" } });
}

const throttled = { error: "로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요." };

Deno.serve(async request => {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin) return reply(403, invalid);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply(405, invalid);

  let body;
  try { body = await request.json(); }
  catch { return reply(400, invalid); }
  const login = typeof body?.login === "string" ? body.login.trim().toLowerCase() : "";
  const password = body?.password;
  if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(login) ||
    typeof password !== "string" || !password || password.length > 72) return reply(400, invalid);
  const bytes = new TextEncoder().encode(password);
  if (bytes.length > 72) return reply(400, invalid);
  const api = Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!api || !anon || !service) return reply(503, unavailable);

  const headers = credential => ({
    apikey: credential, authorization: "Bearer " + credential, "content-type": "application/json"
  });
  const post = (path, credential, payload) => fetch(api + path, {
    method: "POST", headers: headers(credential), body: JSON.stringify(payload)
  });
  try {
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const resolve = async () => {
      const result = await post("/rest/v1/rpc/practicum_observer_login_target", service,
        { p_login: login, p_digest: digest });
      if (result.status === 429) {
        const error = new Error("Observer lookup rate limited");
        error.status = 429;
        throw error;
      }
      if (!result.ok) throw new Error("Observer lookup unavailable");
      return result.json();
    };
    let target = await resolve();
    if (target?.activate === true) {
      const created = await post("/auth/v1/admin/users", service, {
        email: target.email, password, email_confirm: true,
        app_metadata: { eorapshow_observer_registration: target.registration_id }
      });
      // Read the bound user again so a simultaneous first login can finish after the first request succeeds.
      target = await resolve();
      if (!target?.user_id) return created.status === 429 ? reply(429, throttled) : reply(503, unavailable);
    }
    const result = await post("/auth/v1/token?grant_type=password", anon, {
      email: target?.user_id ? target.email : "practicum-observer-no-account@invalid.example",
      password: target?.user_id ? password : "no-matching-account"
    });
    if (result.status === 429) return reply(429, throttled);
    if (result.status >= 500) return reply(503, unavailable);
    if (!result.ok || !target?.user_id) return reply(401, invalid);
    const session = await result.json();
    if (session.user?.id !== target.user_id || typeof session.access_token !== "string" || !session.access_token ||
      typeof session.refresh_token !== "string" || !session.refresh_token) return reply(401, invalid);
    return reply(200, { access_token: session.access_token, refresh_token: session.refresh_token });
  } catch (error) {
    return error?.status === 429 ? reply(429, throttled) : reply(503, unavailable);
  }
});

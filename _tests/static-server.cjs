const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { extname, resolve, sep } = require("node:path");

const root = resolve(__dirname, "..");
const port = Number(process.argv[2] || process.env.PORT || 4173);
const config = "window.EORAPSHOW_CONFIG={url:'https://bridge-fixture.supabase.co',publishableKey:'sb_publishable_fixture'};";
const sdk = `
window.supabase={createClient(){
  const observer=new URLSearchParams(location.search).get('mode')==='observer';
  return {
    auth:{
      getSession:async()=>({data:{session:observer?{}:null}}),
      getUser:async()=>({data:{user:observer?{id:'fixture-observer-user'}:null},error:null}),
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}}}
    },
    async rpc(name,args){
      if(name==='practicum_observer_access') return {data:{login_id:'fixture',scope_name:'재단 전체'}};
      if(name==='practicum_observer_overview'){
        const institutions=[{id:'one',name:'검증 기관 하나'},{id:'two',name:'검증 기관 둘'}];
        const rows=institutions.filter(row=>!args?.p_institution||row.id===args.p_institution);
        const zero={arrivals:0,departures:0,corrections_pending:0,diaries_submitted:0,diaries_pending:0,diaries_changes:0,diaries_reviewed:0,reports_submitted:0,reports_pending:0,reports_changes:0,reports_reviewed:0};
        return {data:{today:'2026-12-05',as_of:'2026-12-05T01:00:00Z',institution_options:institutions,cohort_options:[],institutions:rows.map(row=>({...zero,name:row.name}))}};
      }
      return {data:null,error:{message:'fixture only'}};
    }
  };
}};`;

const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".hwpx": "application/octet-stream"
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const pathname = decodeURIComponent(url.pathname);
  if (pathname === "/healthz") return response.end("ok");
  response.setHeader("Cache-Control", "no-store");
  if (pathname === "/supabase-config.js") {
    response.setHeader("Content-Type", types[".js"]);
    return response.end(config);
  }
  if (pathname === "/fixture-sdk.js") {
    response.setHeader("Content-Type", types[".js"]);
    return response.end(sdk);
  }

  const file = resolve(root, pathname === "/" ? "index.html" : "." + pathname);
  if (file !== root && !file.startsWith(root + sep)) {
    response.writeHead(404);
    return response.end("not found");
  }
  try {
    let content = await readFile(file);
    const extension = extname(file).toLowerCase();
    response.setHeader("Content-Type", types[extension] || "application/octet-stream");
    if (extension === ".html") {
      content = Buffer.from(content.toString("utf8").replace(
        /https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[\d.]+/g,
        "/fixture-sdk.js"
      ));
    }
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end("not found");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`BRIDGE fixture listening on http://127.0.0.1:${port}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}

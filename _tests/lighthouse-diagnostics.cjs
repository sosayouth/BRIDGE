// Lighthouse runs against the isolated static fixture only.
// Print actual warning sources rather than hiding them or changing warning thresholds.
const fs=require("node:fs"),path=require("node:path");
const dir=path.resolve(".lighthouseci");
if(!fs.existsSync(dir)){console.log("Lighthouse diagnostics: no reports found.");process.exit(0);}
const reports=fs.readdirSync(dir).filter(n=>n.endsWith(".json"));
let count=0;
for(const name of reports){
 let data;
 try{data=JSON.parse(fs.readFileSync(path.join(dir,name),"utf8"));}catch{continue;}
 if(!data.audits||!data.categories)continue;
 const raw=data.finalDisplayedUrl||data.finalUrl||data.requestedUrl||"";
 let url;try{url=new URL(raw);}catch{continue;}
 if(url.hostname!=="127.0.0.1"&&url.hostname!=="localhost")continue;
 count++;
 console.log("Lighthouse fixture:",url.pathname+url.search);
 console.log("Scores:",JSON.stringify(Object.fromEntries(Object.entries(data.categories).map(([key,cat])=>[key,cat.score]))));
 const items=data.audits["errors-in-console"]?.details?.items||[];
 for(const item of items.slice(0,20)){
   const src=String(item.source||item.url||"").replace(/\?.*$/,"").slice(0,250);
   const msg=String(item.description||item.message||item.text||"").replace(/\s+/g," ").slice(0,500);
   console.log("Console diagnostic:",JSON.stringify({source:src,message:msg}));
 }
 const failedSeo=(data.categories.seo?.auditRefs||[]).filter(a=>typeof data.audits[a.id]?.score==="number"&&data.audits[a.id].score<1).map(a=>a.id);
 console.log("SEO non-perfect audit IDs:",JSON.stringify(failedSeo));
}
console.log("Lighthouse fixture reports inspected:",count);

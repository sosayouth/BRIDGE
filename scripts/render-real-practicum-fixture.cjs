"use strict";
const fs=require("node:fs");
const path=require("node:path");

// Install only the reviewed original function bodies in a disposable DB fixture.
// Fails closed on name/signature/delimiter drift, never connects to a database.
const selected=[
  ["backend/eorapshow_practicum_portal_v1.sql","practicum_reviewer"],
  ["backend/eorapshow_practicum_workflow.sql","practicum_diary_minutes"],
  ["backend/eorapshow_practicum_portal_v1.sql","practicum_file_path"],
  ["backend/eorapshow_practicum_workflow.sql","practicum_item"],
  ["backend/eorapshow_practicum_portal_v1.sql","practicum_open"],
  ["backend/eorapshow_practicum_workflow.sql","practicum_save"],
  ["backend/eorapshow_practicum_portal_v1.sql","practicum_review"],
  ["backend/eorapshow_practicum_attendance.sql","practicum_attendance_minutes"]
];
function extractFunction(source,name){
  const needle=new RegExp("\\bcreate\\s+(?:or\\s+replace\\s+)?function\\s+private\\."+name+"\\s*\\(","gi");
  const hits=[...source.matchAll(needle)];
  if(hits.length!==1)throw Error("Expected exactly one function "+name+"; found "+hits.length);
  const start=hits[0].index;
  const middle=source.slice(start);
  const opener=/\bAS\s+(\$[a-zA-Z_]*\$)/i.exec(middle);
  if(!opener)throw Error("Missing SQL body delimiter: "+name);
  const delimiter=opener[1];
  const bodyStart=opener.index+opener[0].length;
  const finish=middle.indexOf(delimiter+";",bodyStart);
  if(finish<0)throw Error("SQL body terminator absent: "+name);
  const sql=middle.slice(0,finish+delimiter.length+1);
  if(!/\bSET\s+search_path\b/i.test(sql))throw Error("Search path unset: "+name);
  if(/\b(create\s+(?:or\s+replace\s+)?function)\b/gi.test(sql.slice(opener.index+opener[0].length)))
    throw Error("Nested statement unexpectedly found: "+name);
  return sql;
}
function render(root=path.resolve(__dirname,"..")){
  const chunks=[
    "-- Generated from reviewed BRIDGE source functions; disposable database only.",
    "\\set ON_ERROR_STOP on",
    "do $$ begin if current_database() <> 'bridge_auth_fixture' then raise exception 'fixture-only SQL'; end if; end $$;",
  ];
  for(const [file,name] of selected){
    const source=fs.readFileSync(path.join(root,file),"utf8");
    chunks.push("-- Original source: "+file+" / private."+name);
    chunks.push(extractFunction(source,name));
  }
  return chunks.join("\n\n")+"\n";
}
if(require.main===module)process.stdout.write(render());
module.exports={render,extractFunction,selected};

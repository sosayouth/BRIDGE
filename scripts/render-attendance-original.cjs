"use strict";
const fs=require("node:fs");
const path=require("node:path");
const filename=path.resolve(__dirname,"..","backend","eorapshow_practicum_attendance.sql");
const names=[
  "practicum_attendance_manager",
  "practicum_attendance_plan",
  "practicum_attendance_row",
  "practicum_attendance_lock",
  "practicum_attendance_status",
  "practicum_attendance_stamp",
  "practicum_attendance_adjust"
];
function extractFunction(source,name){
  const expr=new RegExp("\\bcreate\\s+(?:or\\s+replace\\s+)?function\\s+private\\."+name+"\\s*\\(","gi");
  const matches=[...source.matchAll(expr)];
  if(matches.length!==1)throw Error("Expected exactly one original private function "+name);
  const part=source.slice(matches[0].index);
  const delimiter=part.match(/\bas\s+(\$[a-zA-Z_]*\$)/i);
  if(!delimiter)throw Error("Function body missing dollar delimiter: "+name);
  const opening=part.indexOf(delimiter[1],delimiter.index);
  const ending=part.indexOf(delimiter[1]+";",opening+delimiter[1].length);
  if(ending<0)throw Error("Function terminator missing: "+name);
  const body=part.slice(0,ending+delimiter[1].length+1);
  if(!/set\s+search_path\s*=\s*''/i.test(body))
    throw Error("Unsafe search_path in "+name);
  if(!body.includes("private."))throw Error("Original dependency markers missing in "+name);
  return body.endsWith("\n")?body:body+"\n";
}
function render(){
  const source=fs.readFileSync(filename,"utf8");
  const schemaEnd=source.indexOf("create function private.practicum_attendance_manager(");
  if(schemaEnd<0||source.indexOf("create function private.practicum_attendance_manager(",schemaEnd+1)>=0)
    throw Error("Attendance source schema boundary changed");
  const preamble=source.slice(0,schemaEnd);
  for(const name of ["practicum_attendance_tags","practicum_attendance_settings","practicum_attendance_schedule",
    "practicum_attendance","practicum_attendance_corrections"]){
    if(!preamble.includes("create table private."+name+" "))
      throw Error("Attendance table definition missing "+name);
  }
  return [
    "-- GENERATED FROM REPOSITORY ORIGINAL SQL. DISPOSABLE DB ONLY.",
    "DO $$ BEGIN IF current_database() <> 'bridge_attendance_fixture' THEN",
    "  RAISE EXCEPTION 'ATTENDANCE FIXTURE DATABASE REQUIRED'; END IF; END $$;",
    preamble,
    ...names.map(name=>extractFunction(source,name))
  ].join("\n");
}
if(require.main===module)process.stdout.write(render());
module.exports={names,extractFunction,render};

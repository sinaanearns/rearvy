import {readFileSync} from "node:fs";
const headers = {"Authorization": "Bearer " + readFileSync(0,"utf8").trim(), "x-goog-user-project":"demo-rearvy-dev","content-type":"application/json"};
const url = "https://firebaserules.googleapis.com/v1/";
const project = "projects/demo-rearvy-dev";
const release = project + "/releases/cloud.firestore";
async function call(path,method="GET",body){
  const res=await fetch(url+path,{method,headers,body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok) throw Error(JSON.stringify(data.error));
  return data;
}
const original=(await call(release)).rulesetName;
const {source}=await call(original);
if(source.files.length!==1) throw Error("Unexpected ruleset layout");
const file=source.files[0];
const fragment=readFileSync(new URL("./history.rules",import.meta.url),"utf8").trimEnd();
const start=file.content.indexOf("    // Rearvy text chat.");
const end=file.content.indexOf("    // Memories collection",start);
const old=file.content.slice(start,end).replaceAll("\r","").trimEnd();
const originalFragment=fragment.split("    match /projects/")[0].trimEnd()
  .replace(/,'project_id'\]\)[\s\S]*?\n        && request.resource.data.created_at/, "])\n        && request.resource.data.created_at");
if(start<0 || end<0 || old!==originalFragment || /match \/(projects|websites|assistant_alerts)\//.test(file.content))
  throw Error("Review existing chat rules before merging");
const content=file.content.slice(0,start)+fragment+"\n\n"+file.content.slice(end);
const ruleset=await call(project+"/rulesets","POST",{source:{files:[{name:file.name,content}]}});
console.log("Previous",original,"candidate",ruleset.name);
if(process.argv.includes("--publish")){
 if((await call(release)).rulesetName!==original) throw Error("Concurrent update");
 const updated=await call(release,"PATCH",{release:{name:release,rulesetName:ruleset.name},updateMask:"rulesetName"});
 console.log("Active",updated.rulesetName);
}

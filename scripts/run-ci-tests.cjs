"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const root = path.join(__dirname,"..");
const excluded = new Set([
    "editorial-calendar-source.integration.cjs",
    "editorial-daily.integration.cjs",
    "editorial-priority.integration.cjs",
    "editorial-reserve.integration.cjs"
]);
const files = fs.readdirSync(path.join(root,"tests"))
    .filter(f=>f.endsWith(".cjs")).sort();
for(const name of excluded){
    if(!files.includes(name)) throw Error("Missing integration: "+name);
    console.log("NOT RUN IN CI (local DB required): "+name);
}
let passed=0, failed=0;
for(const name of files.filter(f=>!excluded.has(f))){
    const result=spawnSync(process.execPath,
        [path.join(root,"tests",name)],
        {cwd:root,stdio:"inherit",timeout:120000});
    if(result.status===0 && !result.error){
        passed++;
        console.log("PASS: "+name);
    }else{
        failed++;
        console.error("FAIL: "+name);
    }
}
console.log(JSON.stringify({
    discovered:files.length,passed,failed,
    localIntegrationNotRun:excluded.size
}));
process.exitCode=failed?1:0;

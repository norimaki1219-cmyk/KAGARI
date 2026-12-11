import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));
function run(command,args,cwd=root){const p=spawnSync(command,args,{cwd,stdio:"inherit"});if(p.error)throw p.error;if(p.status!==0)process.exit(p.status??1);}
run("powershell.exe",["-NoProfile","-File",path.join(root,"build-feeds.ps1")]);
run("cargo",["build","--locked","--release","--target","wasm32-unknown-unknown"],path.join(root,"wasm"));
mkdirSync(path.join(root,"src/generated"),{recursive:true});
copyFileSync(path.join(root,"wasm/target/wasm32-unknown-unknown/release/kagari_view.wasm"),path.join(root,"src/generated/view.wasm"));
run(process.execPath,["node_modules/vite/bin/vite.js","build"]);
run("cargo",["build","--locked","--release"],path.join(root,"src-tauri"));

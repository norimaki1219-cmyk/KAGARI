use serde::Serialize;
use std::{collections::{BTreeMap,BTreeSet,VecDeque},fs,os::windows::fs::MetadataExt,path::{Component,Path,PathBuf}};
use regex::Regex;

#[derive(Serialize)]
pub struct MapData { nodes:BTreeMap<String,String>, links:BTreeSet<(String,String,String)>, skipped:u32 }
fn id(p:&Path)->String{p.to_string_lossy().replace('\\',"/")}
fn file_kind(name:&str)->Option<&'static str>{
    if ["cargo.toml","package.json","pyproject.toml","go.mod","cmakelists.txt"].contains(&name){return Some("モジュール定義")}
    match name.rsplit('.').next()? {
        "md"|"markdown"=>Some("資料"),
        "rs"|"cs"|"xaml"|"ps1"|"js"|"jsx"|"ts"|"tsx"|"mjs"|"cjs"|"vue"|"py"|"go"|"java"|"kt"|"swift"|"c"|"cpp"|"h"|"hpp"|"rb"|"fs"|"csproj"|"sln"|"asmdef"=>Some("ソース"),_=>None
    }
}
fn relative(base:&Path,link:&str)->Option<String>{
    if link.starts_with(['/', '\\'])||link.contains(':'){return None}
    let mut p=base.to_owned();
    for part in Path::new(link).components(){match part{Component::ParentDir=>if !p.pop(){return None},Component::Normal(s)=>p.push(s),Component::CurDir=>(),_=>return None}}
    Some(id(&p))
}
fn scan(root:PathBuf)->Result<MapData,String>{
    let mut map=MapData{nodes:BTreeMap::from([(".".into(),"プロジェクト".into())]),links:BTreeSet::new(),skipped:0};
    let mut dirs=VecDeque::from([PathBuf::new()]);
    while let Some(folder)=dirs.pop_front(){
        let entries=match fs::read_dir(root.join(&folder)){Ok(d)=>d,Err(e) if folder.as_os_str().is_empty()=>return Err(e.to_string()),Err(_)=>{map.skipped+=1;continue}};
        for e in entries.flatten(){
            let p=folder.join(e.file_name());let name=e.file_name().to_string_lossy().to_lowercase();
            let Ok(meta)=fs::symlink_metadata(e.path()) else{map.skipped+=1;continue};
            if meta.file_attributes()&0x400!=0{continue}
            let kind=if meta.is_dir(){
                if [".git",".vs",".idea","node_modules","target","bin","obj","dist","build",".venv","venv","__pycache__","library","temp","logs"].contains(&name.as_str()){continue}
                dirs.push_back(p.clone());"フォルダー"
            }else if let Some(k)=file_kind(&name){k}else{continue};
            let key=id(&p);map.nodes.insert(key.clone(),kind.into());
            map.links.insert((if folder.as_os_str().is_empty(){".".into()}else{id(&folder)},key,"構成".into()));
            if map.nodes.len()>=30000{map.skipped+=1;dirs.clear();break}
        }
    }
    let lookup:BTreeMap<_,_>=map.nodes.keys().map(|k|(k.to_lowercase(),k.clone())).collect();
    let markdown=Regex::new(r"\[[^\]\r\n]*\]\(\s*(?:<([^>]+)>|([^\s()]+(?:\([^()]*\)[^\s()]*)*))").unwrap();
    let module=Regex::new(r"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z_0-9]*)\s*;").unwrap();
    for (key,kind) in &map.nodes {
        let rust=key.to_lowercase().ends_with(".rs");if kind!="資料"&&!rust{continue}
        let file=root.join(key);
        if fs::metadata(&file).map(|m|m.len()>2*1024*1024).unwrap_or(true){map.skipped+=1;continue}
        let Ok(body)=fs::read_to_string(file)else{map.skipped+=1;continue};
        let path=Path::new(key);let parent=path.parent().unwrap_or(Path::new(""));
        let mut connect=|dest:String,relation:&str|{if let Some(n)=lookup.get(&dest.to_lowercase()){map.links.insert((key.clone(),n.clone(),relation.into()));}};
        if rust{
            let stem=path.file_stem().unwrap_or_default().to_string_lossy();
            let base=if ["main","lib","mod"].contains(&stem.as_ref()){parent.to_owned()}else{parent.join(stem.as_ref())};
            for cap in module.captures_iter(&body){let n=&cap[1];let flat=id(&base.join(format!("{n}.rs")));if lookup.contains_key(&flat.to_lowercase()){connect(flat,"mod 宣言")}else{connect(id(&base.join(n).join("mod.rs")),"mod 宣言")}}
        }else{
            for cap in markdown.captures_iter(&body){let raw=cap.get(1).or(cap.get(2)).unwrap().as_str().split(['#','?']).next().unwrap_or("");
                if !raw.is_empty(){if let Ok(decoded)=percent_encoding::percent_decode_str(raw).decode_utf8(){if let Some(dest)=relative(parent,&decoded){connect(dest,"資料リンク")}}}
            }
        }
    }
    Ok(map)
}
#[tauri::command]
pub async fn document_map(project:String)->Result<MapData,String>{
    tauri::async_runtime::spawn_blocking(move||scan(super::tools_view::project_root(&project)?)).await.map_err(|e|e.to_string())?
}

// 返信の欄の「依頼先の AI・モデル・エフォート」の一覧と、タスクの内容からの推奨。
// 一覧：Codex はこのPCの Codex が持つモデルの控え（models_cache.json。読むだけ）から。読めなければ本体の決まった一覧。
//       Claude Code は本体の決まった一覧（CLI に一覧を出す口がないため）。どちらも手元の設定 agent-models.json で名前を足せる。
//       そのあとに、@ai に依頼を出す相手（Dots・Duet・Muse）が並ぶ。こちらはモデルもエフォートもない（送るのは @ai の依頼で、この PC では動かさない）。
// 推奨：決まりの表（語の一致の数で決める）。手元の設定 recommend.json があれば、組み込みの表の代わりに使う。
// どちらの設定も保存データのフォルダーに置く（リポジトリには入れない）。台帳は読まない・書かない。
use serde_json::{json,Value};
use std::{fs,path::{Path,PathBuf}};
use kagari_core::desktop_ops::{agent_choices as preset_models,agent_efforts as preset_efforts,plain_choice};

#[derive(Clone,Debug,PartialEq)]
pub struct Model{pub name:String,pub label:String,pub efforts:Vec<String>,pub usual:String}
#[derive(Clone,Debug,PartialEq)]
pub struct Agent{pub name:String,pub source:String,pub models:Vec<Model>}
// @ai に依頼を出す相手。この PC の CLI ではないので、一覧では models が空（＝@ai の依頼として出す）。
pub const CLOUD:[&str;3]=["Dots","Duet","Muse"];

fn clean(s:&str)->Option<String>{let s=s.trim();(!s.is_empty()&&plain_choice(s)).then(||s.to_string())}
fn json_file(path:&Path)->Option<Value>{
    serde_json::from_str(fs::read_to_string(path).ok()?.trim_start_matches('\u{feff}')).ok()
}
// Codex のモデルの控えから、一覧に出すモデル（visibility が list）と、モデルごとのエフォートを取る。形が合わない物は飛ばす。
pub fn codex_models(cache:&Value)->Vec<Model>{
    cache["models"].as_array().into_iter().flatten().filter(|m|m["visibility"].as_str()==Some("list")).filter_map(|m|{
        let name=clean(m["slug"].as_str()?)?;
        let efforts:Vec<String>=m["supported_reasoning_levels"].as_array().into_iter().flatten().filter_map(|l|clean(l["effort"].as_str()?)).collect();
        let label=m["display_name"].as_str().map(str::trim).filter(|s|!s.is_empty()&&s.chars().count()<=64&&!s.chars().any(char::is_control)).unwrap_or(&name).to_string();
        let usual=m["default_reasoning_level"].as_str().and_then(clean).filter(|u|efforts.contains(u)).unwrap_or_default();
        Some(Model{name,label,efforts,usual})
    }).collect()
}
// Codex の設定（config.toml）の、節に入る前の `model = "…"`。既定のモデルの名前を画面に添えるために読む。
pub fn codex_usual(config:&str)->String{
    for line in config.lines(){
        let line=line.trim();
        if line.starts_with('['){break}
        if let Some((key,value))=line.split_once('='){
            if key.trim()=="model"{return clean(value.split('#').next().unwrap_or("").trim().trim_matches(['"','\''])).unwrap_or_default()}
        }
    }
    String::new()
}
fn codex_home()->Option<PathBuf>{
    std::env::var_os("CODEX_HOME").filter(|v|!v.is_empty()).map(PathBuf::from)
        .or_else(||std::env::var_os("USERPROFILE").map(|v|PathBuf::from(v).join(".codex")))
}
// 一覧を組み立てる。found は Codex の控えから読めたモデル、usual は Codex の既定のモデル、extra は手元の設定で足す名前。
pub fn build(found:Vec<Model>,usual:&str,extra:&Value)->Vec<Agent>{
    let presets=preset_models();let levels=preset_efforts();
    let mut agents:Vec<Agent>=presets.iter().enumerate().map(|(i,(name,names))|{
        let fixed:Vec<String>=levels[i].iter().map(|s|s.to_string()).collect();
        let listed=i==0&&!found.is_empty();
        let mut models:Vec<Model>=if listed{found.clone()}else{
            names.iter().map(|n|Model{name:n.to_string(),label:n.to_string(),efforts:fixed.clone(),usual:String::new()}).collect()
        };
        for n in extra[*name].as_array().into_iter().flatten().filter_map(|v|clean(v.as_str()?)){
            if !models.iter().any(|m|m.name==n){models.push(Model{name:n.clone(),label:n,efforts:fixed.clone(),usual:String::new()})}
        }
        // 先頭は「既定のモデル」（名前は空）。既定のモデルが一覧にあれば、そのエフォートを使う。
        let known=if i==0{models.iter().find(|m|m.name==usual)}else{None};
        let first=Model{name:String::new(),label:match known{Some(m)=>format!("既定のモデル（{}）",m.label),None=>"既定のモデル".into()},
            efforts:known.map_or(fixed.clone(),|m|m.efforts.clone()),usual:known.map_or(String::new(),|m|m.usual.clone())};
        models.insert(0,first);
        Agent{name:name.to_string(),source:if listed{"このPCの Codex の一覧"}else{"決まった一覧"}.into(),models}
    }).collect();
    agents.extend(CLOUD.iter().map(|n|Agent{name:n.to_string(),source:"@ai に依頼".into(),models:vec![]}));
    agents
}
fn catalog(home:&Path)->Vec<Agent>{
    let codex=codex_home();
    let found=codex.as_ref().and_then(|d|json_file(&d.join("models_cache.json"))).map(|v|codex_models(&v)).unwrap_or_default();
    let usual=codex.as_ref().and_then(|d|fs::read_to_string(d.join("config.toml")).ok()).map(|s|codex_usual(&s)).unwrap_or_default();
    build(found,&usual,&json_file(&home.join("agent-models.json")).unwrap_or(Value::Null))
}

// ── 推奨 ──
#[derive(Clone,Debug,PartialEq)]
pub struct Rule{pub agent:String,pub model:String,pub effort:String,pub words:Vec<String>,pub reason:String}
// 組み込みの表（秘書の案。手元の設定 recommend.json で置き換えられる）。
// 一覧にない依頼先の行は飛ばす。
const PRESET:&str=r#"{"rules":[
 {"agent":"Dots","words":["アイコン","ロゴ","イラスト","素材","配色","デザイン","バナー","見本を作","絵を"],"reason":"デザイン・素材の仕事"},
 {"agent":"Muse","words":["調べてまとめ","情報を集め","収集","要約","翻訳","リサーチ","一覧にまとめ","比較表"],"reason":"調べもの・まとめの仕事"},
 {"agent":"Duet","words":["見回り","見張り","毎朝","毎週","定期","readme","資料を整","目次を"],"reason":"定期の見回り・資料の整理"},
 {"agent":"Claude Code","model":"fable","effort":"high","words":["設計","アーキテクチャ","原因","リファクタ","移行","セキュリティ","方針","仕様を決","レビュー","調査"],"reason":"設計・原因の切り分けなど、考える量の多い仕事"},
 {"agent":"Claude Code","model":"haiku","effort":"low","words":["誤字","脱字","文言","typo","コメントを直","名前を変え","rename"],"reason":"小さな直し"},
 {"agent":"Codex","model":"","effort":"high","words":["実装","ビルド","テスト","バグ","不具合","修正","直す","追加","機能","画面"],"reason":"実装・直しの仕事"}
]}"#;
// 表を読む。1行でも形が合わなければ、表ごと使わない（半分だけ効く表を作らない）。
pub fn rules(table:&Value)->Option<Vec<Rule>>{
    let rows=table["rules"].as_array()?;
    let mut out=Vec::new();
    for r in rows{
        let text=|k:&str|r[k].as_str().unwrap_or("").trim().to_string();
        let (agent,model,effort,reason)=(text("agent"),text("model"),text("effort"),text("reason"));
        let words:Vec<String>=r["words"].as_array()?.iter().filter_map(|w|w.as_str()).map(|w|w.trim().to_lowercase()).filter(|w|!w.is_empty()).collect();
        if agent.is_empty()||words.is_empty()||!plain_choice(&model)||!plain_choice(&effort)||reason.chars().count()>80||reason.chars().any(char::is_control){return None}
        out.push(Rule{agent,model,effort,words,reason});
    }
    (!out.is_empty()).then_some(out)
}
#[derive(Debug,PartialEq)]
pub struct Pick{pub agent:usize,pub model:String,pub effort:String,pub reason:String,pub words:Vec<String>}
// 題と本文に入っている語の数がいちばん多い行を選ぶ（同じ数なら表の上の行）。どの行の語もなければ None（＝推奨なし）。
// 選べない依頼先の行は飛ばす。行のモデル・エフォートが一覧になければ、そこだけ既定（空）にする。
pub fn pick(rules:&[Rule],agents:&[Agent],text:&str)->Option<Pick>{
    let text=text.to_lowercase();
    let mut best:Option<(usize,Pick)>=None;
    for r in rules{
        let Some(agent)=agents.iter().position(|a|a.name==r.agent) else{continue};
        let words:Vec<String>=r.words.iter().filter(|w|text.contains(w.as_str())).cloned().collect();
        if words.is_empty()||best.as_ref().is_some_and(|(n,_)|*n>=words.len()){continue}
        let model=agents[agent].models.iter().find(|m|m.name==r.model);
        let effort=model.or(agents[agent].models.first()).filter(|m|m.efforts.contains(&r.effort)).map_or(String::new(),|_|r.effort.clone());
        best=Some((words.len(),Pick{agent,model:model.map_or(String::new(),|m|m.name.clone()),effort,reason:r.reason.clone(),words}));
    }
    best.map(|(_,p)|p)
}

fn listing(agents:&[Agent])->Value{
    agents.iter().map(|a|json!({"name":a.name,"source":a.source,"ai":a.models.is_empty(),
        "models":a.models.iter().map(|m|json!({"name":m.name,"label":m.label,"efforts":m.efforts,"usual":m.usual})).collect::<Vec<_>>()})).collect()
}
// 返信の欄の選択肢。[{name, source, ai, models:[{name（空は既定）, label, efforts, usual（そのモデルのふだんのエフォート。分からなければ空）}]}]。
// ai が偽の物（この PC の CLI）は、並びの順が本体の AI の番号。ai が真の物は @ai に依頼を出す相手で、models は空。
#[tauri::command]
pub fn agent_choices()->Result<Value,String>{Ok(listing(&catalog(&super::home()?)))}
// タスクの題と依頼文からの推奨。{agent（番号）, model, effort, reason, words, table} か、どの行にも当たらなければ null。
#[tauri::command]
pub fn recommend_choice(title:String,body:String)->Result<Value,String>{
    let home=super::home()?;
    let local=home.join("recommend.json");
    let custom=if local.is_file(){json_file(&local).as_ref().and_then(rules)}else{None};
    let broken=local.is_file()&&custom.is_none();
    let table=custom.unwrap_or_else(||rules(&serde_json::from_str(PRESET).unwrap_or(Value::Null)).unwrap_or_default());
    let text:String=format!("{title}\n{body}").chars().take(20000).collect();
    let notice=if broken{"手元の表（recommend.json）を読めないので、組み込みの表で出しています"}else{""};
    Ok(match pick(&table,&catalog(&home),&text){
        Some(p)=>json!({"agent":p.agent,"model":p.model,"effort":p.effort,"reason":p.reason,"words":p.words,"notice":notice}),
        None=>if broken{json!({"agent":null,"notice":notice})}else{Value::Null},
    })
}

#[cfg(test)]
mod tests{
    use super::*;
    fn cache()->Value{json!({"models":[
        {"slug":"m-large","display_name":"M Large","visibility":"list","default_reasoning_level":"medium","supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"},{"effort":"ultra"}]},
        {"slug":"m-hidden","display_name":"Hidden","visibility":"hide","supported_reasoning_levels":[{"effort":"low"}]},
        {"slug":"bad name!","visibility":"list","supported_reasoning_levels":[]},
        {"slug":"m-small","visibility":"list","default_reasoning_level":"max","supported_reasoning_levels":[{"effort":"low"},{"effort":"x y"}]}
    ]})}
    #[test]
    fn codex_list_keeps_listed_models_and_their_efforts(){
        let m=codex_models(&cache());
        assert_eq!(m.iter().map(|m|m.name.as_str()).collect::<Vec<_>>(),["m-large","m-small"]);
        assert_eq!((m[0].label.as_str(),m[0].efforts.join("/"),m[0].usual.as_str()),("M Large","low/medium/ultra".to_string(),"medium"));
        // 名前のない表示名はモデルの名前、形の合わないエフォート・一覧にないふだんのエフォートは捨てる
        assert_eq!((m[1].label.as_str(),m[1].efforts.join("/"),m[1].usual.as_str()),("m-small","low".to_string(),""));
        assert!(codex_models(&json!({})).is_empty()&&codex_models(&json!({"models":"x"})).is_empty());
    }
    #[test]
    fn usual_model_is_read_only_before_the_first_section(){
        assert_eq!(codex_usual("# c\nmodel = \"m-large\" # note\nmodel_reasoning_effort = \"high\"\n[profiles.x]\nmodel = \"other\"\n"),"m-large");
        assert_eq!(codex_usual("[profiles.x]\nmodel = \"other\"\n"),"");
        assert_eq!(codex_usual("model = \"bad name\"\n"),"");
    }
    #[test]
    fn catalog_uses_the_cache_for_codex_and_presets_otherwise(){
        let a=build(codex_models(&cache()),"m-large",&json!({"Claude Code":["full-name-1","opus","bad name"],"Codex":["m-extra"]}));
        assert_eq!(a.iter().map(|a|a.name.as_str()).collect::<Vec<_>>(),["Codex","Claude Code","Dots","Duet","Muse"]);
        assert!(a[2..].iter().all(|a|a.models.is_empty()&&a.source=="@ai に依頼"));
        assert_eq!(a[0].source,"このPCの Codex の一覧");
        assert_eq!(a[0].models.iter().map(|m|m.name.as_str()).collect::<Vec<_>>(),["","m-large","m-small","m-extra"]);
        // 既定のモデルが一覧にあれば、名前を添えて、そのエフォートを使う
        assert_eq!((a[0].models[0].label.as_str(),a[0].models[0].efforts.join("/"),a[0].models[0].usual.as_str()),("既定のモデル（M Large）","low/medium/ultra".to_string(),"medium"));
        assert_eq!(a[1].source,"決まった一覧");
        assert_eq!(a[1].models.iter().map(|m|m.name.as_str()).collect::<Vec<_>>(),["","fable","opus","sonnet","haiku","full-name-1"]);
        assert_eq!(a[1].models[1].efforts.join("/"),"low/medium/high/xhigh/max");
        // 控えが読めなければ、Codex も決まった一覧
        let b=build(vec![],"",&Value::Null);
        assert_eq!(b[0].source,"決まった一覧");
        assert_eq!(b[0].models[0].label,"既定のモデル");
        assert!(b[0].models.len()>1&&b[0].models[1].efforts.contains(&"ultra".to_string()));
    }
    #[test]
    fn recommendation_counts_words_and_skips_what_cannot_be_chosen(){
        let agents=build(vec![],"",&Value::Null);
        let table=rules(&serde_json::from_str(PRESET).unwrap()).unwrap();
        // 語の多い行が勝つ。行のモデルとエフォートがそのまま入る
        let p=pick(&table,&agents,"保存の失敗の原因を切り分けて設計を見直す").unwrap();
        assert_eq!((agents[p.agent].name.as_str(),p.model.as_str(),p.effort.as_str()),("Claude Code","fable","high"));
        assert_eq!(p.words,["設計","原因"]);
        let p=pick(&table,&agents,"一覧の画面に絞り込みを追加して実装する").unwrap();
        assert_eq!((agents[p.agent].name.as_str(),p.model.as_str(),p.effort.as_str()),("Codex","","high"));
        // @ai に依頼を出す相手の行：モデルもエフォートもない
        let p=pick(&table,&agents,"アプリのアイコンとロゴ").unwrap();
        assert_eq!((agents[p.agent].name.as_str(),p.model.as_str(),p.effort.as_str(),p.reason.as_str()),("Dots","","","デザイン・素材の仕事"));
        let p=pick(&table,&agents,"競合の情報を集めて要約する").unwrap();
        assert_eq!(agents[p.agent].name,"Muse");
        // 一覧にない依頼先の行は飛ばす。ほかの行にも当たらなければ推奨なし
        assert_eq!(pick(&table,&agents[..2],"アプリのアイコンとロゴ"),None);
        assert_eq!(pick(&table,&agents,"こんにちは"),None);
        // 一覧にないモデル・エフォートは既定に落とす。同じ数なら上の行
        let own=rules(&json!({"rules":[{"agent":"Codex","model":"gone","effort":"nope","words":["A"],"reason":"x"},{"agent":"Claude Code","words":["a"],"reason":"y"}]})).unwrap();
        let p=pick(&own,&agents,"a").unwrap();
        assert_eq!((p.agent,p.model.as_str(),p.effort.as_str(),p.reason.as_str()),(0,"","","x"));
    }
    #[test]
    fn a_table_with_a_bad_row_is_not_used(){
        assert!(rules(&json!({"rules":[]})).is_none()&&rules(&json!({})).is_none());
        assert!(rules(&json!({"rules":[{"agent":"Codex","words":["a"],"reason":"ok"},{"agent":"Codex","model":"bad name","words":["a"]}]})).is_none());
        assert!(rules(&json!({"rules":[{"agent":"Codex","words":[],"reason":"ok"}]})).is_none());
        assert!(rules(&json!({"rules":[{"agent":"","words":["a"]}]})).is_none());
    }
}

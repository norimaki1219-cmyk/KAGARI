// モデル培養の一覧。0 番のモデルは、手元の設定（保存データのフォルダーの culture.json。リポジトリには入れない）で差し替えられる。
// 設定がなければ既定のまま。設定の項目は旧版（ui/Culture.cs）と同じ：name・folder・record・summary・missing（ほかは収集サービスが使う）。
use serde_json::{json,Value};
use std::{fs,path::Path};

// 記録の出し方。{項目} は値、配列は件数、{項目:upper} は大文字。記録にない項目は「—」
pub fn summary(template:&str,record:&Value)->String{
    let mut out=String::new();let mut rest=template;
    while let Some(a)=rest.find('{'){
        let Some(b)=rest[a..].find('}') else{break};
        let inner=&rest[a+1..a+b];
        let (key,upper)=match inner.split_once(':'){Some((k,"upper"))=>(k,true),_=>(inner,false)};
        let text=match &record[key]{Value::Null=>"—".to_string(),Value::String(s)=>s.clone(),Value::Array(v)=>v.len().to_string(),v=>v.to_string()};
        out.push_str(&rest[..a]);out.push_str(&if upper{text.to_uppercase()}else{text});rest=&rest[a+b+1..];
    }
    out.push_str(rest);out
}
// 0 番のモデルの（表示名・フォルダー・記録・出し方・記録がないときの文）。設定にない項目は既定
pub fn first(custom:&Value)->[String;5]{
    let pick=|key:&str,preset:&str|custom[key].as_str().filter(|s|!s.is_empty()).unwrap_or(preset).to_string();
    [pick("name","MEBAE-L"),pick("folder","mebae/ClaudeCode/mebae-l"),pick("record","reports/blind_evaluation_latest.json"),
     pick("summary","評価対象　{agents} 個体　／　{experiments} 実験"),pick("missing","検証記録を読み込めません。")]
}
pub fn rows(home:&Path)->Result<Vec<Value>,String>{
    let custom=fs::read_to_string(home.join("culture.json")).ok().and_then(|s|serde_json::from_str::<Value>(s.trim_start_matches('\u{feff}')).ok()).unwrap_or(Value::Null);
    let [name,dir,file,template,missing]=first(&custom);
    let exe=std::env::current_exe().map_err(|e|e.to_string())?;
    let read=|dir:&str,file:&str|->Result<Value,String>{
        match exe.ancestors().map(|p|p.join(dir).join(file)).find(|p|p.is_file()){
            Some(p)=>serde_json::from_str(fs::read_to_string(p).map_err(|e|e.to_string())?.trim_start_matches('\u{feff}')).map_err(|e|e.to_string()),
            None=>Ok(Value::Null),
        }
    };
    let record=read(&dir,&file)?;
    let text=if record.is_null(){missing}else{summary(&template,&record)};
    Ok(vec![json!({"name":name,"record":record,"summary":text}),json!({"name":"MEBAE-C","record":read("dots/mebae-c","reports/resume-20261108.json")?,"summary":""})])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summary_fills_values_counts_and_upper_case() {
        let record=json!({"count":12,"kind":"x3","code":"abc","agents":[1,2,3]});
        assert_eq!(summary("回数　{count} 回　／　{kind:upper}　／　番号 {code}",&record),"回数　12 回　／　X3　／　番号 abc");
        assert_eq!(summary("評価対象　{agents} 個体　／　{experiments} 実験",&record),"評価対象　3 個体　／　— 実験");
        assert_eq!(summary("閉じていない {count",&record),"閉じていない {count");
    }
    #[test]
    fn first_model_uses_the_local_setting_and_falls_back_to_the_preset() {
        assert_eq!(first(&Value::Null)[0],"MEBAE-L");
        let custom=json!({"name":"手元のモデル","folder":"a/b","summary":""});
        let [name,dir,file,template,_]=first(&custom);
        assert_eq!((name.as_str(),dir.as_str(),file.as_str()),("手元のモデル","a/b","reports/blind_evaluation_latest.json"));
        assert_eq!(template,"評価対象　{agents} 個体　／　{experiments} 実験");
    }
}

// KATACHI（同梱の 3D CAD）を AI 依頼につなぐ。KATACHI は SolidCraft（MIT OR Apache-2.0）を
// 名前を変えて組み立てたもの（build-katachi.ps1・vendor/katachi/rebrand.ps1）。
// CAD の依頼にだけ、KATACHI の MCP サーバーを stdio で付ける。サーバーはヘッドレスで動き、
// 書き込めるのはタスクごとの成果物フォルダー（<プロジェクト>\.kagari\cad\<タスクID>）だけ。
// CLI は KAGARI.exe の隣（build-katachi.ps1 が置く）を先に探す。
use super::*;

pub(super) const SERVER: &str = "katachi";
pub(super) const CONFIG_FILE: &str = "katachi-mcp.json";
const EXE: &str = "katachi-cli.exe";

// 大小を区別しない語と、区別する語（英語の step・stl を拾わないよう大文字だけ）。
const WORDS_ANY_CASE: &[&str] = &["cad", "katachi", "solidcraft", ".step", ".stp", ".stl", ".3mf", ".iges"];
const WORDS: &[&str] = &[
    "STEP", "STL", "3MF", "IGES", "3Dモデル", "3D モデル", "３Ｄモデル", "モデリング", "図面", "治具", "筐体",
    "ブラケット", "部品の設計", "部品を設計", "部品を作", "部品の形",
];

pub(super) fn wanted(title: &str, request: &str) -> bool {
    [title, request].iter().any(|text| {
        let lower = text.to_ascii_lowercase();
        WORDS_ANY_CASE.iter().any(|w| lower.contains(w)) || WORDS.iter().any(|w| text.contains(w))
    })
}

pub(super) fn find_cli() -> Option<PathBuf> {
    let beside = std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.join(EXE)));
    let dedicated = state_path().ok().map(|state| state.with_file_name("katachi").join(EXE));
    let on_path = std::env::var_os("PATH")
        .map(|paths| std::env::split_paths(&paths).map(|dir| dir.join(EXE)).collect::<Vec<_>>())
        .unwrap_or_default();
    beside.into_iter().chain(dedicated).chain(on_path).find(|path| path.is_file())
}

pub(super) fn output_dir(project: &Path, task: &str) -> PathBuf {
    project.join(".kagari").join("cad").join(task)
}

fn plain(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") { format!(r"\\{unc}") }
    else { text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned() }
}

fn json(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub(super) struct Attach {
    pub(super) cli: String,
    pub(super) out: String,
    relative: String,
}

pub(super) enum Plan {
    Off,
    Missing,
    On(Attach),
}

impl Plan {
    pub(super) fn prepare(project: &str, task: &str, title: &str, request: &str) -> Plan {
        if !wanted(title, request) { return Plan::Off; }
        let Some(cli) = find_cli() else { return Plan::Missing };
        let dir = output_dir(Path::new(project), task);
        if fs::create_dir_all(&dir).is_err() { return Plan::Missing; }
        let (cli, out) = (plain(&cli), plain(&dir.canonicalize().unwrap_or(dir)));
        // Codex の -c は TOML のリテラル文字列で渡すので、' と改行を含むパスは使わない。
        if [&cli, &out].iter().any(|p| p.contains(['\'', '\n', '\r'])) { return Plan::Missing; }
        Plan::On(Attach { cli, out, relative: format!(".kagari/cad/{task}") })
    }
    pub(super) fn hint(&self) -> String {
        match self {
            Plan::Off => String::new(),
            Plan::Missing => "\nこの依頼は CAD の作業を含むかもしれませんが、KAGARI 同梱の 3D CAD「KATACHI」（katachi-cli.exe）が見つからないか、成果物フォルダーを作れませんでした。CAD の作業が必要なら、まず実行ファイルの場所と出力先を自分で確認し、権限内で必要かつ安全なら KAGARI の build-katachi.ps1 によるビルドを自分で試してください。".into(),
            Plan::On(a) => format!(
                "\nこの依頼では KAGARI 同梱の 3D CAD「KATACHI」の MCP サーバー（{SERVER}）を使えます。CAD の作業がなければ使わないでください。\
部品を作る・直すときは find_commands でコマンドと引数を調べ（detail: true で詳しい引数）、call_command か batch で実行し、measure で寸法・体積を確かめてください。\
保存と書き出しは次のフォルダーにだけできます（それ以外は断られます）：{out}\n\
・設計は save で <名前>.sc\n・書き出しは export で <名前>.step と <名前>.stl（依頼にあれば 3mf・obj・glb なども）\n・確認用の画像は screenshot の path で <名前>.png\n\
パスは上のフォルダーからの絶対パスで指定し、名前は英数字とハイフンにしてください。kagari-materials の outputs には保存したファイルを {rel}/<ファイル名> の形で記し、回答には寸法の実測値（measure の結果）を書いてください。",
                out = a.out, rel = a.relative),
        }
    }
}

impl Attach {
    // Claude Code の --mcp-config に渡す設定。
    pub(super) fn claude_config(&self) -> String {
        format!(
            "{{\"mcpServers\":{{{}:{{\"type\":\"stdio\",\"command\":{},\"args\":[\"mcp\",\"--headless\",\"--allow-path\",{},\"--require-allow-path\"]}}}}}}",
            json(SERVER), json(&self.cli), json(&self.out)
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wanted_reads_cad_words_only() {
        for (title, request) in [("ブラケットの部品", ""), ("", "40x30x20 の箱を作って STEP で出して"), ("", "cad で治具を"), ("", "part.stl を直す"), ("", "KATACHI で")] {
            assert!(wanted(title, request), "{title} {request}");
        }
        for (title, request) in [("次の step を確認", "README を直す"), ("UI の見直し", "ボタンの部品を並べ替える")] {
            assert!(!wanted(title, request), "{title} {request}");
        }
    }
    #[test]
    fn claude_config_escapes_paths() {
        let a = Attach { cli: r"C:\K A\katachi-cli.exe".into(), out: r#"D:\p"q\.kagari\cad\1"#.into(), relative: String::new() };
        assert_eq!(a.claude_config(), r#"{"mcpServers":{"katachi":{"type":"stdio","command":"C:\\K A\\katachi-cli.exe","args":["mcp","--headless","--allow-path","D:\\p\"q\\.kagari\\cad\\1","--require-allow-path"]}}}"#);
    }
    #[test]
    fn plain_drops_verbatim_prefix() {
        assert_eq!(plain(Path::new(r"\\?\D:\a\b")), r"D:\a\b");
        assert_eq!(plain(Path::new(r"\\?\UNC\srv\share\x")), r"\\srv\share\x");
    }
}

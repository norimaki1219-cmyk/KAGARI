#[link(name="user32")]
extern "system" {
    fn SetWindowLongPtrW(h:H,index:i32,value:isize)->isize;
    fn GetWindowLongPtrW(h:H,index:i32)->isize;
}
use super::*;

fn web_url(text: &str) -> Option<&str> {
    let (scheme,rest)=text.split_once("://")?;
    let host=rest.split(['/', '?', '#']).next()?;
    ((scheme.eq_ignore_ascii_case("https") || scheme.eq_ignore_ascii_case("http"))
        && !host.is_empty() && !text.contains(['\\','"', '<','>'])
        && !text.chars().any(|c| c.is_control() || c.is_whitespace())).then_some(text)
}
fn path_without_line(path:&str)->&str {
    match path.rsplit_once(':') {
        Some((file,line)) if !line.is_empty() && line.bytes().all(|b|b.is_ascii_digit())=>file,
        _=>path,
    }
}
#[link(name="shell32")]
extern "system" {fn ShellExecuteW(h:H,op:Ptr,file:Ptr,args:Ptr,dir:Ptr,show:i32)->H;}
fn markdown_target(text: &str) -> Option<&str> {
    let path = text.split('#').next()?.trim().trim_matches(['<', '>']);
    let path = path.strip_prefix(r"\\?\").filter(|rest| rest.as_bytes().get(1)==Some(&b':')).unwrap_or(path);
    let file=path_without_line(path);
    let p = Path::new(file);
    if path.contains("://") || path.starts_with("//") || path.starts_with(r"\\") {
        return None;
    }
    if let Some((drive, rest)) = file.split_once(':') {
        if drive.len() != 1 || !drive.as_bytes()[0].is_ascii_alphabetic() || rest.contains(':') {
            return None;
        }
    }
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
        .then_some(path)
}

// Return the displayed span and file destination. Keep the original answer intact.
pub(super) fn token(s: &str) -> Option<(usize, &str)> {
    if let Some(rest) = s.strip_prefix('`') {
        let end = rest.find('`')?;
        return Some((end + 2, markdown_target(&rest[..end])?));
    }
    if s.starts_with('[') {
        let start = s.find("](")? + 2;
        let mut depth = 1;
        for (i, ch) in s[start..].char_indices() {
            if ch == '(' {
                depth += 1;
            }
            if ch == ')' {
                depth -= 1;
                if depth == 0 {
                    let dest=s[start..start+i].trim().trim_start_matches('<').trim_end_matches('>');
                    return Some((start+i+1,web_url(dest).or_else(||markdown_target(dest))?));
                }
            }
        }
        return None;
    }
    if s.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://"))
        || s.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("http://")) {
        let mut depth = 0;
        let end = s.find(|c: char| match c {
            '(' => { depth += 1; false }
            ')' if depth > 0 => { depth -= 1; false }
            _ => c.is_whitespace() || c.is_control() || "\"‘’“”`<>「」『』。、，；：（）【】)".contains(c),
        }).unwrap_or(s.len());
        let url = s[..end].trim_end_matches([',', ';', '.', '!', '?']);
        return Some((url.len(), web_url(url)?));
    }
    let end = s
        .find(|c: char| c.is_whitespace() || "`[]()<>「」、。：".contains(c))
        .unwrap_or(s.len());
    let word = s[..end].trim_end_matches([',', ';', '.']);
    Some((word.len(), markdown_target(word)?))
}

pub(super) fn links(text: &str, mut found: impl FnMut(i32, i32, &str)) {
    let mut offset = 0;
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    for line in normalized.lines() {
        let mut rest = line;
        let mut boundary = true;
        while !rest.is_empty() {
            let ch = rest.chars().next().unwrap();
            if boundary || matches!(ch, '[' | '`') {
                if let Some((len, target)) = token(rest) {
                    let end = offset + rest[..len].encode_utf16().count() as i32;
                    found(offset, end, target);
                    rest = &rest[len..];
                    offset = end;
                    boundary = true;
                    continue;
                }
            }
            boundary = ch.is_whitespace() || "「『（(<：:、。".contains(ch);
            rest = &rest[ch.len_utf8()..];
            offset += ch.len_utf16() as i32;
        }
        offset += 1; // Rich Edit counts a paragraph break as one character.
    }
}

#[repr(C)]
struct CharFormat {
    size: u32,
    mask: u32,
    effects: u32,
    height: i32,
    offset: i32,
    color: u32,
    charset: u8,
    pitch: u8,
    face: [u16; 32],
}
pub(super) fn text_height(h:H,id:i32,start:i32)->i32 {
    let mut format:CharFormat=unsafe{std::mem::zeroed()};
    format.size=std::mem::size_of::<CharFormat>() as u32;
    msg(h,id,0xb1,start as usize,(start+1) as isize);
    msg(h,id,0x43a,1,&mut format as *mut _ as isize);
    format.height
}
pub fn style_ranges<T>(h:H,id:i32,ranges:&[(i32,i32,T)]) {
    let mut format = CharFormat {
        size: std::mem::size_of::<CharFormat>() as u32,
        mask: 32,
        effects: 0,
        height: 0,
        offset: 0,
        color: 0,
        charset: 0,
        pitch: 0,
        face: [0; 32],
    };
    msg(h, id, 0x445, 0, 0x04000000 | msg(h, id, 0x43b, 0, 0)); // ENM_LINK
    msg(h, id, 0xb1, 0, -1);
    msg(h, id, 0x444, 1, &format as *const _ as isize);
    format.effects = 32; // CFE_LINK
    for &(start,end,_) in ranges {
        msg(h, id, 0xb1, start as usize, end as isize);
        msg(h, id, 0x444, 1, &format as *const _ as isize);
    }
    msg(h, id, 0xb1, 0, 0);
}
#[derive(Debug)]
pub(super) enum LinkError {
    Missing { scope: PathBuf, project: PathBuf },
    Outside,
    Read(String),
}

fn reference_scope(project: &Path) -> &Path {
    project.ancestors().find(|p| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case(".company")))
        .unwrap_or(project)
}

// Resolve the existing ancestor as well, so a missing file under a junction
// is classified against the junction's destination.
fn location(path: &Path) -> std::io::Result<PathBuf> {
    match path.canonicalize() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let parent = path.parent().ok_or(e)?;
            Ok(location(parent)?.join(path.file_name().ok_or_else(||
                std::io::Error::other("リンク先の名前を取得できません。"))?))
        }
        result => result,
    }
}

pub(super) fn resolve(task: &Task, target: &str) -> std::result::Result<PathBuf, LinkError> {
    let project = Path::new(&task.project).canonicalize().map_err(|e| LinkError::Read(e.to_string()))?;
    let scope = reference_scope(&project);
    let target = Path::new(target);
    let mut candidates = vec![project.join(target)];
    if !target.is_absolute() {
        candidates.push(Path::new(task.working_dir()).join(target));
        candidates.push(scope.join(target));
    }
    let mut inside = false;
    let mut error = None;
    for candidate in candidates {
        let path = match location(&migrated_path(&candidate)) {
            Ok(p) => p,
            Err(e) => { error = Some(e.to_string()); continue; }
        };
        let external_report = project_alias(&project) == Some("chromarch")
            && project.ancestors().last().is_some_and(|drive| chromarch_report(drive, &path));
        if path.starts_with(scope) || external_report {
            inside = true;
            if path.is_file() { return Ok(path); }
        }
    }
    if let Some(e) = error { Err(LinkError::Read(e)) }
    else if inside { Err(LinkError::Missing { scope: scope.to_owned(), project }) }
    else { Err(LinkError::Outside) }
}

fn moved_files(scope: &Path, name: &std::ffi::OsStr, cancel: &std::sync::atomic::AtomicBool) -> (Vec<PathBuf>, bool) {
    use std::os::windows::fs::MetadataExt;
    let mut pending = vec![scope.to_owned()];
    let mut files = Vec::new();
    let mut incomplete = false;
    while let Some(dir) = pending.pop() {
        let Ok(entries) = fs::read_dir(dir) else { incomplete = true; continue };
        for entry in entries {
            if cancel.load(std::sync::atomic::Ordering::Relaxed) { return (Vec::new(), true); }
            let Ok(entry) = entry else { incomplete = true; continue };
            let Ok(meta) = entry.metadata() else { incomplete = true; continue };
            if meta.file_attributes() & 0x400 != 0 { continue; } // Do not follow reparse points.
            if meta.is_dir() { pending.push(entry.path()); }
            else if meta.is_file() && entry.file_name().eq_ignore_ascii_case(name) {
                files.push(entry.path());
            }
        }
    }
    files.sort();
    (files, incomplete)
}

fn candidate_label(project: &Path, scope: &Path, file: &Path) -> String {
    let relation = if file.starts_with(project) { "現在のプロジェクト" } else { "別のフォルダー" };
    format!("[{}] {}", relation, file.strip_prefix(scope).unwrap_or(file).display())
}

fn chosen_markdown(scope: &Path, path: &Path) -> Result<PathBuf> {
    let file = path.canonicalize().map_err(|_| "選んだ資料を開けません。場所を確認してください。".to_owned())?;
    if !file.starts_with(scope) {
        return Err("選んだ資料は参照範囲外です。".into());
    }
    if !file.is_file() || !file.extension().is_some_and(|e|
        e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown")) {
        return Err("参照範囲内のMarkdownファイルを選んでください。".into());
    }
    Ok(file)
}

struct Candidates {
    scope: PathBuf,
    project: PathBuf,
    selected: Option<PathBuf>,
    target: String,
    results: std::sync::mpsc::Receiver<(Vec<PathBuf>, bool)>,
    files: Vec<PathBuf>,
}
#[link(name="user32")]
extern "system" {
    fn SetTimer(h: H, id: usize, ms: u32, cb: usize) -> usize;
    #[cfg(test)]
    fn IsWindowEnabled(h: H) -> i32;
    fn KillTimer(h: H, id: usize) -> i32;
}
extern "system" fn candidate_dialog(h: H, m: u32, w: usize, l: isize) -> isize {
    if m == 0x110 {
        native::round_fields(h);
        let state = unsafe { &*(l as *const Candidates) };
        set(h, 674, &state.target);
        set(h, 678, &format!("現在のプロジェクト：{}", state.project.display()));
        unsafe {
            SetWindowLongPtrW(h,-21,l);
            EnableWindow(GetDlgItem(h,1),0);
            if SetTimer(h,1,80,0)==0 {
                set(h,675,"候補検索を開始できません。ファイルを選ぶか、元の画面へ戻ってください。");
            }
        }
        return 1;
    }
    if m == 0x113 && w == 1 {
        let state = unsafe { &mut *(GetWindowLongPtrW(h,-21) as *mut Candidates) };
        let (files, incomplete) = match state.results.try_recv() {
            Ok(result) => result,
            Err(std::sync::mpsc::TryRecvError::Empty) => return 1,
            Err(_) => (Vec::new(), true),
        };
        unsafe { KillTimer(h,1); }
        state.files = files;
        let mut message = if state.files.is_empty() {
            "ファイルが見つかりません。同名の移動候補は見つかりませんでした。".to_owned()
        } else {
            format!("移動候補 {} 件。同名だけでは同じ資料と判断できません。場所を確認して選んでください。", state.files.len())
        };
        if incomplete { message.push_str(" 一部のフォルダーを検索できませんでした。"); }
        set(h,675,&message);
        for file in &state.files {
            let label = candidate_label(&state.project, &state.scope, file);
            msg(h,676,0x180,0,wide(&label).as_ptr() as _);
        }
        #[cfg(test)]
        if let Some(action) = TEST_CANDIDATES.with(|cb| cb.borrow_mut().take()) { action(h); }
        return 1;
    }
    if m == 0x111 && w & 65535 == 676 && w >> 16 == 1 {
        let state = unsafe { &*(GetWindowLongPtrW(h,-21) as *const Candidates) };
        let chosen = state.files.get(msg(h,676,0x188,0,0) as usize);
        set(h,677,&chosen.map(|file| file.display().to_string()).unwrap_or_default());
        unsafe {
            EnableWindow(GetDlgItem(h,1),chosen.is_some() as i32);
            SendMessageW(h,0x401,if chosen.is_some(){1}else{2},0); // DM_SETDEFID
        }
        return 1;
    }
    if m == 0x111 && w == 679 {
        let state = unsafe { &mut *(GetWindowLongPtrW(h,-21) as *mut Candidates) };
        match picker::markdown(h, &state.project) {
            Ok(Some(path)) => match chosen_markdown(&state.scope, &path) {
                Ok(file) => { state.selected = Some(file); unsafe { EndDialog(h,1); } }
                Err(e) => notice(h,&e),
            },
            Ok(None) => {},
            Err(e) => notice(h,&e),
        }
        return 1;
    }
    if m == 0x111 && (w & 65535 == 1 || w == (2 << 16 | 676)) {
        let state = unsafe { &mut *(GetWindowLongPtrW(h,-21) as *mut Candidates) };
        let index = msg(h,676,0x188,0,0);
        if let Some(path) = state.files.get(index as usize) {
            match chosen_markdown(&state.scope, path) {
                Ok(file) if file == *path => { state.selected=Some(file); unsafe { EndDialog(h,1); } }
                Ok(_) => notice(h,"選んだ資料の場所が変わりました。「ファイルを選ぶ」で指定し直してください。"),
                Err(e) => notice(h,&e),
            }
        }
        return 1;
    }
    if m == 0x10 || m == 0x111 && w & 65535 == 2 {
        unsafe { EndDialog(h,0); }
        return 1;
    }
    0
}

fn select_candidate(h: H, scope: PathBuf, project: PathBuf, target: &str) -> Option<PathBuf> {
    let name = Path::new(target).file_name()?.to_owned();
    let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop = cancel.clone();
    let root = scope.clone();
    let (send,results) = std::sync::mpsc::channel();
    std::thread::spawn(move || { let _ = send.send(moved_files(&root,&name,&stop)); });
    let mut state = Candidates { scope, project, selected: None, target: target.to_owned(), results, files: Vec::new() };
    let index = unsafe { DialogBoxParamW(GetModuleHandleW(std::ptr::null()), 651 as Ptr, h,
        candidate_dialog, &mut state as *mut _ as isize) };
    cancel.store(true,std::sync::atomic::Ordering::Relaxed);
    if index == -1 { notice(h,"移動候補の画面を開けませんでした。"); }
    if index == 1 { state.selected } else { None }
}
#[repr(C, packed(4))]
struct LinkEvent {
    hwnd: H,
    id: usize,
    code: u32,
    #[cfg(target_pointer_width = "64")]
    header_padding: u32,
    message: u32,
    w: usize,
    l: isize,
    start: i32,
    end: i32,
}
pub(super) fn clicked_position(l: isize) -> Option<i32> {
    let e = unsafe { &*(l as *const LinkEvent) };
    if e.code != 0x70b || !matches!(e.id, 414 | 409) || e.message != 0x202 {
        return None;
    }
    Some(e.start)
}
pub fn click(h: H, l: isize, task: &Task, rendered:&[(i32,i32,String)]) -> isize {
    let Some(position) = clicked_position(l) else { return 0; };
    let Some((_,_,target)) = rendered.iter().find(|(start,end,_)| *start<=position && position<*end)
        else { return 0 };
    if let Some(url)=web_url(target) {
        let null=std::ptr::null();
        if unsafe{ShellExecuteW(h,wide("open").as_ptr(),wide(url).as_ptr(),null,null,1)}<=32 {
            notice(h,"既定のブラウザーでリンクを開けませんでした。");
        }
        return 1;
    }
    let id = unsafe { (*(l as *const LinkEvent)).id as i32 };
    let mut scroll = [0i32;2];
    msg(h,id,0x4dd,0,scroll.as_mut_ptr() as isize); // EM_GETSCROLLPOS
    let file=path_without_line(target);
    let line=target.strip_prefix(file).and_then(|s|s.strip_prefix(':')).and_then(|n|n.parse::<usize>().ok());
    let path = match resolve(task,file) {
        Ok(path) => Some(path),
        Err(LinkError::Missing { scope, project }) => select_candidate(h,scope,project,file),
        Err(LinkError::Outside) => { notice(h,&format!("この資料は、このプロジェクトで参照できる範囲の外にあります。\nリンクを開かず、移動先の検索も行いません。資料の場所を確認し、参照できる場所を指すリンクに直してください。\n\n{target}")); None }
        Err(LinkError::Read(err)) => { notice(h,&format!("リンク先を確認できません。\n資料の保存先に接続できるか、Windowsで読み取れるか確認してから、リンクを開き直してください。\n\n{target}\n{err}")); None }
    };
    if let Some(path) = path {
        let mut state = DocumentPreview {
            path, project: PathBuf::from(&task.project), line,
            layout: native::Layout::default(), read: None, status: PreviewStatus::Loading,
        };
        let result = unsafe { DialogBoxParamW(GetModuleHandleW(std::ptr::null()), 650 as Ptr,
            h, preview, &mut state as *mut _ as isize) };
        if result == -1 { notice(h,"資料のプレビュー画面を開けませんでした。"); }
    }
    msg(h,id,0x4de,0,scroll.as_ptr() as isize); // EM_SETSCROLLPOS
    1
}
#[cfg(test)]
thread_local! {pub(super) static TEST_CANDIDATES:RefCell<Option<fn(H)>>=const{RefCell::new(None)};}
#[cfg(test)]
thread_local! {pub(super) static TEST_PREVIEW:std::cell::RefCell<Option<fn(H)>>=const{std::cell::RefCell::new(None)};}
#[derive(PartialEq, Eq)]
enum PreviewStatus { Loading, Loaded, Missing, Empty, Failed, Unavailable }
type PreviewRead = std::result::Result<String, PreviewStatus>;

fn current_preview_path(path: &Path) -> std::result::Result<PathBuf, PreviewStatus> {
    match path.canonicalize() {
        Ok(file) if file == path && file.is_file() => Ok(file),
        Ok(_) => Err(PreviewStatus::Unavailable),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(PreviewStatus::Missing),
        Err(_) => Err(PreviewStatus::Unavailable),
    }
}

fn read_preview(path: &Path) -> PreviewRead {
    let file = current_preview_path(path)?;
    let file = fs::File::open(file).map_err(|e| if e.kind() == std::io::ErrorKind::NotFound {
        PreviewStatus::Missing
    } else { PreviewStatus::Unavailable })?;
    let mut bytes = Vec::new();
    file.take(512 * 1024 + 1).read_to_end(&mut bytes).map_err(|_| PreviewStatus::Unavailable)?;
    if bytes.len() > 512 * 1024 { return Err(PreviewStatus::Failed); }
    let body = String::from_utf8(bytes).map_err(|_| PreviewStatus::Failed)?;
    let body = body.strip_prefix('\u{feff}').unwrap_or(&body);
    if body.trim().is_empty() { return Err(PreviewStatus::Empty); }
    Ok(body.to_owned())
}

struct DocumentPreview {
    path: PathBuf,
    project: PathBuf,
    line: Option<usize>,
    layout: native::Layout,
    read: Option<std::sync::mpsc::Receiver<PreviewRead>>,
    status: PreviewStatus,
}

fn set_preview_status(h:H, s:&mut DocumentPreview, status:PreviewStatus) {
    let (text, retry, find, original) = match status {
        PreviewStatus::Loading => ("読み込み中…", false, false, false),
        PreviewStatus::Loaded => ("読み取り専用のプレビューです。元のリンクは変更しません。", false, false, true),
        PreviewStatus::Missing => ("ファイルが見つかりません。移動先を探すか、再試行してください。", true, true, false),
        PreviewStatus::Empty => ("本文が空です。", true, false, true),
        PreviewStatus::Failed => ("プレビューを表示できません（UTF-8または512 KiB以内か確認）。", true, false, true),
        PreviewStatus::Unavailable => ("読み込めません。保存先とWindowsの読み取り権限を確認し、再試行してください。", true, false, false),
    };
    s.status = status;
    set(h,670,text);
    unsafe {
        for (id,on) in [(680,retry),(682,find),(687,original)] {
            EnableWindow(GetDlgItem(h,id),on as i32);
        }
    }
}

fn begin_preview_read(h:H, state:&mut DocumentPreview) {
    set(h,673,&state.path.display().to_string());
    unsafe { SetWindowTextW(h,wide(&format!("{} — KAGARI",
        state.path.file_name().unwrap_or_default().to_string_lossy())).as_ptr()); }
    set(h,120,"");
    msg(h,672,0x184,0,0); // LB_RESETCONTENT: don't keep a previous table of contents.
    msg(h,672,0x194,0,0); // LB_SETHORIZONTALEXTENT
    set_preview_status(h,state,PreviewStatus::Loading);
    let path=state.path.clone();
    let (tx,rx)=std::sync::mpsc::channel();
    if unsafe { SetTimer(h,1,80,0) } == 0 {
        state.read=None;
        set_preview_status(h,state,PreviewStatus::Unavailable);
        return;
    }
    state.read=Some(rx);
    if std::thread::Builder::new().spawn(move || { let _ = tx.send(read_preview(&path)); }).is_err() {
        unsafe { KillTimer(h,1); }
        state.read=None;
        set_preview_status(h,state,PreviewStatus::Unavailable);
    }
    // The worker only sends bytes. It cannot paint a closed or replaced dialog.
}

fn finish_preview_read(h:H, state:&mut DocumentPreview, result:PreviewRead) {
    let status = match result {
        Ok(body) => {
            let view=markdown_preview::Preview::document(&body,native::document_width(h,120));
            view.show(h,120);
            if unsafe { GetWindowTextLengthW(GetDlgItem(h,120)) } == 0 {
                PreviewStatus::Failed
            } else {
                view.populate_contents(h);
                if let Some(line)=state.line.filter(|n|*n>0) {
                    let mut start=0;
                    for (i,text) in body.lines().enumerate(){
                        let end=start+text.encode_utf16().count() as i32;
                        if i==line-1 {markdown_preview::Preview::select_source_line(h,120,&body,start,end);break;}
                        start=end+1;
                    }
                }
                PreviewStatus::Loaded
            }
        }
        Err(status)=>status,
    };
    set_preview_status(h,state,status);
}

extern "system" fn preview(h: H, m: u32, w: usize, l: isize) -> isize {
    if m == 0x110 {
        let state = unsafe { &mut *(l as *mut DocumentPreview) };
        state.layout = native::Layout::capture(h);
        unsafe { SetWindowLongPtrW(h,-21,l); }
        begin_preview_read(h,state);
        return 1;
    }
    if m == 0x113 && w == 1 {
        let state = unsafe { &mut *(GetWindowLongPtrW(h,-21) as *mut DocumentPreview) };
        let Some(receive)=state.read.as_ref() else { return 1; };
        let result=match receive.try_recv() {
            Ok(result)=>result,
            Err(std::sync::mpsc::TryRecvError::Empty)=>return 1,
            Err(_)=>Err(PreviewStatus::Unavailable),
        };
        unsafe { KillTimer(h,1); }
        state.read=None;
        finish_preview_read(h,state,result);
        #[cfg(test)]
        if let Some(action) = TEST_PREVIEW.with(|cb| cb.borrow_mut().take()) { action(h); }
        return 1;
    }
    if m == 0x111 && matches!(w,680|682|687) {
        let state = unsafe { &mut *(GetWindowLongPtrW(h,-21) as *mut DocumentPreview) };
        match w {
            680 if state.status != PreviewStatus::Loading => begin_preview_read(h,state),
            682 if state.status == PreviewStatus::Missing => {
                let (path,project)=(state.path.clone(),state.project.clone());
                if let Ok(project)=project.canonicalize() {
                    let scope=reference_scope(&project).to_owned();
                    if let Some(chosen)=select_candidate(h,scope,project,&path.to_string_lossy()) {
                        state.path=chosen;
                        state.line=None;
                        begin_preview_read(h,state);
                    }
                } else { notice(h,"現在のプロジェクトを確認できません。"); }
            }
            687 if matches!(state.status,PreviewStatus::Loaded|PreviewStatus::Empty|PreviewStatus::Failed) => {
                match current_preview_path(&state.path) {
                    Ok(file) => {
                        let null=std::ptr::null();
                        if unsafe { ShellExecuteW(h,wide("open").as_ptr(),wide(&file.to_string_lossy()).as_ptr(),null,null,1) } <= 32 {
                            notice(h,"既定のアプリで原本を開けませんでした。");
                        }
                    }
                    Err(status)=>{
                        set(h,120,"");
                        msg(h,672,0x184,0,0);
                        set_preview_status(h,state,status);
                    },
                }
            }
            _=>{},
        }
        return 1;
    }
    if m==0x111 && w&65535==672 && w>>16==1 {
        let index=msg(h,672,0x188,0,0); // LB_GETCURSEL
        if index<0 {return 1;}
        let pos=msg(h,672,0x199,index as usize,0); // LB_GETITEMDATA
        if pos>=0 {
            msg(h,120,0xb1,pos as usize,pos);
            msg(h,120,0xb7,0,0);
            let line=msg(h,120,0x436,0,pos);
            let first=msg(h,120,0xce,0,0);
            msg(h,120,0xb6,0,line-first);
        }
        return 1;
    }
    if matches!(m,5|0x24) {
        let ptr = unsafe {GetWindowLongPtrW(h,-21)} as *const DocumentPreview;
        if let Some(state) = unsafe {ptr.as_ref()} {
            if m==5 {state.layout.resize_task(h,true);} else {state.layout.minimum(l);}
        }
    }
    if m == 0x10 || m == 0x111 && w & 65535 == 2 {
        unsafe {
            EndDialog(h, 0);
        }
        return 1;
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moved_link_picker_opens_selected_file_and_preserves_scroll() {
        let root = std::env::temp_dir().join(format!("kagari-b7-{}", TaskId::default().0));
        let project = root.join(".company").join("project");
        for (dir, body) in [("first", "資料その一"), ("second", "資料その二")] {
            fs::create_dir_all(project.join(dir)).unwrap();
            fs::write(project.join(dir).join("report.md"), body).unwrap();
        }
        let sibling = root.join(".company").join("inventory").join("docs");
        fs::create_dir_all(&sibling).unwrap();
        fs::write(sibling.join("設計.md"), "在庫の設計").unwrap();
        let task = Task { project: project.display().to_string(), ..Default::default() };
        let missing = "old/report.md";
        assert!(matches!(resolve(&task, missing), Err(LinkError::Missing { .. })));
        fs::write(root.join("report.md"), "範囲外").unwrap();
        for target in [root.join("report.md"), root.join("absent/report.md")] {
            assert!(matches!(resolve(&task, target.to_str().unwrap()), Err(LinkError::Outside)));
        }
        assert_eq!(resolve(&task, "first/report.md").unwrap(), project.join("first/report.md").canonicalize().unwrap());
        thread_local! { static CHECK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }
        extern "system" fn exercise(h:H, m:u32, _:usize, l:isize) -> isize {
            if m != 0x110 { return 0; }
            let task = unsafe { &*(l as *const Task) };
            set(h,414,&"依頼の長い回答\r\n".repeat(200));
            msg(h,414,0xb6,0,60);
            let offset = || {
                let mut point = [0i32; 2];
                msg(h,414,0x4dd,0,point.as_mut_ptr() as isize);
                point
            };
            let before = offset();
            TEST_CANDIDATES.with(|cb| *cb.borrow_mut() = Some(|dialog| {
                let two = msg(dialog,676,0x18b,0,0)==2 && get(dialog,675).contains("移動候補 2 件");
                CHECK.with(|ok| ok.set(two));
                msg(dialog,676,0x186,1,0);
                unsafe { SendMessageW(dialog,0x111,(1<<16)|676,0); }
                eprintln!("rows={two}, chosen={:?}",get(dialog,677));
                CHECK.with(|ok| ok.set(ok.get() && get(dialog,677).ends_with(r"second\report.md")));
                unsafe { SendMessageW(dialog,0x111,1,0); }
                if !two { unsafe { EndDialog(dialog,0); } }
            }));
            TEST_PREVIEW.with(|cb| *cb.borrow_mut() = Some(|dialog| {
                CHECK.with(|ok| ok.set(ok.get() && get(dialog,120).contains("資料その二")));
                unsafe { EndDialog(dialog,0); }
            }));
            let mut event: LinkEvent = unsafe { std::mem::zeroed() };
            event.id=414;
            event.code=0x70b;
            event.message=0x202;
            click(h,&event as *const _ as isize,task,&[(0,8,"old/report.md".into())]);
            let shown = TEST_PREVIEW.with(|cb| cb.borrow().is_none());
            eprintln!("shown={shown}, verified={}, before={before:?}, after={:?}",CHECK.with(|ok|ok.get()),offset());
            let passed = CHECK.with(|ok| ok.get()) && shown && before[1]>0 && offset()==before;
            TEST_CANDIDATES.with(|cb| *cb.borrow_mut() = Some(|dialog| {
                CHECK.with(|ok| ok.set(msg(dialog,676,0x18b,0,0)==0 && get(dialog,675).contains("候補は見つかりません")));
                unsafe { EndDialog(dialog,0); }
            }));
            click(h,&event as *const _ as isize,task,&[(0,8,"absent.md".into())]);
            let no_candidates = CHECK.with(|ok| ok.get()) && offset()==before;
            TEST_CANDIDATES.with(|cb| *cb.borrow_mut() = Some(|dialog| {
                let one = msg(dialog,676,0x18b,0,0)==1;
                let unselected = msg(dialog,676,0x188,0,0)==-1
                    && unsafe { IsWindowEnabled(GetDlgItem(dialog,1)) }==0;
                let size=msg(dialog,676,0x18a,0,0);
                let label=if size>0 {
                    let mut label=vec![0u16; size as usize+1];
                    let n=msg(dialog,676,0x189,0,label.as_mut_ptr() as isize);
                    String::from_utf16_lossy(&label[..n.max(0) as usize])
                } else { String::new() };
                CHECK.with(|ok| ok.set(one && unselected && label.contains("別のフォルダー")
                    && label.contains(r"inventory\docs\設計.md")));
                unsafe { SendMessageW(dialog,0x111,2,0); }
            }));
            TEST_PREVIEW.with(|cb| *cb.borrow_mut() = Some(|dialog| {
                CHECK.with(|ok| ok.set(false));
                unsafe { EndDialog(dialog,0); }
            }));
            let old_link = vec![(0,8,"old/設計.md".to_owned())];
            click(h,&event as *const _ as isize,task,&old_link);
            let no_preview = TEST_PREVIEW.with(|cb| cb.borrow_mut().take().is_some());
            unsafe { EndDialog(h,(passed && no_candidates && CHECK.with(|ok| ok.get())
                && no_preview && offset()==before && old_link[0].2=="old/設計.md") as isize); }
            1
        }
        native::controls();
        let outcome = unsafe {
            LoadLibraryW(wide("Msftedit.dll").as_ptr());
            DialogBoxParamW(GetModuleHandleW(std::ptr::null()),300 as Ptr,0,exercise,&task as *const _ as isize)
        };
        fs::remove_dir_all(root).unwrap();
        assert_eq!(outcome,1);
    }
    #[test]
    fn preview_reads_current_file_and_distinguishes_failures() {
        let root = std::env::temp_dir().join(format!("kagari-ux03-{}", TaskId::default().0));
        fs::create_dir_all(&root).unwrap();
        let root = root.canonicalize().unwrap();
        let file = root.join("設計.md");
        assert!(matches!(read_preview(&file),Err(PreviewStatus::Missing)));
        fs::write(&file, "\u{feff}  \r\n").unwrap();
        assert!(matches!(read_preview(&file),Err(PreviewStatus::Empty)));
        fs::write(&file,[0xff]).unwrap();
        assert!(matches!(read_preview(&file),Err(PreviewStatus::Failed)));
        fs::write(&file,vec![b'A';512*1024+1]).unwrap();
        assert!(matches!(read_preview(&file),Err(PreviewStatus::Failed)));
        fs::write(&file,"\u{feff}最新版").unwrap();
        assert!(matches!(read_preview(&file),Ok(body) if body=="最新版"));
        fs::remove_file(&file).unwrap();
        fs::create_dir(&file).unwrap();
        assert!(matches!(read_preview(&file),Err(PreviewStatus::Unavailable)));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn manual_choice_stays_in_scope_and_requires_markdown() {
        let root = std::env::temp_dir().join(format!("kagari-ux03-{}", TaskId::default().0));
        let project=root.join("project");
        fs::create_dir_all(&project).unwrap();
        let scope=project.canonicalize().unwrap();
        let valid=scope.join("設計.Markdown");
        let outside=root.join("設計.md");
        let invalid=scope.join("設計.txt");
        for file in [&valid,&outside,&invalid] { fs::write(file,"text").unwrap(); }
        assert_eq!(chosen_markdown(&scope,&valid).unwrap(),valid);
        assert!(chosen_markdown(&scope,&outside).is_err());
        assert!(chosen_markdown(&scope,&invalid).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires a dedicated Windows fixture supplied via KAGARI_CHROMARCH_REGRESSION_ROOT"]
    fn chromarch_external_report_resolves_and_previews_only_for_the_registered_project() {
        let bundle = PathBuf::from(std::env::var_os("KAGARI_CHROMARCH_REGRESSION_ROOT").expect("fixture root"));
        assert!(bundle.file_name().is_some_and(|n| n.to_string_lossy().starts_with("CHROMARCH-KAGARI-Regression-")));
        let test_project = bundle.join("fixtures").join(".company").join(r"dots\game_creator\TurfWars");
        let other_project = bundle.join("fixtures").join(".company").join("TestOther");
        let permitted = bundle.join("QUEUE-ALL-CITIES-KAGARI-TEST.md");
        let wrong_name = bundle.join("unrelated.md");
        let nested = bundle.join("nested").join("QUEUE-ALL-CITIES-KAGARI-TEST.md");
        let expected = "# CHROMARCH fixture\n\nOnly synthetic content.\n";
        let task = Task {project:test_project.to_string_lossy().into_owned(),..Default::default()};
        let other = Task {project:other_project.to_string_lossy().into_owned(),..Default::default()};
        let approved = resolve(&task, permitted.to_str().unwrap()).expect("approved external reply link");
        assert_eq!(approved, permitted.canonicalize().unwrap());
        assert!(matches!(read_preview(&approved),Ok(body) if body==expected));
        assert!(external_task_doc(&task.project,&approved));
        // The WPF task-document command calls doc_path rather than the reply-link resolver.
        assert_eq!(crate::doc_path(&task.project, permitted.to_str().unwrap()).unwrap(), permitted);
        assert!(crate::doc_path(&other.project, permitted.to_str().unwrap()).is_err());
        assert!(crate::doc_path(&task.project, wrong_name.to_str().unwrap()).is_err());
        assert!(crate::doc_path(&task.project, nested.to_str().unwrap()).is_err());
        assert!(matches!(resolve(&other, permitted.to_str().unwrap()),Err(LinkError::Outside)));
        assert!(matches!(resolve(&task, wrong_name.to_str().unwrap()),Err(LinkError::Outside)));
        assert!(matches!(resolve(&task, nested.to_str().unwrap()),Err(LinkError::Outside)));
        // Exercise the native dialog with synthetic content, without starting the main KAGARI process.
        struct Scenario { task: Task, target: String }
        thread_local! { static PREVIEW_OK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }
        extern "system" fn exercise(h: H, message: u32, _: usize, data: isize) -> isize {
            if message != 0x110 { return 0; }
            let scenario = unsafe { &*(data as *const Scenario) };
            PREVIEW_OK.with(|ok| ok.set(false));
            TEST_PREVIEW.with(|cb| *cb.borrow_mut() = Some(|dialog| {
                PREVIEW_OK.with(|ok| ok.set(
                    get(dialog, 120).contains("Only synthetic content.")
                    && get(dialog, 673).ends_with("QUEUE-ALL-CITIES-KAGARI-TEST.md")
                    && get(dialog, 670).contains("読み取り専用")
                    && unsafe { IsWindowEnabled(GetDlgItem(dialog, 687)) } != 0
                ));
                unsafe { EndDialog(dialog, 0); }
            }));
            let mut event: LinkEvent = unsafe { std::mem::zeroed() };
            event.id = 414;
            event.code = 0x70b;
            event.message = 0x202;
            let handled = click(h, &event as *const _ as isize, &scenario.task, &[(0, 1, scenario.target.clone())]);
            let callback_ran = TEST_PREVIEW.with(|cb| cb.borrow_mut().take().is_none());
            unsafe { EndDialog(h, (handled == 1 && callback_ran && PREVIEW_OK.with(|ok| ok.get())) as isize); }
            1
        }
        let scenario = Scenario { task, target: permitted.to_string_lossy().into_owned() };
        native::controls();
        let outcome = unsafe {
            LoadLibraryW(wide("Msftedit.dll").as_ptr());
            DialogBoxParamW(GetModuleHandleW(std::ptr::null()), 300 as Ptr, 0, exercise, &scenario as *const _ as isize)
        };
        assert_eq!(outcome, 1, "external link should show the native read-only preview");
    }
    #[test]
    fn external_reports_must_be_direct_children_of_a_bundle_on_the_project_drive() {
        let drive=Path::new(r"D:\");
        let file="QUEUE-ALL-CITIES-Q302-Q324-20261118.md";
        let bundle=drive.join("CHROMARCH-Shibuya-LocalBundle-20261117");
        assert!(chromarch_report(drive,&bundle.join(file)));
        assert!(!chromarch_report(drive,&bundle.join("nested").join(file)));
        assert!(!chromarch_report(drive,&bundle.join("unrelated.md")));
        assert!(!chromarch_report(drive,&drive.join("other").join(file)));
        assert!(!chromarch_report(Path::new(r"C:\"),&bundle.join(file)));
    }
    #[test]
    fn label_is_outside_the_clickable_drive_path() {
        let path = r"D:\.company\KasaneFactoryOS\ロードマップ_5年_月別タスク_20261121.md";
        for label in ["全文：", "全文： ", "全文:", "全文: "] {
            let input = format!("{label}{path}");
            let mut matches = Vec::new();
            links(&input, |start, _, target| {
                matches.push((start, target.to_owned()))
            });
            assert_eq!(
                matches,
                vec![(label.encode_utf16().count() as i32, path.to_owned())]
            );
        }
    }
    #[test]
    fn detects_the_same_japanese_document_in_both_reply_formats() {
        let text = r"`D:\.company\KasaneFactoryOS\月別タスク.md`
リンク：[月別タスク.md](KasaneFactoryOS/月別タスク.md)";
        let mut targets = Vec::new();
        links(text, |_, _, path| targets.push(path.to_owned()));
        assert_eq!(
            targets,
            [
                r"D:\.company\KasaneFactoryOS\月別タスク.md",
                "KasaneFactoryOS/月別タスク.md"
            ]
        );
    }
}

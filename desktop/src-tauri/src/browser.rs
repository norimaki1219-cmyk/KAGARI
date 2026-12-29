//! KAGARI の中で使うブラウザ。メモリを増やさないための決まり：
//! ・KAGARI の画面と同じ WebView2 の環境を使う（ブラウザ本体・GPU・通信のプロセスを増やさない。増えるのはページの描画だけ）
//! ・ページは1枚だけ。新しい窓・タブを求められたら、同じ1枚で開く
//! ・開くまで何も作らない。ブラウザの画面を離れても、続きから使えるように残す。隠れているあいだは止め、離れているあいだは音も消す
//! ここで開くページは Tauri を通さずに作るので、KAGARI の命令（invoke）は届かない。
use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Url, WebviewWindow};
use webview2_com::{
    take_pwstr, CreateCoreWebView2ControllerCompletedHandler, DocumentTitleChangedEventHandler, HistoryChangedEventHandler,
    Microsoft::Web::WebView2::Win32::*, NavigationCompletedEventHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, ProcessFailedEventHandler, TrySuspendCompletedHandler,
};
use windows::{
    core::{w, Interface, BOOL, HSTRING, PWSTR},
    Win32::{
        Foundation::{HWND, RECT},
        UI::WindowsAndMessaging::*,
    },
};

struct View {
    host: HWND,
    controller: ICoreWebView2Controller,
    web: ICoreWebView2,
}
// WebView2 の物は作ったスレッド（画面のスレッド）でしか触れないので、そのスレッドに置く。
thread_local! {
    static VIEW: RefCell<Option<View>> = const { RefCell::new(None) };
    // 作っている途中に閉じた・開き直したことを見分ける番号
    static TURN: Cell<u64> = const { Cell::new(0) };
    static PLACE: Cell<Option<[i32; 4]>> = const { Cell::new(None) };
    // ブラウザの画面を離れているか
    static AWAY: Cell<bool> = const { Cell::new(false) };
}

/// 入力された文字を、開いてよいアドレスにする。http・https だけ。KAGARI 自身の画面のアドレスは開かない。
pub fn address(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() || text.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("アドレスを入力してください（例：example.com）".into());
    }
    let local = ["localhost", "127.0.0.1"]
        .iter()
        .any(|h| text.strip_prefix(h).is_some_and(|r| r.is_empty() || r.starts_with([':', '/'])));
    let full = if text.contains("://") {
        text.to_owned()
    } else if local {
        format!("http://{text}")
    } else {
        format!("https://{text}")
    };
    let url = Url::parse(&full).map_err(|_| "アドレスの形を確認してください")?;
    if allowed(&url) {
        Ok(url.into())
    } else {
        Err("開けるのは http・https のページだけです".into())
    }
}
fn allowed(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url
            .host_str()
            .is_some_and(|h| !["tauri.localhost", "ipc.localhost"].contains(&h.trim_end_matches('.')))
}
fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("メイン画面から操作してください".into())
    }
}
fn read(get: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut value = PWSTR::null();
    match get(&mut value) {
        Ok(()) => take_pwstr(value),
        Err(_) => String::new(),
    }
}
fn report(app: &AppHandle, web: &ICoreWebView2, loading: Option<bool>) {
    let (mut back, mut forward) = (BOOL::default(), BOOL::default());
    let (url, title) = unsafe {
        let _ = web.CanGoBack(&mut back);
        let _ = web.CanGoForward(&mut forward);
        (read(|p| web.Source(p)), read(|p| web.DocumentTitle(p)))
    };
    let _ = app.emit(
        "browser-state",
        serde_json::json!({"url":url,"title":title,"back":back.as_bool(),"forward":forward.as_bool(),"loading":loading}),
    );
}
fn fail(app: &AppHandle, text: &str) {
    let _ = app.emit("browser-state", serde_json::json!({ "error": text }));
}
/// ページを作れなかった（gone：残っているページは無い）
fn not_made(app: &AppHandle, text: &str) {
    let _ = app.emit("browser-state", serde_json::json!({ "error": text, "gone": true }));
}
/// 破棄する。画面のスレッドで呼ぶ。
pub fn release() {
    TURN.set(TURN.get() + 1);
    PLACE.set(None);
    // Close の途中で呼び戻されても二重に借りないよう、先に取り出す
    let view = VIEW.take();
    if let Some(v) = view {
        unsafe {
            let _ = v.controller.Close();
            let _ = DestroyWindow(v.host);
        }
    }
}
/// 隠れているあいだはページを止め、メモリを返させる
fn rest(web: &ICoreWebView2) {
    if let Ok(web) = web.cast::<ICoreWebView2_3>() {
        let _ = unsafe { web.TrySuspend(&TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(())))) };
    }
}
fn arrange() {
    let Some((host, controller, web)) =
        VIEW.with_borrow(|v| v.as_ref().map(|v| (v.host, v.controller.clone(), v.web.clone())))
    else {
        return;
    };
    unsafe {
        if let Ok(web) = web.cast::<ICoreWebView2_8>() {
            let _ = web.SetIsMuted(AWAY.get());
        }
        if let Some([x, y, w, h]) = PLACE.get() {
            if let Ok(web) = web.cast::<ICoreWebView2_3>() {
                let _ = web.Resume();
            }
            let _ = SetWindowPos(host, Some(HWND_TOP), x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            let _ = controller.SetBounds(RECT { left: 0, top: 0, right: w, bottom: h });
            let _ = controller.SetIsVisible(true);
        } else {
            let _ = controller.SetIsVisible(false);
            let _ = ShowWindow(host, SW_HIDE);
            rest(&web);
        }
    }
}
unsafe fn prepare(app: &AppHandle, web: &ICoreWebView2) -> windows::core::Result<()> {
    let settings = web.Settings()?;
    settings.SetAreHostObjectsAllowed(false)?;
    settings.SetIsWebMessageEnabled(false)?;
    settings.SetAreDevToolsEnabled(false)?;
    settings.SetIsStatusBarEnabled(false)?;
    if let Ok(s) = settings.cast::<ICoreWebView2Settings4>() {
        s.SetIsPasswordAutosaveEnabled(false)?;
        s.SetIsGeneralAutofillEnabled(false)?;
    }
    let mut token = 0;
    let a = app.clone();
    web.add_NavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |web, args| {
            if let (Some(web), Some(args)) = (web, args) {
                let uri = read(|p| args.Uri(p));
                if uri != "about:blank" && !Url::parse(&uri).is_ok_and(|u| allowed(&u)) {
                    args.SetCancel(true)?;
                    fail(&a, "開けるのは http・https のページだけです");
                } else {
                    report(&a, &web, Some(true));
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    let a = app.clone();
    web.add_NavigationCompleted(
        &NavigationCompletedEventHandler::create(Box::new(move |web, _| {
            if let Some(web) = web {
                report(&a, &web, Some(false));
                // 読み込みの途中で離れたページは、読み終えたところで止める
                if AWAY.get() {
                    rest(&web);
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    let a = app.clone();
    web.add_HistoryChanged(
        &HistoryChangedEventHandler::create(Box::new(move |web, _| {
            if let Some(web) = web {
                report(&a, &web, None);
            }
            Ok(())
        })),
        &mut token,
    )?;
    let a = app.clone();
    web.add_DocumentTitleChanged(
        &DocumentTitleChangedEventHandler::create(Box::new(move |web, _| {
            if let Some(web) = web {
                report(&a, &web, None);
            }
            Ok(())
        })),
        &mut token,
    )?;
    web.add_NewWindowRequested(
        &NewWindowRequestedEventHandler::create(Box::new(move |web, args| {
            if let (Some(web), Some(args)) = (web, args) {
                args.SetHandled(true)?;
                // 押して開いた物だけ。勝手に出る窓は開かない
                let mut asked = BOOL::default();
                args.IsUserInitiated(&mut asked)?;
                let uri = read(|p| args.Uri(p));
                if asked.as_bool() && Url::parse(&uri).is_ok_and(|u| allowed(&u)) {
                    web.Navigate(&HSTRING::from(uri))?;
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    let a = app.clone();
    web.add_ProcessFailed(
        &ProcessFailedEventHandler::create(Box::new(move |_, _| {
            fail(&a, "ページが止まりました。「再読み込み」を押してください");
            Ok(())
        })),
        &mut token,
    )?;
    Ok(())
}
fn start(app: AppHandle, parent: HWND, environment: ICoreWebView2Environment, url: String) {
    let existing = VIEW.with_borrow(|v| v.as_ref().map(|v| v.web.clone()));
    if let Some(web) = existing {
        if unsafe { web.Navigate(&HSTRING::from(url)) }.is_err() {
            fail(&app, "ページを開けませんでした");
        }
        return;
    }
    let turn = TURN.get() + 1;
    TURN.set(turn);
    let made = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("STATIC"),
            None,
            WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0,
            0,
            1,
            1,
            Some(parent),
            None,
            None,
            None,
        )
    };
    let Ok(host) = made else {
        not_made(&app, "ブラウザの置き場所を作れませんでした");
        return;
    };
    let a = app.clone();
    let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |code, controller| {
        let ready = code.and_then(|_| controller.ok_or_else(windows::core::Error::empty));
        if TURN.get() != turn {
            // 待っているあいだに閉じたか、別のアドレスを開いた。作った物は捨てる
            if let Ok(c) = ready {
                let _ = unsafe { c.Close() };
            }
            let _ = unsafe { DestroyWindow(host) };
            return Ok(());
        }
        let done = ready.and_then(|controller| unsafe {
            let web = controller.CoreWebView2()?;
            prepare(&a, &web)?;
            VIEW.set(Some(View { host, controller: controller.clone(), web: web.clone() }));
            arrange();
            web.Navigate(&HSTRING::from(url))?;
            if !AWAY.get() {
                let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            Ok(())
        });
        if done.is_err() {
            if VIEW.with_borrow(Option::is_some) {
                release();
            } else {
                let _ = unsafe { DestroyWindow(host) };
            }
            not_made(&a, "ブラウザを開けませんでした");
        }
        Ok(())
    }));
    if unsafe { environment.CreateCoreWebView2Controller(host, &handler) }.is_err() {
        let _ = unsafe { DestroyWindow(host) };
        not_made(&app, "ブラウザを開けませんでした");
    }
}

#[tauri::command]
pub fn browser_open(app: AppHandle, window: WebviewWindow, url: String) -> Result<String, String> {
    main_only(&window)?;
    let url = address(&url)?;
    let (next, parent) = (url.clone(), window.hwnd().map_err(|e| e.to_string())?.0 as isize);
    window
        .with_webview(move |main| start(app, HWND(parent as *mut _), main.environment(), next))
        .map_err(|e| e.to_string())?;
    Ok(url)
}
/// ページを出す場所（画面の点）。None は隠す。
#[tauri::command]
pub fn browser_bounds(window: WebviewWindow, rect: Option<[i32; 4]>) -> Result<(), String> {
    main_only(&window)?;
    let rect = rect.map(|[x, y, w, h]| [x, y, w.max(1), h.max(1)]);
    window
        .run_on_main_thread(move || {
            let returned = rect.is_some() && AWAY.replace(false);
            if PLACE.replace(rect) != rect {
                arrange();
            }
            // 戻ったら、すぐ続きを操作できるようにする
            if returned {
                if let Some(c) = VIEW.with_borrow(|v| v.as_ref().map(|v| v.controller.clone())) {
                    let _ = unsafe { c.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) };
                }
            }
        })
        .map_err(|e| e.to_string())
}
/// ブラウザの画面を離れる。ページは残し、隠して止める。
#[tauri::command]
pub fn browser_leave(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    window
        .run_on_main_thread(|| {
            AWAY.set(true);
            PLACE.set(None);
            arrange();
        })
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn browser_act(window: WebviewWindow, action: String) -> Result<(), String> {
    main_only(&window)?;
    if !["back", "forward", "reload"].contains(&action.as_str()) {
        return Err("操作が不明です".into());
    }
    window
        .run_on_main_thread(move || {
            if let Some(web) = VIEW.with_borrow(|v| v.as_ref().map(|v| v.web.clone())) {
                let _ = unsafe {
                    match action.as_str() {
                        "back" => web.GoBack(),
                        "forward" => web.GoForward(),
                        _ => web.Reload(),
                    }
                };
            }
        })
        .map_err(|e| e.to_string())
}
#[tauri::command]
pub fn browser_close(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    window.run_on_main_thread(release).map_err(|e| e.to_string())
}
/// いつものブラウザで開く。
#[tauri::command]
pub fn browser_outside(window: WebviewWindow, url: String) -> Result<(), String> {
    main_only(&window)?;
    let url = address(&url)?;
    // 検証用：ブラウザを開く代わりに、保存フォルダーへ開く先を書き出す。
    if std::env::var_os("KAGARI_OPEN_FIXTURE").is_some() {
        return std::fs::write(super::home()?.join("opened-url.txt"), &url).map_err(|e| e.to_string());
    }
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windowsの場所が不明です")?);
    std::process::Command::new(system.join("System32/rundll32.exe"))
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
#[cfg(test)]
mod tests {
    use super::address;
    #[test]
    fn completes_short_addresses() {
        assert_eq!(address(" example.com ").unwrap(), "https://example.com/");
        assert_eq!(address("localhost:3000/a").unwrap(), "http://localhost:3000/a");
        assert_eq!(address("localhost.example.com").unwrap(), "https://localhost.example.com/");
        assert_eq!(address("https://example.com/?a=b#c").unwrap(), "https://example.com/?a=b#c");
    }
    #[test]
    fn opens_web_pages_only() {
        for bad in [
            "", "二つ の語", "file:///C:/Windows/win.ini", "javascript://example.com/%0aalert(1)", "ms-settings://x",
            "http://tauri.localhost/", "https://TAURI.localhost./", "http://ipc.localhost/workspace",
        ] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }
}

// Making sure the window really shows the system, and picking it up again when it does not.
//
// After an update the window could stay white: it opened the copy of the system's page it had kept from the version before, and that
// page asked for script files the new version no longer has. The server no longer lets the page be kept like that
// (src/platform/web-app.ts); this is the window's half:
//   · when the server on this PC is a build the window has not opened before, it first drops what WebView2 kept of the old one: its
//     disk cache, the page's own caches and any service worker. Never cookies or the page's storage: the login, the till's sales
//     waiting to go and this PC's printer settings live there,
//   · every time the system's page loads, the page has to say its screen opened (`page_ready`, web/src/app/opened.ts) within 30
//     seconds. When it does not, the window drops the kept copies and opens the system again; when that does not help either, it shows
//     a plain screen with «حاول تاني» instead of a white one,
//   · an error page (the server went away for a moment, as it does while it updates) goes back to the waiting screen, which moves on
//     by itself the moment the server answers again,
//   · WebView2's page process dying, or hanging for half a minute, opens the page again; the whole engine dying opens the program again,
//   · everything it sees and does goes into window.log (%LOCALAPPDATA%\com.uplinko.retailos\logs), which «افتح ملف السجل» shows.
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Url, WebviewWindow};

/// How long the system's page has to say its screen opened, from the moment it starts loading (it takes a few seconds even on a weak
/// PC, and the page shows «بيحمّل…» meanwhile).
const READY_WITHIN: Duration = Duration::from_secs(30);
/// How long a page process that stopped answering is waited for before the page is opened again.
const HUNG_FOR: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct Guard(Mutex<State>);

#[derive(Default)]
struct State {
    /// Loads of the system's page so far, and the last one whose screen said it opened.
    loads: u64,
    opened: u64,
    started: Option<Instant>,
    /// Loads in a row that did not open: the first is opened again clean, the next shows the problem screen.
    misses: u32,
    /// The server's page says when it opened (its /health names its build); an older server's page is not waited for.
    watch: bool,
    /// The waiting screen this window started on, for the problem screen.
    splash: Option<Url>,
    hung_since: Option<Instant>,
    /// Error pages in a row: three, and the problem screen is shown instead of going round.
    errors: u32,
    /// The screen the server went away from (an error page in its place): the window goes back to it, not to the home screen.
    resume: Option<String>,
    /// The address of the last load of the system, opened again when its screen did not open.
    last: Option<String>,
}

static HANDING_OVER: AtomicBool = AtomicBool::new(false);

fn state(app: &AppHandle) -> std::sync::MutexGuard<'_, State> {
    app.state::<Guard>().inner().0.lock().unwrap_or_else(|e| e.into_inner())
}

/// A JavaScript string for this address: its quotes and backslashes escaped, no line breaks.
fn js_str(s: &str) -> String {
    let mut out = String::from("'");
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '\'' => out.push_str("\\'"),
            '\n' | '\r' | '\u{2028}' | '\u{2029}' => {}
            c => out.push(c),
        }
    }
    out.push('\'');
    out
}

/// Open this screen of the system (any other address: the home screen) in place of the page on screen, leaving no step back to it.
/// A page that has not loaded yet cannot be asked: the window's own navigation is the way in then.
fn open_system(window: &WebviewWindow, url: &str) {
    let url = if is_system(url) { url } else { crate::HOME };
    if window.eval(format!("location.replace({})", js_str(url))).is_err() {
        if let Ok(u) = Url::parse(url) {
            let _ = window.navigate(u);
        }
    }
}

fn is_system(url: &str) -> bool {
    url.starts_with(crate::HOME)
}

/* ------------------------------------------------------------------------------------------------------------------------- the log */

fn data_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok()
}

pub fn log_file(app: &AppHandle) -> Option<PathBuf> {
    data_dir(app).map(|d| d.join("logs").join("window.log"))
}

/// One line in window.log; the file is turned over at half a megabyte, the one before kept as window.old.log.
pub fn log(app: &AppHandle, line: impl AsRef<str>) {
    let Some(file) = log_file(app) else { return };
    if let Some(dir) = file.parent() {
        let _ = fs::create_dir_all(dir);
        if fs::metadata(&file).map(|m| m.len() > 512 * 1024).unwrap_or(false) {
            let _ = fs::rename(&file, dir.join("window.old.log"));
        }
    }
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&file) {
        // one write per line, so two threads never mix their lines
        let _ = f.write_all(format!("{} {}\n", stamp(), line.as_ref()).as_bytes());
    }
}

/// The time now in UTC, as 2026-11-07 21:30:05Z: no date library for one line of a log.
fn stamp() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // days since 1970-01-01 to a calendar date (Howard Hinnant's civil_from_days)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/* ------------------------------------------------------------------------------------------------- handing the window to the system */

/// Is this a build of the system the window has not opened before? Then what it kept of the one before has to go first.
fn new_build(app: &AppHandle, build: &str) -> bool {
    let Some(file) = data_dir(app).map(|d| d.join("last-build.txt")) else { return false };
    let last = fs::read_to_string(&file).unwrap_or_default();
    if last.trim() == build {
        return false;
    }
    if let Some(dir) = file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(&file, build);
    true
}

/// Wait for the server on this PC, then show it: at the start, after an error page, and after «حاول تاني». A build the window has not
/// opened before goes in only after the kept copies of the old one are dropped.
pub fn hand_over(app: &AppHandle) {
    if HANDING_OVER.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let body = loop {
            if let Some(body) = crate::health() {
                break body;
            }
            std::thread::sleep(Duration::from_millis(700));
        };
        let version = crate::field(&body, "version").unwrap_or_else(|| "?".into());
        let build = crate::field(&body, "build");
        log(&app, format!("the server answered after {} s: version {version}, build {}", started.elapsed().as_secs(), build.as_deref().unwrap_or("-")));
        state(&app).watch = build.is_some();
        let Some(window) = app.get_webview_window("main") else {
            HANDING_OVER.store(false, Ordering::SeqCst);
            return;
        };
        let mut go = false;
        if let Some(b) = build.as_deref() {
            if new_build(&app, b) {
                match drop_kept(&window) {
                    Ok(()) => log(&app, "a build this window had not opened: what it kept of the old one is dropped"),
                    Err(e) => log(&app, format!("a build this window had not opened: could not drop the old copies ({e})")),
                }
                go = true;
            }
        }
        // back to the screen the server went away from, if that is how this began; else the home screen
        let target = state(&app).resume.take().unwrap_or_else(|| crate::HOME.to_string());
        // the first hand-over can come before the waiting screen has even loaded, so it is checked again a little later
        for wait in [0u64, 2, 5] {
            std::thread::sleep(Duration::from_secs(wait));
            let on_system = window.url().map(|u| is_system(u.as_str())).unwrap_or(false);
            if go || !on_system {
                open_system(&window, &target);
            }
            go = false;
        }
        HANDING_OVER.store(false, Ordering::SeqCst);
    });
}

/// The window's own waiting screen, served from inside the program: remembered from its first load, for the problem screen.
fn note_splash(app: &AppHandle, url: &str) {
    if url.contains("tauri.localhost") || url.starts_with("tauri:") {
        let mut s = state(app);
        if s.splash.is_none() {
            s.splash = Url::parse(url).ok().map(|mut u| {
                u.set_query(None);
                u
            });
        }
    }
}

/// The waiting screen's address: the one seen, else where the program serves it on Windows.
fn splash(app: &AppHandle) -> Option<Url> {
    state(app).splash.clone().or_else(|| Url::parse("http://tauri.localhost/index.html").ok())
}

/// Back to the waiting screen, which moves on to the system by itself once it answers again.
fn back_to_waiting(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let (Some(window), Some(url)) = (app.get_webview_window("main"), splash(&app)) {
            let _ = window.navigate(url);
        }
        std::thread::sleep(Duration::from_secs(3));
        hand_over(&app);
    });
}

/// The plain screen with «حاول تاني», instead of a white one.
fn show_problem(app: &AppHandle) {
    if let (Some(window), Some(mut url)) = (app.get_webview_window("main"), splash(app)) {
        url.set_query(Some("problem=1"));
        let _ = window.navigate(url);
    }
}

/* ---------------------------------------------------------------------------------------------- did the screen open? (each load) */

/// A page started loading in the main window (or an error page did, in its place).
fn on_load(app: &AppHandle, url: &str, error_page: bool) {
    if !is_system(url) {
        note_splash(app, url);
        return;
    }
    if error_page {
        let errors = {
            let mut s = state(app);
            s.errors += 1;
            if s.errors >= 3 {
                s.errors = 0;
                3
            } else {
                s.errors
            }
        };
        if errors >= 3 {
            log(app, format!("an error page instead of {url}, the third in a row: the problem screen is shown"));
            show_problem(app);
        } else {
            log(app, format!("an error page instead of {url}: back to the waiting screen"));
            state(app).resume = Some(url.to_string());
            back_to_waiting(app);
        }
        return;
    }
    let mut s = state(app);
    s.errors = 0;
    s.last = Some(url.to_string());
    s.loads += 1;
    s.started = Some(Instant::now());
    s.hung_since = None;
    if !s.watch {
        return;
    }
    let load = s.loads;
    drop(s);
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(READY_WITHIN);
        check(&app, load);
    });
}

fn check(app: &AppHandle, load: u64) {
    let (misses, last) = {
        let mut s = state(app);
        if s.loads != load || s.opened >= load {
            return; // it opened, or another load has started since
        }
        s.misses += 1;
        let m = s.misses;
        if m >= 2 {
            s.misses = 0;
        }
        (m, s.last.clone().unwrap_or_else(|| crate::HOME.to_string()))
    };
    if crate::health().is_none() {
        log(app, "the screen did not open and the server is not answering: back to the waiting screen");
        back_to_waiting(app);
        return;
    }
    let Some(window) = app.get_webview_window("main") else { return };
    if misses == 1 {
        let why = drop_kept(&window).err().map(|e| format!(" (could not drop them: {e})")).unwrap_or_default();
        log(app, format!("the screen did not open in {} s: kept copies dropped, {last} opened again{why}", READY_WITHIN.as_secs()));
        open_system(&window, &last);
    } else {
        log(app, "the screen did not open again: the problem screen is shown");
        show_problem(app);
    }
}

/// The system's page says its screen opened (web/src/app/opened.ts).
#[tauri::command]
pub async fn page_ready(window: WebviewWindow, build: Option<String>, path: Option<String>) -> Result<(), String> {
    if window.label() != "main" {
        return Ok(());
    }
    let app = window.app_handle();
    let ms = {
        let mut s = state(app);
        if s.opened == s.loads {
            return Ok(()); // said already for this load (a question asked after the first screen)
        }
        s.opened = s.loads;
        s.misses = 0;
        s.started.map(|t| t.elapsed().as_millis()).unwrap_or(0)
    };
    log(app, format!("the screen opened in {ms} ms: {} (build {})", path.as_deref().unwrap_or("?"), build.as_deref().unwrap_or("-")));
    Ok(())
}

/// «حاول تاني» on the problem screen: the kept copies go, and the system opens again (the problem screen comes back after one more
/// try that does not open).
#[tauri::command]
pub async fn retry_open(window: WebviewWindow) -> Result<(), String> {
    let app = window.app_handle().clone();
    log(&app, "«حاول تاني» pressed");
    state(&app).misses = 1;
    std::thread::spawn(move || {
        if let Err(e) = drop_kept(&window) {
            log(&app, format!("could not drop the kept copies ({e})"));
        }
        hand_over(&app);
    });
    Ok(())
}

/// «افتح ملف السجل»: the folder of window.log, with the file picked, to send to UPLINKO's support.
#[tauri::command]
pub async fn open_logs(window: WebviewWindow) -> Result<(), String> {
    let app = window.app_handle();
    let file = log_file(app).ok_or("no:0")?;
    log(app, "the log was opened from the problem screen");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", file.display())).spawn().map_err(|e| format!("explorer:{e}"))?;
    }
    #[cfg(not(windows))]
    let _ = file;
    Ok(())
}

/// «حاول تاني» when the server or its database is not running: the people signed in at the PC may start the two services (the
/// installer gave them that right); on a PC set up before that, Windows asks for an administrator once. `restart` stops the server
/// first (it is running, but could not get ready).
#[tauri::command]
pub async fn start_services(window: WebviewWindow, restart: Option<bool>) -> Result<String, String> {
    let app = window.app_handle().clone();
    let restart = restart.unwrap_or(false);
    let said = tauri::async_runtime::spawn_blocking(move || services::start(restart)).await.map_err(|e| format!("task:{e}"))?;
    log(&app, format!("«حاول تاني» on the waiting screen{}: {said}", if restart { " (restart)" } else { "" }));
    Ok(said)
}

#[cfg(windows)]
mod services {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use std::time::Duration;

    const NO_WINDOW: u32 = 0x0800_0000;
    const DB: &str = "UPLINKO-RetailOS-DB";
    const APP: &str = "UPLINKO-RetailOS";

    /// sc.exe, its exit code (Windows' own error number: 5 = not allowed) and what it printed.
    fn sc(args: &[&str]) -> (i32, String) {
        match Command::new("sc.exe").args(args).creation_flags(NO_WINDOW).output() {
            Ok(o) => (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned()),
            Err(e) => (-1, e.to_string()),
        }
    }

    fn state(name: &str) -> &'static str {
        let (_, out) = sc(&["query", name]);
        let code = out.lines().find(|l| l.contains("STATE")).and_then(|l| l.split(':').nth(1)).and_then(|v| v.split_whitespace().next()).unwrap_or("");
        match code {
            "1" => "stopped",
            "2" => "starting",
            "3" => "stopping",
            "4" => "running",
            _ => "missing",
        }
    }

    pub fn start(restart: bool) -> String {
        let mut said = Vec::new();
        let mut denied = false;
        for name in [DB, APP] {
            if restart && name == APP && state(name) == "running" {
                let (code, _) = sc(&["stop", name]);
                denied |= code == 5;
                for _ in 0..20 {
                    if state(name) == "stopped" {
                        break;
                    }
                    std::thread::sleep(Duration::from_secs(1));
                }
            }
            match state(name) {
                "stopped" => {
                    let (code, out) = sc(&["start", name]);
                    denied |= code == 5;
                    said.push(match code {
                        0 => format!("{name} started"),
                        5 => format!("{name} not allowed"),
                        _ => format!("{name} failed {code}: {}", out.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(120).collect::<String>()),
                    });
                }
                s => said.push(format!("{name} {s}")),
            }
        }
        if denied {
            // one question from Windows, then both services, in a window nobody sees
            let first = if restart { format!("sc stop {APP} & ping -n 6 127.0.0.1 >nul & ") } else { String::new() };
            let script = format!("{first}sc start {DB} & sc start {APP}");
            let _ = Command::new("powershell.exe")
                .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &format!("Start-Process -Verb RunAs -WindowStyle Hidden -FilePath cmd.exe -ArgumentList '/c {script}'")])
                .creation_flags(NO_WINDOW)
                .spawn();
            said.push("asked Windows for an administrator".to_string());
        }
        said.join(", ")
    }
}

#[cfg(not(windows))]
mod services {
    pub fn start(_restart: bool) -> String {
        "os:0".to_string()
    }
}

/* ----------------------------------------------------------------------------------------------------------- WebView2's own events */

/// Drop what WebView2 kept of the system's pages (disk cache, the page's caches, service workers), and wait for it, at most 10 s.
fn drop_kept(window: &WebviewWindow) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let sent = window.with_webview(move |webview| {
        #[cfg(windows)]
        unsafe {
            let tx2 = tx.clone();
            if let Err(e) = win::drop_kept(&webview, Box::new(move |r| { let _ = tx2.send(r); })) {
                let _ = tx.send(Err(e));
            }
        }
        #[cfg(not(windows))]
        {
            let _ = webview;
            let _ = tx.send(Err("os:0".to_string()));
        }
    });
    sent.map_err(|e| format!("webview:{e}"))?;
    rx.recv_timeout(Duration::from_secs(10)).unwrap_or_else(|_| Err("timeout:0".to_string()))
}

/// Listen to the main window's WebView2: each load, failed loads, and its processes dying or hanging.
pub fn attach(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    let shown = window.clone();
    let _ = window.with_webview(move |webview| {
        // WebView2 is up: the waiting screen is about to show, the title bar stops saying «بيفتح…»
        let _ = shown.set_title(crate::TITLE);
        #[cfg(windows)]
        unsafe {
            if let Err(e) = win::attach(&webview, app.clone()) {
                log(&app, format!("could not listen to WebView2 ({e}): the window works without its own checks"));
            }
        }
        #[cfg(not(windows))]
        let _ = (webview, app);
    });
}

/// The page process stopped answering, or died. `hung` events repeat every few seconds while it stays so.
fn on_hung(app: &AppHandle) -> bool {
    let mut s = state(app);
    match s.hung_since {
        // a hang that ended long ago and a new one now: counted from now
        Some(t) if t.elapsed() < Duration::from_secs(120) => {
            if t.elapsed() >= HUNG_FOR {
                s.hung_since = None;
                return true;
            }
            false
        }
        _ => {
            s.hung_since = Some(Instant::now());
            false
        }
    }
}

/// Start this program again a moment after this copy has gone (it lets only one copy of itself run), with one more argument.
pub fn relaunch_with(app: &AppHandle, arg: &str) {
    #[cfg(windows)]
    if let Ok(exe) = std::env::current_exe() {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("cmd.exe")
            .raw_arg(format!("/c ping -n 3 127.0.0.1 >nul & start \"\" \"{}\" {arg}", exe.display()))
            .creation_flags(0x0800_0000)
            .spawn();
    }
    log(app, format!("the program opens again ({arg})"));
}

/// The whole engine went away: the program opens again (once in two minutes at most; a second time it just closes, and the next
/// click on its icon starts it afresh).
fn relaunch(app: &AppHandle) {
    let marker = data_dir(app).map(|d| d.join("relaunched-at")).unwrap_or_default();
    let recent = fs::metadata(&marker).and_then(|m| m.modified()).map(|t| t.elapsed().unwrap_or_default() < Duration::from_secs(120)).unwrap_or(false);
    if !recent {
        let _ = fs::write(&marker, stamp());
        log(app, "WebView2 itself stopped");
        relaunch_with(app, "--after-crash");
    } else {
        log(app, "WebView2 itself stopped again within two minutes: the program closes");
    }
    app.exit(0);
}

#[cfg(windows)]
mod win {
    use super::{is_system, log, note_splash, on_hung, on_load, relaunch};
    use tauri::AppHandle;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{take_pwstr, CallDevToolsProtocolMethodCompletedHandler, ClearBrowsingDataCompletedHandler, ContentLoadingEventHandler, NavigationCompletedEventHandler, ProcessFailedEventHandler};
    use windows::core::{Interface, BOOL, HSTRING, PWSTR};

    /// What WebView2 kept of the system's pages. Never cookies, local storage or IndexedDB.
    const KEPT: COREWEBVIEW2_BROWSING_DATA_KINDS = COREWEBVIEW2_BROWSING_DATA_KINDS(
        COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE.0 | COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE.0 | COREWEBVIEW2_BROWSING_DATA_KINDS_SERVICE_WORKERS.0,
    );

    fn code(step: &str, e: windows::core::Error) -> String {
        format!("{step}:{:#010x}", e.code().0 as u32)
    }

    unsafe fn source(core: &ICoreWebView2) -> String {
        let mut uri = PWSTR::null();
        if core.Source(&mut uri).is_ok() {
            take_pwstr(uri)
        } else {
            String::new()
        }
    }

    pub unsafe fn drop_kept(webview: &tauri::webview::PlatformWebview, done: Box<dyn FnOnce(Result<(), String>) + Send>) -> Result<(), String> {
        let core = webview.controller().CoreWebView2().map_err(|e| code("core", e))?;
        let profile = core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()).and_then(|p| p.cast::<ICoreWebView2Profile2>());
        if let Ok(profile) = profile {
            let handler = ClearBrowsingDataCompletedHandler::create(Box::new(move |r: windows::core::Result<()>| {
                done(r.map_err(|e| code("clear", e)));
                Ok(())
            }));
            return profile.ClearBrowsingData(KEPT, &handler).map_err(|e| code("clear", e));
        }
        // a WebView2 from before 2022 has no such call: the DevTools protocol empties its disk cache all the same
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |r: windows::core::Result<()>, _json: String| {
            done(r.map_err(|e| code("devtools", e)));
            Ok(())
        }));
        core.CallDevToolsProtocolMethod(&HSTRING::from("Network.clearBrowserCache"), &HSTRING::from("{}"), &handler).map_err(|e| code("devtools", e))
    }

    pub unsafe fn attach(webview: &tauri::webview::PlatformWebview, app: AppHandle) -> Result<(), String> {
        let core = webview.controller().CoreWebView2().map_err(|e| code("core", e))?;
        // the waiting screen may have started loading before these ears were on
        note_splash(&app, &source(&core));
        let mut engine = PWSTR::null();
        let engine = if webview.environment().BrowserVersionString(&mut engine).is_ok() { take_pwstr(engine) } else { "?".to_string() };
        log(&app, format!("the window started: UPLINKO {} on WebView2 {engine}", env!("CARGO_PKG_VERSION")));
        let mut token = 0i64;

        let a = app.clone();
        core.add_ContentLoading(
            &ContentLoadingEventHandler::create(Box::new(move |sender, args| {
                let (Some(core), Some(args)) = (sender, args) else { return Ok(()) };
                let mut error = BOOL::default();
                let _ = args.IsErrorPage(&mut error);
                on_load(&a, &source(&core), error.as_bool());
                Ok(())
            })),
            &mut token,
        )
        .map_err(|e| code("loading", e))?;

        let a = app.clone();
        core.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |sender, args| {
                let (Some(core), Some(args)) = (sender, args) else { return Ok(()) };
                let mut ok = BOOL::default();
                let _ = args.IsSuccess(&mut ok);
                if !ok.as_bool() {
                    let url = source(&core);
                    if is_system(&url) {
                        let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                        let _ = args.WebErrorStatus(&mut status);
                        log(&a, format!("could not open {url} (WebView2 error {})", status.0));
                    }
                }
                Ok(())
            })),
            &mut token,
        )
        .map_err(|e| code("completed", e))?;

        let a = app.clone();
        core.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |sender, args| {
                let (Some(core), Some(args)) = (sender, args) else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND_UNKNOWN_PROCESS_EXITED;
                if args.ProcessFailedKind(&mut kind).is_err() {
                    return Ok(());
                }
                let mut detail = String::new();
                if let Ok(more) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                    let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
                    let mut exit = 0i32;
                    let _ = more.Reason(&mut reason);
                    let _ = more.ExitCode(&mut exit);
                    detail = format!(" (reason {}, exit code {exit:#x})", reason.0);
                }
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE {
                    if on_hung(&a) {
                        log(&a, "the page stopped answering for half a minute: opened again");
                        let _ = core.Reload();
                    }
                } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                    log(&a, format!("the page's process died{detail}: opened again"));
                    let _ = core.Reload();
                } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                    log(&a, format!("WebView2 stopped{detail}"));
                    relaunch(&a);
                } else {
                    // the GPU and helper processes come back by themselves; only written down
                    log(&a, format!("a WebView2 helper process stopped: kind {}{detail}", kind.0));
                }
                Ok(())
            })),
            &mut token,
        )
        .map_err(|e| code("failed", e))?;
        Ok(())
    }
}

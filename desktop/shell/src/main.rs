// UPLINKO Retail OS — the program's own window.
//
// The shop's system is a server that already runs on this PC (http://127.0.0.1:7420). This is the frame it is shown in: a window with
// its own name and icon instead of a browser's tabs, address bar and menus. It does six things and nothing else:
//   · waits for the local server (PostgreSQL and the app start with Windows) and shows it the moment it answers,
//   · opens a link that leaves the program in the PC's own browser, never inside the window,
//   · lets a second click on the shortcut bring the window forward instead of opening another one,
//   · lives beside the clock: closing the window only hides it (the shop's system keeps running either way), the icon there opens it
//     again or closes the program for real,
//   · opens on the WebView2 engine it carries with it (<program>\webview2), so it needs no internet and no Edge to open; only a PC
//     updated before that engine came uses Windows' own, and with neither it opens Edge, or else Chrome, in app mode instead (a window
//     with no tabs and no address bar), so no PC is left unable to open the system,
//   · prints for the system's own pages: the receipt and the cash drawer go straight to the Windows printer the owner picked, with
//     no print dialog (printing.rs); any other page — an A4 invoice, a contract, a receipt on a printer with its own driver — is
//     printed by WebView2 on the printer fixed in Settings, again with no dialog (silent.rs). Only the system at 127.0.0.1:7420
//     may ask (capabilities/devices.json),
//   · makes sure the system really shows: a screen that does not open is opened again clean, a page process that dies is brought
//     back, and what happened is written in its own log (guard.rs).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod guard;
mod printing;
mod silent;

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const PORT: u16 = 7420;
const HOME: &str = "http://127.0.0.1:7420/";

/// The local server's health check when it answers 200: its JSON (version, build, …). None while it is not up.
fn health() -> Option<String> {
    let addr: SocketAddr = ([127, 0, 0, 1], PORT).into();
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_millis(800)).ok()?;
    let _ = s.set_read_timeout(Some(Duration::from_millis(3000)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(2000)));
    s.write_all(b"GET /health HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n").ok()?;
    let mut raw = Vec::new();
    // the server closes the line when it is done; a slow one still leaves what it sent in `raw`
    let _ = Read::by_ref(&mut s).take(64 * 1024).read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw);
    if !(text.starts_with("HTTP/1.1 200") || text.starts_with("HTTP/1.0 200")) {
        return None;
    }
    Some(text.split_once("\r\n\r\n").map(|(_, body)| body.to_string()).unwrap_or_default())
}

/// Does the local server answer its health check with 200?
fn server_ready() -> bool {
    health().is_some()
}

/// One text field of a small JSON object, with no JSON library: `"build":"index-abc"` gives index-abc; null or missing gives None.
fn field(json: &str, name: &str) -> Option<String> {
    let key = format!("\"{name}\":\"");
    let start = json.find(&key)? + key.len();
    let end = start + json[start..].find('"')?;
    Some(json[start..end].to_string()).filter(|v| !v.is_empty())
}

/// Does this address belong to the program (so it stays in the window), or does it lead out of it?
fn is_ours(url: &Url) -> bool {
    match url.scheme() {
        "about" | "blob" | "data" | "tauri" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("127.0.0.1") | Some("localhost") => url.port_or_known_default() == Some(PORT),
            _ => false,
        },
        _ => false,
    }
}

/// Hand an address to Windows, which opens it in the PC's own browser (or its mail or phone program).
fn open_outside(url: &str) {
    if !["http://", "https://", "mailto:", "tel:"].iter().any(|p| url.starts_with(p)) {
        return;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(0x0800_0000) // no console window
            .spawn();
    }
}

/// The WebView2 engine the program carries (the installer puts it in <program>\webview2, beside the launcher folder): the window
/// opens on any PC, with no internet, and whatever Edge or Windows Update did to the engine in Windows.
#[cfg(windows)]
fn carried_engine() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.parent()?.join("webview2");
    dir.join("msedgewebview2.exe").is_file().then_some(dir)
}

/// Is Microsoft's WebView2 runtime installed? It is on Windows 11 and on a Windows 10 that has been updated, but not on every PC.
#[cfg(windows)]
fn webview2_present() -> bool {
    use std::os::windows::process::CommandExt;
    const GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    [
        format!(r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{GUID}"),
        format!(r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{GUID}"),
        format!(r"HKCU\Software\Microsoft\EdgeUpdate\Clients\{GUID}"),
    ]
    .iter()
    .any(|key| {
        std::process::Command::new("reg")
            .args(["query", key.as_str(), "/v", "pv"])
            .creation_flags(0x0800_0000)
            .output()
            .map(|o| o.status.success() && !String::from_utf8_lossy(&o.stdout).contains("0.0.0.0"))
            .unwrap_or(false)
    })
}

/// Without WebView2 the system still opens as a window of its own: Edge, else Chrome, in app mode (no tabs, no address bar), each
/// with a profile of its own. Only a PC with neither gets a tab in its default browser.
#[cfg(windows)]
fn open_in_app_mode() {
    let started = Instant::now();
    while !server_ready() && started.elapsed() < Duration::from_secs(180) {
        std::thread::sleep(Duration::from_millis(700));
    }
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    let (pf, pf86, local) = (env("ProgramFiles"), env("ProgramFiles(x86)"), env("LOCALAPPDATA"));
    let browsers = [
        (format!(r"{pf86}\Microsoft\Edge\Application\msedge.exe"), "window"),
        (format!(r"{pf}\Microsoft\Edge\Application\msedge.exe"), "window"),
        (format!(r"{pf}\Google\Chrome\Application\chrome.exe"), "window-chrome"),
        (format!(r"{pf86}\Google\Chrome\Application\chrome.exe"), "window-chrome"),
        (format!(r"{local}\Google\Chrome\Application\chrome.exe"), "window-chrome"),
    ];
    // a variable Windows did not set leaves a path that starts at the root: never that
    for (exe, profile) in browsers.iter().filter(|(p, _)| !p.starts_with('\\')) {
        if std::path::Path::new(exe).exists() {
            let mut cmd = std::process::Command::new(exe);
            cmd.arg(format!("--app={HOME}")).arg("--no-first-run").arg("--window-size=1366,800").arg("--start-maximized");
            if !local.is_empty() {
                cmd.arg(format!(r"--user-data-dir={local}\UPLINKO\RetailOS\{profile}"));
            }
            if cmd.spawn().is_ok() {
                return;
            }
        }
    }
    open_outside(HOME);
}

/// This PC's printers, as Windows knows them.
#[tauri::command]
async fn printers() -> Result<Vec<printing::Printer>, String> {
    tauri::async_runtime::spawn_blocking(printing::list).await.map_err(|e| format!("task:{e}"))?
}

/// Print these bytes (ESC/POS, made by the page) on that printer, as they are.
#[tauri::command]
async fn escpos(printer: String, data: Vec<u8>, title: Option<String>) -> Result<(), String> {
    if printer.trim().is_empty() || data.is_empty() || data.len() > 8 * 1024 * 1024 {
        return Err("args:0".to_string());
    }
    let title = title.unwrap_or_else(|| "UPLINKO".to_string());
    tauri::async_runtime::spawn_blocking(move || printing::print_raw(&printer, &title, &data)).await.map_err(|e| format!("task:{e}"))?
}

/// Print a picture the page drew (a receipt, a test page: 1 bit a dot, 1 = black) through the printer's own Windows driver, `width_mm`
/// wide on the paper. Returns Windows' number for the job: Windows has it, which is not yet the paper.
#[tauri::command]
async fn print_picture(printer: String, width: u32, height: u32, bits: Vec<u8>, width_mm: Option<f64>, copies: Option<u32>, title: Option<String>) -> Result<u32, String> {
    if printer.trim().is_empty() || width == 0 || width > 4000 || height == 0 || height > 40000 || bits.len() > 24 * 1024 * 1024 {
        return Err("args:0".to_string());
    }
    let title = title.unwrap_or_else(|| "UPLINKO".to_string());
    let copies = copies.unwrap_or(1).clamp(1, 5);
    tauri::async_runtime::spawn_blocking(move || printing::print_bitmap(&printer, &title, width, height, &bits, width_mm.unwrap_or(0.0), copies))
        .await
        .map_err(|e| format!("task:{e}"))?
}

/// The color of the waiting screen (ui/index.html). The window is this color from the moment it shows: on a slow PC WebView2 takes
/// half a minute to start, and a white window that long looked like the old white screen.
const WAITING_COLOR: tauri::window::Color = tauri::window::Color(0x0e, 0x1a, 0x2b, 0xff);
/// Said in the title bar until WebView2 is up and the waiting screen shows.
pub const TITLE_OPENING: &str = "UPLINKO Retail OS · بيفتح…";
pub const TITLE: &str = "UPLINKO Retail OS";

/// A second click on the icon reaches this copy through a message to the single-instance plugin's hidden window. Windows drops that
/// message when this copy runs as administrator (the installer's last page used to open it so) and the click comes from a normal one:
/// the desktop icon did nothing until the PC was restarted. Let it through.
#[cfg(windows)]
fn let_second_clicks_in() {
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{ChangeWindowMessageFilterEx, FindWindowW, MSGFLT_ALLOW, WM_COPYDATA};
    unsafe {
        // the plugin names its window after the app's identifier (tauri.conf.json): "<identifier>-sic" / "<identifier>-siw"
        if let Ok(hwnd) = FindWindowW(w!("com.uplinko.retailos-sic"), w!("com.uplinko.retailos-siw")) {
            let _ = ChangeWindowMessageFilterEx(hwnd, WM_COPYDATA, MSGFLT_ALLOW, None);
        }
    }
}

/// Bring the window back: from the icon beside the clock, or from a second click on the shortcut.
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn main() {
    #[cfg(windows)]
    {
        // asked to leave the carried engine aside (it would not start on this PC, guard::relaunch_with): Windows' own, as before
        let system_engine = std::env::args().any(|a| a == "--system-engine");
        match carried_engine() {
            Some(dir) if !system_engine => std::env::set_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", dir),
            _ => {
                std::env::remove_var("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER");
                if !webview2_present() {
                    open_in_app_mode();
                    return;
                }
            }
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .manage(silent::Jobs::default())
        .manage(guard::Guard::default())
        .invoke_handler(tauri::generate_handler![
            printers,
            escpos,
            print_picture,
            silent::print_url,
            silent::print_ready,
            guard::page_ready,
            guard::retry_open,
            guard::open_logs,
            guard::start_services
        ])
        // the X hides the window: a cashier who closes it by mistake has not stopped anything, and opening it again is instant
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            #[cfg(windows)]
            let_second_clicks_in();
            let open = MenuItem::with_id(app, "open", "افتح UPLINKO", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "اقفل البرنامج", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::with_id("uplinko")
                .icon(Image::from_bytes(include_bytes!("../icons/icon.png"))?)
                .tooltip("UPLINKO Retail OS")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    // closes the window only: the shop's system (the server and its database) keeps running as a Windows service
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;

            let built = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(TITLE_OPENING)
                // the window and WebView2's first frame are the waiting screen's navy, never white (guard::attach sets the title back)
                .background_color(WAITING_COLOR)
                .inner_size(1366.0, 820.0)
                .min_inner_size(1000.0, 620.0)
                .maximized(true)
                // the system uses HTML drag and drop (images, CSV files); the window must not swallow the drop for itself
                .disable_drag_drop_handler()
                .on_navigation(|url| {
                    if is_ours(url) {
                        true
                    } else {
                        open_outside(url.as_str());
                        false
                    }
                })
                // receipts, bills, labels and the customer display open as windows of their own: those stay in the program
                .on_new_window(|url, _features| {
                    if is_ours(&url) {
                        NewWindowResponse::Allow
                    } else {
                        open_outside(url.as_str());
                        NewWindowResponse::Deny
                    }
                })
                .build();
            let window = match built {
                Ok(w) => w,
                Err(e) => {
                    guard::log(app.handle(), format!("the window could not open: {e}"));
                    // the carried engine would not start on this PC: the program opens again on Windows' own engine
                    #[cfg(windows)]
                    if std::env::var_os("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER").is_some() {
                        guard::relaunch_with(app.handle(), "--system-engine");
                    }
                    return Err(e.into());
                }
            };

            // in front of whatever was there (the folder the installer ran from): on top for a moment, then an ordinary window again;
            // its taskbar button flashes too if Windows still keeps it behind
            let _ = window.set_always_on_top(true);
            let _ = window.set_focus();
            let front = window.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1500));
                let _ = front.set_always_on_top(false);
                if !front.is_focused().unwrap_or(true) {
                    let _ = front.request_user_attention(Some(tauri::UserAttentionType::Informational));
                }
            });

            // the waiting screen shows while the server wakes up; the moment it answers, the window moves on to it by itself, and
            // from then on watches that the system's screen really opens every time it loads (guard.rs)
            guard::attach(&window);
            guard::hand_over(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("UPLINKO Retail OS could not open its window");
}

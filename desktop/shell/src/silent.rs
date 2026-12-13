// Printing any of the system's own pages on the printer the owner fixed in Settings, through that printer's own Windows driver,
// with no print dialog: a receipt on a printer that does not speak ESC/POS, an A4 invoice, a contract, a quote, a sheet of labels.
//
// The page asks (`print_url`) with its own address. A copy of that page opens off screen in a window of its own (`print-N`); when it
// has drawn itself it says so (`print_ready`, with its height for a roll of paper) and WebView2 prints it — Microsoft's own silent
// print, the same pages as Ctrl+P but no dialog. The copy closes, and the page that asked hears how it went. Only the system's
// pages at 127.0.0.1:7420 may ask (capabilities/devices.json), and only for an address of the system.
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// The paper in millimetres: a sheet (A4 210 x 297, A5 148 x 210) or a roll (80 or 58 wide, no height: as long as the page).
#[derive(Deserialize, Clone, Copy, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Paper {
    pub width_mm: f64,
    pub height_mm: Option<f64>,
    pub margin_mm: Option<f64>,
}

struct Job {
    printer: String,
    paper: Paper,
    copies: u32,
    done: mpsc::Sender<Result<(), String>>,
}

/// The copies waiting to print themselves, by window.
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Job>>);

static NEXT: AtomicU32 = AtomicU32::new(1);

/// Print this page of the system on that printer. Waits until it has printed (or could not), at most a minute.
#[tauri::command]
pub async fn print_url(app: AppHandle, jobs: tauri::State<'_, Jobs>, path: String, printer: String, paper: Paper, copies: Option<u32>) -> Result<(), String> {
    if printer.trim().is_empty() || printer.len() > 300 {
        return Err("args:printer".to_string());
    }
    if !(20.0..=600.0).contains(&paper.width_mm) || paper.height_mm.is_some_and(|h| !(20.0..=3000.0).contains(&h)) {
        return Err("args:paper".to_string());
    }
    let url = Url::parse(crate::HOME).and_then(|home| home.join(&path)).map_err(|_| "args:path".to_string())?;
    if !crate::is_ours(&url) || url.scheme() != "http" {
        return Err("args:path".to_string());
    }
    let label = format!("print-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = mpsc::channel();
    jobs.0.lock().map_err(|_| "lock:0".to_string())?.insert(label.clone(), Job { printer, paper, copies: copies.unwrap_or(1).clamp(1, 5), done: tx });
    // off screen rather than hidden: a hidden WebView2 may hold back its drawing, and a copy that never draws never prints
    let built = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
        .title("UPLINKO")
        .inner_size(820.0, 1160.0)
        .position(-32000.0, -32000.0)
        .decorations(false)
        .skip_taskbar(true)
        .focused(false)
        .build();
    match built {
        Err(e) => {
            let _ = jobs.0.lock().map(|mut m| m.remove(&label));
            return Err(format!("window:{e}"));
        }
        // Windows did not keep the position given at creation (the copy showed over the till, 2026-12-13): set it again
        Ok(w) => {
            let _ = w.set_position(tauri::PhysicalPosition::new(-32000, -32000));
        }
    }
    let waited = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(60))).await;
    let _ = jobs.0.lock().map(|mut m| m.remove(&label));
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.destroy();
    }
    match waited {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err("timeout:0".to_string()),
        Err(e) => Err(format!("task:{e}")),
    }
}

/// The copy has drawn itself: print it. `height_mm` is the page's own length, for a roll of paper; `failed` is a copy that could not
/// load its page (nothing is printed, the page that asked hears why at once).
#[tauri::command]
pub async fn print_ready(window: WebviewWindow, jobs: tauri::State<'_, Jobs>, height_mm: Option<f64>, failed: Option<String>) -> Result<(), String> {
    let job = jobs.0.lock().map_err(|_| "lock:0".to_string())?.get(window.label()).map(|j| (j.printer.clone(), j.paper, j.copies, j.done.clone()));
    let Some((printer, paper, copies, done)) = job else { return Err("job:0".to_string()) };
    if let Some(why) = failed {
        let _ = done.send(Err(format!("page:{}", why.chars().take(200).collect::<String>())));
        return Ok(());
    }
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let sent = window.with_webview(move |webview| {
        #[cfg(windows)]
        if let Err(e) = unsafe { win::print(&webview, &printer, paper, copies, height_mm, tx.clone()) } {
            let _ = tx.send(Err(e));
        }
        #[cfg(not(windows))]
        {
            let _ = (webview, printer, paper, copies, height_mm);
            let _ = tx.send(Err("os:0".to_string()));
        }
    });
    let result = match sent {
        Err(e) => Err(format!("webview:{e}")),
        Ok(()) => tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(45)))
            .await
            .map_err(|e| format!("task:{e}"))
            .and_then(|r| r.unwrap_or_else(|_| Err("timeout:1".to_string()))),
    };
    let _ = done.send(result.clone());
    result
}

#[cfg(windows)]
mod win {
    use super::Paper;
    use std::sync::mpsc::Sender;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2PrintSettings2, ICoreWebView2_16, COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT, COREWEBVIEW2_PRINT_STATUS,
        COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
    };
    use webview2_com::PrintCompletedHandler;
    use windows::core::{Interface, HSTRING};

    fn code(step: &str, e: windows::core::Error) -> String {
        format!("{step}:{:#010x}", e.code().0 as u32)
    }

    /// Microsoft's silent print (WebView2 1.0.1518 and later): this page, on that printer, no dialog. `done` hears the end.
    pub unsafe fn print(webview: &tauri::webview::PlatformWebview, printer: &str, paper: Paper, copies: u32, height_mm: Option<f64>, done: Sender<Result<(), String>>) -> Result<(), String> {
        let core = webview.controller().CoreWebView2().map_err(|e| code("core", e))?;
        // an old WebView2 has no silent print: the page falls back to the dialog
        let core16: ICoreWebView2_16 = core.cast().map_err(|_| "old:16".to_string())?;
        let env: ICoreWebView2Environment6 = webview.environment().cast().map_err(|_| "old:env".to_string())?;
        let settings = env.CreatePrintSettings().map_err(|e| code("settings", e))?;
        let named: ICoreWebView2PrintSettings2 = settings.cast().map_err(|_| "old:settings".to_string())?;
        named.SetPrinterName(&HSTRING::from(printer)).map_err(|e| code("printer", e))?;
        named.SetCopies(copies as i32).map_err(|e| code("copies", e))?;
        // inches, as WebView2 counts them; a roll is as long as the page that asked, with a little air at the end for the cutter
        let inch = |mm: f64| mm / 25.4;
        let width = inch(paper.width_mm);
        let height = match paper.height_mm {
            Some(h) => inch(h),
            None => inch(height_mm.unwrap_or(280.0) + 6.0).clamp(1.0, 118.0),
        };
        let margin = inch(paper.margin_mm.unwrap_or(0.0).clamp(0.0, 30.0));
        settings.SetOrientation(COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT).map_err(|e| code("orientation", e))?;
        settings.SetPageWidth(width).map_err(|e| code("width", e))?;
        settings.SetPageHeight(height).map_err(|e| code("height", e))?;
        settings.SetMarginTop(margin).map_err(|e| code("margin", e))?;
        settings.SetMarginBottom(margin).map_err(|e| code("margin", e))?;
        settings.SetMarginLeft(margin).map_err(|e| code("margin", e))?;
        settings.SetMarginRight(margin).map_err(|e| code("margin", e))?;
        settings.SetScaleFactor(1.0).map_err(|e| code("scale", e))?;
        settings.SetShouldPrintBackgrounds(true).map_err(|e| code("backgrounds", e))?;
        settings.SetShouldPrintHeaderAndFooter(false).map_err(|e| code("header", e))?;
        let handler = PrintCompletedHandler::create(Box::new(move |result: windows::core::Result<()>, status: COREWEBVIEW2_PRINT_STATUS| {
            let outcome = match result {
                Err(e) => Err(code("print", e)),
                Ok(()) if status == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED => Ok(()),
                Ok(()) if status == COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE => Err("unavailable:0".to_string()),
                Ok(()) => Err(format!("failed:{}", status.0)),
            };
            let _ = done.send(outcome);
            Ok(())
        }));
        core16.Print(&settings, &handler).map_err(|e| code("print", e))
    }
}

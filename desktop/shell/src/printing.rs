// Printing from the program itself, with no print dialog.
//
// Two ways to a printer: ESC/POS bytes as a RAW job (a thermal printer that speaks it: fastest, cuts, opens the drawer), or the
// receipt as a picture through the printer's own Windows driver (GDI, print_bitmap) — the road Windows' own test page takes, so any
// printer Windows prints on prints this too, whatever its make, with no WebView2 print and no window of its own.
//
// The page draws the receipt (the browser shapes the Arabic) and turns it into the bytes a thermal printer understands (ESC/POS,
// web/src/app/escpos.ts). This only delivers them: to the Windows printer the owner picked, by its name, as a RAW job, so the
// driver passes them through untouched. The same way opens the cash drawer that hangs off the printer.
//
// Two things are asked of Windows and nothing else: which printers this PC has (with what Windows knows about each one: offline,
// out of paper, jobs stuck in its queue), and to print these bytes on that one.
use serde::Serialize;

#[derive(Serialize)]
pub struct Printer {
    pub name: String,
    pub port: String,
    pub driver: String,
    pub default: bool,
    /// Windows says it is not there (a USB printer unplugged or switched off, or "use printer offline")
    pub offline: bool,
    /// out of paper or jammed
    pub paper: bool,
    /// any other trouble the driver reports (an error, a door open, it needs a person)
    pub problem: bool,
    pub paused: bool,
    /// documents waiting in its queue: a receipt that stays here was never printed
    pub jobs: u32,
}

#[cfg(windows)]
mod win {
    use super::Printer;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    #[repr(C)]
    struct DocInfo1 {
        doc_name: *const u16,
        output_file: *const u16,
        datatype: *const u16,
    }

    #[repr(C)]
    struct PrinterInfo2 {
        server_name: *const u16,
        printer_name: *const u16,
        share_name: *const u16,
        port_name: *const u16,
        driver_name: *const u16,
        comment: *const u16,
        location: *const u16,
        dev_mode: *const c_void,
        sep_file: *const u16,
        print_processor: *const u16,
        datatype: *const u16,
        parameters: *const u16,
        security_descriptor: *const c_void,
        attributes: u32,
        priority: u32,
        default_priority: u32,
        start_time: u32,
        until_time: u32,
        status: u32,
        jobs: u32,
        average_ppm: u32,
    }

    #[link(name = "winspool")]
    extern "system" {
        fn EnumPrintersW(flags: u32, name: *const u16, level: u32, buf: *mut u8, cb: u32, needed: *mut u32, returned: *mut u32) -> i32;
        fn GetDefaultPrinterW(buf: *mut u16, size: *mut u32) -> i32;
        fn OpenPrinterW(name: *const u16, handle: *mut *mut c_void, defaults: *const c_void) -> i32;
        fn ClosePrinter(handle: *mut c_void) -> i32;
        fn StartDocPrinterW(handle: *mut c_void, level: u32, info: *const DocInfo1) -> u32;
        fn EndDocPrinter(handle: *mut c_void) -> i32;
        fn StartPagePrinter(handle: *mut c_void) -> i32;
        fn EndPagePrinter(handle: *mut c_void) -> i32;
        fn WritePrinter(handle: *mut c_void, buf: *const c_void, cb: u32, written: *mut u32) -> i32;
    }

    const PRINTER_ENUM_LOCAL: u32 = 0x2;
    const PRINTER_ENUM_CONNECTIONS: u32 = 0x4;
    const ATTRIBUTE_WORK_OFFLINE: u32 = 0x400;
    const STATUS_PAUSED: u32 = 0x1;
    const STATUS_ERROR: u32 = 0x2;
    const STATUS_PAPER_JAM: u32 = 0x8;
    const STATUS_PAPER_OUT: u32 = 0x10;
    const STATUS_OFFLINE: u32 = 0x80;
    const STATUS_NOT_AVAILABLE: u32 = 0x1000;
    const STATUS_USER_INTERVENTION: u32 = 0x10_0000;
    const STATUS_DOOR_OPEN: u32 = 0x40_0000;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn from_wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut n = 0usize;
        while *p.add(n) != 0 {
            n += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
    }

    /// Which step failed and Windows' own number for why ("open:1801"): the page says it to the owner in their words.
    fn last(step: &str) -> String {
        let e = std::io::Error::last_os_error();
        format!("{step}:{}", e.raw_os_error().unwrap_or(0))
    }

    fn default_name() -> String {
        unsafe {
            let mut size = 0u32;
            GetDefaultPrinterW(null_mut(), &mut size);
            if size == 0 {
                return String::new();
            }
            let mut buf = vec![0u16; size as usize];
            if GetDefaultPrinterW(buf.as_mut_ptr(), &mut size) == 0 {
                return String::new();
            }
            from_wide(buf.as_ptr())
        }
    }

    pub fn list() -> Result<Vec<Printer>, String> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let (mut needed, mut count) = (0u32, 0u32);
        unsafe {
            EnumPrintersW(flags, null(), 2, null_mut(), 0, &mut needed, &mut count);
            if needed == 0 {
                return Ok(Vec::new());
            }
            // u64s, so the structures inside (full of pointers) sit where the CPU expects them
            let mut buf = vec![0u64; (needed as usize + 7) / 8];
            if EnumPrintersW(flags, null(), 2, buf.as_mut_ptr() as *mut u8, needed, &mut needed, &mut count) == 0 {
                return Err(last("list"));
            }
            let default = default_name();
            let infos = std::slice::from_raw_parts(buf.as_ptr() as *const PrinterInfo2, count as usize);
            Ok(infos
                .iter()
                .map(|p| {
                    let name = from_wide(p.printer_name);
                    Printer {
                        default: !default.is_empty() && name == default,
                        port: from_wide(p.port_name),
                        driver: from_wide(p.driver_name),
                        offline: p.attributes & ATTRIBUTE_WORK_OFFLINE != 0 || p.status & (STATUS_OFFLINE | STATUS_NOT_AVAILABLE) != 0,
                        paper: p.status & (STATUS_PAPER_OUT | STATUS_PAPER_JAM) != 0,
                        problem: p.status & (STATUS_ERROR | STATUS_DOOR_OPEN | STATUS_USER_INTERVENTION) != 0,
                        paused: p.status & STATUS_PAUSED != 0,
                        jobs: p.jobs,
                        name,
                    }
                })
                .collect())
        }
    }

    pub fn print_raw(printer: &str, title: &str, data: &[u8]) -> Result<(), String> {
        let name = wide(printer);
        let doc = wide(title);
        let raw = wide("RAW");
        unsafe {
            let mut h: *mut c_void = null_mut();
            if OpenPrinterW(name.as_ptr(), &mut h, null()) == 0 {
                return Err(last("open"));
            }
            let info = DocInfo1 { doc_name: doc.as_ptr(), output_file: null(), datatype: raw.as_ptr() };
            let mut out = Ok(());
            if StartDocPrinterW(h, 1, &info) == 0 {
                out = Err(last("doc"));
            } else {
                if StartPagePrinter(h) == 0 {
                    out = Err(last("page"));
                } else {
                    let mut at = 0usize;
                    while at < data.len() {
                        let chunk = &data[at..(at + 64 * 1024).min(data.len())];
                        let mut written = 0u32;
                        if WritePrinter(h, chunk.as_ptr() as *const c_void, chunk.len() as u32, &mut written) == 0 {
                            out = Err(last("write"));
                            break;
                        }
                        if written == 0 {
                            out = Err("write:0".to_string());
                            break;
                        }
                        at += written as usize;
                    }
                    EndPagePrinter(h);
                }
                EndDocPrinter(h);
            }
            ClosePrinter(h);
            out
        }
    }

    /* ------------------------------------------------------------------ a picture through the printer's own driver (GDI) */

    #[repr(C)]
    struct DocInfoW {
        cb_size: i32,
        doc_name: *const u16,
        output: *const u16,
        datatype: *const u16,
        fw_type: u32,
    }

    #[repr(C)]
    struct BitmapInfo1 {
        size: u32,
        width: i32,
        height: i32,
        planes: u16,
        bit_count: u16,
        compression: u32,
        size_image: u32,
        x_ppm: i32,
        y_ppm: i32,
        clr_used: u32,
        clr_important: u32,
        // the two colours of a 1-bit picture, as RGBQUAD: bit 0 white, bit 1 black
        colors: [u32; 2],
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateDCW(driver: *const u16, device: *const u16, port: *const u16, devmode: *const c_void) -> *mut c_void;
        fn DeleteDC(hdc: *mut c_void) -> i32;
        fn StartDocW(hdc: *mut c_void, info: *const DocInfoW) -> i32;
        fn EndDoc(hdc: *mut c_void) -> i32;
        fn AbortDoc(hdc: *mut c_void) -> i32;
        fn StartPage(hdc: *mut c_void) -> i32;
        fn EndPage(hdc: *mut c_void) -> i32;
        fn GetDeviceCaps(hdc: *mut c_void, index: i32) -> i32;
        fn SetStretchBltMode(hdc: *mut c_void, mode: i32) -> i32;
        fn StretchDIBits(hdc: *mut c_void, xd: i32, yd: i32, wd: i32, hd: i32, xs: i32, ys: i32, ws: i32, hs: i32, bits: *const c_void, info: *const c_void, usage: u32, rop: u32) -> i32;
    }

    const HORZRES: i32 = 8;
    const VERTRES: i32 = 10;
    const LOGPIXELSX: i32 = 88;
    const COLORONCOLOR: i32 = 3;
    const DIB_RGB_COLORS: u32 = 0;
    const SRCCOPY: u32 = 0x00CC_0020;

    /// The picture (1 bit a dot, rows of `ceil(w/8)` bytes, 1 = black) on that printer through its own driver, the way Windows prints
    /// its own test page: a document, pages, the dots stretched to `width_mm` of the paper at the driver's resolution. A receipt
    /// longer than the driver's page goes on as many pages as it needs. Returns Windows' number for the job.
    pub fn print_bitmap(printer: &str, title: &str, w: u32, h: u32, bits: &[u8], width_mm: f64, copies: u32) -> Result<u32, String> {
        let row = ((w + 7) / 8) as usize;
        if w == 0 || h == 0 || bits.len() < row * h as usize {
            return Err("args:bits".to_string());
        }
        // DIB rows are whole DWORDs
        let stride = (((w + 31) / 32) * 4) as usize;
        let mut dib = vec![0u8; stride * h as usize];
        for y in 0..h as usize {
            dib[y * stride..y * stride + row].copy_from_slice(&bits[y * row..y * row + row]);
        }
        let name = wide(printer);
        let spool = wide("WINSPOOL");
        let doc = wide(title);
        unsafe {
            let hdc = CreateDCW(spool.as_ptr(), name.as_ptr(), null(), null());
            if hdc.is_null() {
                return Err(last("open"));
            }
            let out = (|| -> Result<u32, String> {
                let page_w = GetDeviceCaps(hdc, HORZRES).max(1);
                let page_h = GetDeviceCaps(hdc, VERTRES).max(1);
                let dpi = GetDeviceCaps(hdc, LOGPIXELSX).max(72) as f64;
                let want = if width_mm > 0.0 { (width_mm / 25.4 * dpi).round() as i32 } else { page_w };
                let dest_w = want.clamp(1, page_w);
                let scale = dest_w as f64 / w as f64;
                // a sheet much wider than the picture (A4 with a receipt on it) gets it in the middle; a roll, at its edge
                let x = if page_w as f64 > dest_w as f64 * 1.3 { (page_w - dest_w) / 2 } else { 0 };
                let rows_per_page = ((page_h as f64 / scale).floor() as u32).max(1);
                let info = DocInfoW { cb_size: std::mem::size_of::<DocInfoW>() as i32, doc_name: doc.as_ptr(), output: null(), datatype: null(), fw_type: 0 };
                let job = StartDocW(hdc, &info);
                if job <= 0 {
                    return Err(last("doc"));
                }
                SetStretchBltMode(hdc, COLORONCOLOR);
                for _ in 0..copies.max(1) {
                    let mut y0 = 0u32;
                    while y0 < h {
                        let rows = rows_per_page.min(h - y0);
                        let bmi = BitmapInfo1 {
                            size: 40, width: w as i32, height: -(rows as i32), planes: 1, bit_count: 1, compression: 0, size_image: 0,
                            x_ppm: 0, y_ppm: 0, clr_used: 2, clr_important: 2, colors: [0x00FF_FFFF, 0x0000_0000],
                        };
                        if StartPage(hdc) <= 0 {
                            AbortDoc(hdc);
                            return Err(last("page"));
                        }
                        let dest_h = ((rows as f64) * scale).round().max(1.0) as i32;
                        let ptr = dib.as_ptr().add(y0 as usize * stride) as *const c_void;
                        let drawn = StretchDIBits(hdc, x, 0, dest_w, dest_h, 0, 0, w as i32, rows as i32, ptr, &bmi as *const BitmapInfo1 as *const c_void, DIB_RGB_COLORS, SRCCOPY);
                        if drawn == 0 || drawn == -1 {
                            AbortDoc(hdc);
                            return Err(last("draw"));
                        }
                        if EndPage(hdc) <= 0 {
                            AbortDoc(hdc);
                            return Err(last("endpage"));
                        }
                        y0 += rows;
                    }
                }
                if EndDoc(hdc) <= 0 {
                    return Err(last("end"));
                }
                Ok(job as u32)
            })();
            DeleteDC(hdc);
            out
        }
    }
}

#[cfg(windows)]
pub use win::{list, print_bitmap, print_raw};

#[cfg(not(windows))]
pub fn list() -> Result<Vec<Printer>, String> {
    Ok(Vec::new())
}

#[cfg(not(windows))]
pub fn print_raw(_printer: &str, _title: &str, _data: &[u8]) -> Result<(), String> {
    Err("windows:0".to_string())
}

#[cfg(not(windows))]
pub fn print_bitmap(_printer: &str, _title: &str, _w: u32, _h: u32, _bits: &[u8], _width_mm: f64, _copies: u32) -> Result<u32, String> {
    Err("windows:0".to_string())
}

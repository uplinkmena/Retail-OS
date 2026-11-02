// Printing from the program itself, with no print dialog.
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
}

#[cfg(windows)]
pub use win::{list, print_raw};

#[cfg(not(windows))]
pub fn list() -> Result<Vec<Printer>, String> {
    Ok(Vec::new())
}

#[cfg(not(windows))]
pub fn print_raw(_printer: &str, _title: &str, _data: &[u8]) -> Result<(), String> {
    Err("windows:0".to_string())
}

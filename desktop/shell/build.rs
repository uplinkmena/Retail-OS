fn main() {
    // the window's own commands, so a capability can name them: capabilities/devices.json lets only the system's pages
    // (http://127.0.0.1:7420) call the printing ones and say their screen opened; capabilities/screen.json lets the window's own
    // waiting screen try again, start the program's two services and show its log. Nothing else may call any of them.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "printers",
        "escpos",
        "print_picture",
        "print_url",
        "print_ready",
        "page_ready",
        "retry_open",
        "open_logs",
        "start_services",
    ])))
        .expect("tauri-build failed");
}

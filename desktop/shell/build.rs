fn main() {
    // the window's own commands, so a capability can name them: capabilities/devices.json lets only the system's pages
    // (http://127.0.0.1:7420) call them, and nothing else may
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["printers", "escpos", "print_url", "print_ready"])))
        .expect("tauri-build failed");
}

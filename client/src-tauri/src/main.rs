// client/src-tauri/src/main.rs
// Velt Desktop - Main Entry Point
//
// NOTE FOR WINDOWS USERS:
// To enable getDisplayMedia in WebView2, set this environment variable before running:
// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--enable-features=msWebView2EnableDraggableRegions"
//
// TODO (FASE 5): Implement global shortcuts and system tray

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
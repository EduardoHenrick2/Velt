// client/src-tauri/src/main.rs
//
// Velt Desktop: janela, system tray e atalhos globais.
//
// Os atalhos globais só ficam registrados enquanto o usuário está numa
// chamada (o frontend avisa via `update_call_state`). Fora da chamada,
// Ctrl+Shift+M e Ctrl+Shift+C voltam a funcionar nos outros programas.

// Sem janela de console no build de release do Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const MAIN_WINDOW: &str = "main";
const TRAY_ID: &str = "velt-tray";

/// Eventos emitidos para o frontend (contrato com useTauriIntegration.ts).
const EVENT_TOGGLE_MUTE: &str = "toggle_mute";
const EVENT_TOGGLE_CAMERA: &str = "toggle_camera";

/// Ctrl+Shift evita conflito com teclas de jogo (WASD, F1-F12, números).
const SHORTCUT_MODIFIERS: Modifiers = Modifiers::CONTROL.union(Modifiers::SHIFT);

/// Atalho global, id estável (enviado ao frontend) e evento que dispara.
struct GlobalAction {
    id: &'static str,
    code: Code,
    event: &'static str,
}

const ACTIONS: [GlobalAction; 2] = [
    GlobalAction { id: "mute", code: Code::KeyM, event: EVENT_TOGGLE_MUTE },
    GlobalAction { id: "camera", code: Code::KeyC, event: EVENT_TOGGLE_CAMERA },
];

impl GlobalAction {
    fn shortcut(&self) -> Shortcut {
        Shortcut::new(Some(SHORTCUT_MODIFIERS), self.code)
    }
}

/// Resposta de `update_call_state`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CallStateResult {
    /// Ids ("mute", "camera") que não puderam ser registrados, em geral porque
    /// outro programa já usa a combinação.
    failed_shortcuts: Vec<&'static str>,
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Registra (ou remove) os atalhos globais. É idempotente: chamar de novo com
/// `enabled = true` tenta registrar só os que ainda faltam.
fn sync_shortcuts(app: &AppHandle, enabled: bool) -> Vec<&'static str> {
    let manager = app.global_shortcut();
    let mut failed = Vec::new();

    for action in &ACTIONS {
        let shortcut = action.shortcut();
        let registered = manager.is_registered(shortcut);
        let result = match (enabled, registered) {
            (true, false) => manager.register(shortcut),
            (false, true) => manager.unregister(shortcut),
            _ => Ok(()),
        };
        if let Err(error) = result {
            eprintln!("[velt] atalho global '{}' falhou: {error}", action.id);
            if enabled {
                failed.push(action.id);
            }
        }
    }
    failed
}

/// Chamado pelo frontend ao entrar/sair da sala e ao mudar mic/câmera.
#[tauri::command]
fn update_call_state(app: AppHandle, in_call: bool, muted: bool, camera_off: bool) -> CallStateResult {
    let failed_shortcuts = sync_shortcuts(&app, in_call);

    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tooltip = if in_call {
            format!(
                "Velt · {} · {}",
                if muted { "microfone mutado" } else { "microfone ativo" },
                if camera_off { "câmera desligada" } else { "câmera ligada" },
            )
        } else {
            "Velt".to_string()
        };
        let _ = tray.set_tooltip(Some(tooltip));
    }

    CallStateResult { failed_shortcuts }
}

/// Esconde a janela; ela volta pelo ícone da bandeja. A chamada continua ativa.
#[tauri::command]
fn hide_to_tray(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN_WINDOW)
        .ok_or("janela principal não encontrada")?;
    window.hide().map_err(|error| error.to_string())
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Mostrar janela", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Velt")
        .menu(&menu)
        // Clique esquerdo mostra a janela; o menu fica no botão direito.
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            // Fecha a janela e o WebView: o WebSocket cai e o servidor avisa os peers.
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state != ShortcutState::Pressed {
                        return;
                    }
                    let Some(action) = ACTIONS
                        .iter()
                        .find(|action| shortcut.matches(SHORTCUT_MODIFIERS, action.code))
                    else {
                        return;
                    };
                    if let Err(error) = app.emit(action.event, ()) {
                        eprintln!("[velt] falha ao emitir '{}': {error}", action.event);
                    }
                })
                .build(),
        )
        // O "X" da janela NÃO encerra o app: só esconde a janela e a chamada
        // continua na bandeja (WebSocket e conexões P2P seguem ativos).
        // O encerramento real acontece apenas por "Sair" no menu da bandeja
        // (`app.exit(0)`), que não passa por CloseRequested.
        .on_window_event(|window, event| {
            if window.label() != MAIN_WINDOW {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Cancela o fechamento nativo e esconde a janela no lugar.
                api.prevent_close();
                if let Err(error) = window.hide() {
                    eprintln!("[velt] falha ao esconder a janela: {error}");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![update_call_state, hide_to_tray])
        .setup(|app| {
            create_tray(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

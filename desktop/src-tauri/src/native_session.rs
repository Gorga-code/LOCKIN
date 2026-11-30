use std::{fs, path::PathBuf, sync::{Arc, Mutex}};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
pub struct Launch(Mutex<(u8, Option<String>)>);

#[derive(Default)]
pub struct SiteEnforcement(Arc<Mutex<Option<String>>>);

fn key_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|dir| dir.join("browser-link-v1"))
        .map_err(|err| err.to_string())
}

fn website(app: &AppHandle, fragment: Option<&str>) -> Result<(), String> {
    let base = option_env!("LOCKIN_DESKTOP_WEBSITE_URL").unwrap_or("http://localhost:3000/dashboard");
    let mut url = url::Url::parse(base).map_err(|err| err.to_string())?;
    if url.scheme() != "https" && !(url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))) {
        return Err("Use an HTTPS dashboard URL or localhost.".into());
    }
    if fragment.is_some_and(|value| value.starts_with("lockin-recap=")) {
        let route = url.path().trim_end_matches('/');
        let history_path = match route.strip_suffix("/dashboard") {
            Some(prefix) => format!("{prefix}/history"),
            None => "/history".to_string(),
        };
        url.set_path(&history_path);
        url.set_query(None);
    }
    url.set_fragment(fragment);
    app.opener().open_url(url.as_str(), None::<&str>).map_err(|err| err.to_string())
}

fn handle_launch(app: &AppHandle, address: &url::Url) {
    if address.scheme() != "lockin-focus" || address.host_str() != Some("start")
        || !matches!(address.path(), "" | "/") { return; }
    let expected = key_path(app).ok().and_then(|path| fs::read_to_string(path).ok());
    let valid = expected.as_deref().is_some_and(|key| {
        key.len() == 64 && address.query_pairs().any(|(name, value)| name == "key" && value == key)
    });
    let code = if valid { 2 } else { 1 };
    let account_id = address.query_pairs().find_map(|(name, value)| {
        (name == "account").then(|| uuid::Uuid::parse_str(&value).ok()).flatten()
    }).map(|id| id.to_string());
    let launch = app.state::<Launch>();
    if let Ok(mut pending) = launch.0.lock() {
        if pending.0 == 0 || code > pending.0 {
            *pending = (code, account_id);
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.emit("lockin-desktop-launch", ());
    }
}

pub fn install(app: &AppHandle) {
    app.manage(Launch::default());
    app.manage(SiteEnforcement::default());
    let handle = app.clone();
    app.deep_link().on_open_url(move |event| {
        for address in event.urls() { handle_launch(&handle, &address); }
    });
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        for address in urls { handle_launch(app, &address); }
    }
}

#[tauri::command]
pub fn take_desktop_launch(state: State<'_, Launch>) -> (u8, Option<String>) {
    state.0.lock().map(|mut pending| std::mem::take(&mut *pending)).unwrap_or_default()
}

#[tauri::command]
pub fn pair_desktop_browser(app: AppHandle) -> Result<(), String> {
    let path = key_path(&app)?;
    let key = match fs::read_to_string(&path) {
        Ok(key) if key.len() == 64 && key.bytes().all(|byte| byte.is_ascii_hexdigit()) => key,
        _ => {
            let key = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
            let dir = path.parent().ok_or("Desktop data directory is unavailable.")?;
            fs::create_dir_all(dir).map_err(|err| err.to_string())?;
            fs::write(&path, &key).map_err(|err| err.to_string())?;
            key
        }
    };
    website(&app, Some(&format!("lockin-pair={key}")))
}

#[tauri::command]
pub fn finish_desktop_session(app: AppHandle, recap: Option<String>) -> Result<(), String> {
    if let Some(recap) = recap {
        if recap.is_empty() || recap.len() > 1600 || !recap.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte)) {
            return Err("Invalid desktop recap.".into());
        }
        #[cfg(windows)]
        {
            let base = option_env!("LOCKIN_DESKTOP_WEBSITE_URL").unwrap_or("http://localhost:3000/dashboard");
            let mut url = url::Url::parse(base).map_err(|err| err.to_string())?;
            if url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1")) {
                let dir = app.path().app_local_data_dir()
                    .map_err(|err| err.to_string())?.join("pending-history");
                fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
                let ticket = uuid::Uuid::new_v4().simple().to_string();
                fs::write(dir.join(format!("{ticket}.txt")), &recap).map_err(|err| err.to_string())?;
                url.set_path("/api/desktop-history/finish");
                url.set_query(None);
                url.set_fragment(None);
                url.query_pairs_mut().append_pair("ticket", &ticket);
                return app.opener().open_url(url.as_str(), None::<&str>).map_err(|err| err.to_string());
            }
        }
        website(&app, Some(&format!("lockin-recap={recap}")))
    } else {
        website(&app, None)
    }
}

#[tauri::command]
pub async fn desktop_foreground() -> Option<(String, Option<String>)> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(windows_activity::foreground).await.ok().flatten();
    #[cfg(not(windows))]
    None
}

#[tauri::command]
pub fn set_desktop_site_session(state: State<'_, SiteEnforcement>, token: String, active: bool) {
    if token.len() != 32 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) { return; }
    if let Ok(mut current) = state.0.lock() {
        if active {
            *current = Some(token);
        } else if current.as_deref() == Some(token.as_str()) {
            *current = None;
        }
    }
}

#[tauri::command]
pub async fn close_desktop_site(
    app: AppHandle,
    token: String,
    domain: String,
) -> bool {
    #[cfg(windows)]
    {
        let current = Arc::clone(&app.state::<SiteEnforcement>().0);

        tauri::async_runtime::spawn_blocking(move || {
            windows_activity::close_site(&domain, || {
                current
                    .lock()
                    .is_ok_and(|value| value.as_deref() == Some(token.as_str()))
            })
        })
        .await
        .unwrap_or(false)
    }

    #[cfg(not(windows))]
    {
        let _ = (app, token, domain);
        false
    }
}

#[tauri::command]
pub async fn desktop_running_apps() -> Vec<String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(windows_activity::running_apps).await.unwrap_or_default();
    #[cfg(not(windows))]
    Vec::new()
}

#[tauri::command]
pub fn resize_desktop_editor(window: WebviewWindow, expanded: bool, edge: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOCOPYBITS, SWP_NOZORDER};
        let error = |err: tauri::Error| err.to_string();
        let scale = window.scale_factor().map_err(error)?;
        let position = window.outer_position().map_err(error)?;
        let size = window.outer_size().map_err(error)?;
        let monitor = window.current_monitor().map_err(error)?.ok_or("Display unavailable.")?;
        let work = monitor.work_area();
        let logical_height = if expanded { 222.0 } else { 66.0 };
        let height = (logical_height * scale).round() as i32;
        let desired_y = match edge.as_str() {
            "top" => work.position.y,
            "bottom" => work.position.y + work.size.height as i32 - height,
            _ => position.y + (size.height as i32 - height) / 2,
        };
        let y = desired_y.clamp(work.position.y, (work.position.y + work.size.height as i32 - height).max(work.position.y));
        let hwnd = window.hwnd().map_err(error)?;
        if unsafe { SetWindowPos(hwnd.0.cast(), std::ptr::null_mut(), position.x, y,
            size.width as i32, height, SWP_NOACTIVATE | SWP_NOCOPYBITS | SWP_NOZORDER) } == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    #[cfg(not(windows))]
    {
        let width = window.inner_size().map_err(|err| err.to_string())?.width as f64
            / window.scale_factor().map_err(|err| err.to_string())?;
        window.set_size(tauri::LogicalSize::new(width, if expanded { 222.0 } else { 66.0 }))
            .map_err(|err| err.to_string())?;
        let _ = edge;
    }
    Ok(())
}

#[cfg(windows)]
mod windows_activity;

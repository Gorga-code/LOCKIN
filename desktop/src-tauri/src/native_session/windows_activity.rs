use std::collections::VecDeque;
use windows::Win32::{
    Foundation::HWND,
    System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED},
    UI::Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTreeWalker,
        IUIAutomationInvokePattern, IUIAutomationLegacyIAccessiblePattern, IUIAutomationSelectionItemPattern,
        IUIAutomationValuePattern, UIA_ButtonControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId,
        UIA_InvokePatternId, UIA_LegacyIAccessiblePatternId, UIA_SelectionItemPatternId, UIA_TabItemControlTypeId,
        UIA_ValuePatternId},
};
use windows_sys::Win32::{
    Foundation::CloseHandle,
    System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION},
    UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
};

struct Com;
impl Drop for Com {
    fn drop(&mut self) { unsafe { CoUninitialize() } }
}

fn process_name(pid: u32) -> Option<String> {
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() { return None; }
    let mut buffer = [0u16; 1024];
    let mut length = buffer.len() as u32;
    let read = unsafe { QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut length) };
    unsafe { CloseHandle(process) };
    if read == 0 { return None; }
    let path = String::from_utf16_lossy(&buffer[..length as usize]);
    path.rsplit(['\\', '/']).next().map(str::to_owned)
}

fn site(value: &str) -> Option<String> {
    let value = value.trim();
    let address = if value.starts_with("https://") || value.starts_with("http://") {
        url::Url::parse(value).ok()?
    } else {
        if value.contains("://") || value.contains(char::is_whitespace) { return None; }
        url::Url::parse(&format!("https://{value}")).ok()?
    };
    if !address.username().is_empty() || address.password().is_some() { return None; }
    let host = address.host_str()?.trim_end_matches('.');
    if !host.contains('.') || host.len() > 253 { return None; }
    Some(host.strip_prefix("www.").unwrap_or(host).to_ascii_lowercase())
}

fn controls(
    walker: &IUIAutomationTreeWalker,
    root: &IUIAutomationElement,
    limit: usize,
    depth_limit: usize,
) -> impl Iterator<Item = IUIAutomationElement> {
    let mut queue = VecDeque::from([(root.clone(), 0)]);
    let mut seen = 0;
    let walker = walker.clone();
    std::iter::from_fn(move || {
        while let Some((node, depth)) = queue.pop_front() {
            if seen >= limit { return None; }
            seen += 1;
            if unsafe { node.CurrentControlType() }.ok() == Some(UIA_DocumentControlTypeId) {
                continue;
            }
            if depth < depth_limit {
                let mut child = unsafe { walker.GetFirstChildElement(&node) }.ok();
                while let Some(node) = child {
                    if queue.len() >= limit { break; }
                    child = unsafe { walker.GetNextSiblingElement(&node) }.ok();
                    queue.push_back((node, depth + 1));
                }
            }
            return Some(node);
        }
        None
    })
}

fn omnibox_domain(node: &IUIAutomationElement) -> Option<String> {
    let kind = unsafe { node.CurrentControlType() }.ok()?;
    if kind != UIA_EditControlTypeId { return None; }
    let name = unsafe { node.CurrentName() }.ok().map(|name| name.to_string().to_lowercase());
    let class = unsafe { node.CurrentClassName() }.ok().map(|name| name.to_string().to_lowercase());
    let id = unsafe { node.CurrentAutomationId() }.ok().map(|name| name.to_string().to_lowercase());
    let matches = matches!(name.as_deref(), Some("address and search bar" | "address and search"
        | "search or enter an address" | "search or type a url" | "bilah alamat dan penelusuran"
        | "bilah alamat dan pencarian" | "telusuri atau masukkan alamat"))
        || matches!(class.as_deref(), Some("omniboxviewviews" | "omniboxview" | "addresseditbox"))
        || matches!(id.as_deref(), Some("omnibox" | "addresseditbox"));
    let unedited = unsafe { node.CurrentHasKeyboardFocus() }.is_ok_and(|focus| !focus.as_bool());
    let visible = unsafe { node.CurrentIsOffscreen() }.is_ok_and(|hidden| !hidden.as_bool());
    if !matches || !unedited || !visible { return None; }

    let value: windows::core::Result<IUIAutomationValuePattern> =
        unsafe { node.GetCurrentPatternAs(UIA_ValuePatternId) };
    let result = value.ok().and_then(|item| unsafe { item.CurrentValue() }.ok())
        .and_then(|value| site(&value.to_string()));
    result.or_else(|| {
        let legacy: IUIAutomationLegacyIAccessiblePattern =
            unsafe { node.GetCurrentPatternAs(UIA_LegacyIAccessiblePatternId) }.ok()?;
        let value = unsafe { legacy.CurrentValue() }.ok()?;
        site(&value.to_string())
    })
}

fn address_bar(automation: &IUIAutomation, root: &IUIAutomationElement) -> Option<String> {
    unsafe { automation.ControlViewWalker() }.ok().and_then(|walker|
        controls(&walker, root, 160, 11).find_map(|node| omnibox_domain(&node))
    ).or_else(|| {
        let walker = unsafe { automation.RawViewWalker() }.ok()?;
        controls(&walker, root, 250, 14).find_map(|node| omnibox_domain(&node))
    })
}

fn with_browser<T>(
    hwnd: HWND,
    read: impl FnOnce(&IUIAutomation, &IUIAutomationElement) -> Option<T>,
) -> Option<T> {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().ok()?;
    let _com = Com;
    let automation: IUIAutomation = unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }.ok()?;
    let root = unsafe { automation.ElementFromHandle(hwnd) }.ok()?;
    read(&automation, &root)
}

fn browser_site(hwnd: HWND) -> Option<String> {
    with_browser(hwnd, address_bar)
}

fn selection(node: &IUIAutomationElement) -> Option<IUIAutomationSelectionItemPattern> {
    if unsafe { node.CurrentControlType() }.ok()? != UIA_TabItemControlTypeId { return None; }
    let pattern: IUIAutomationSelectionItemPattern =
        unsafe { node.GetCurrentPatternAs(UIA_SelectionItemPatternId) }.ok()?;
    unsafe { pattern.CurrentIsSelected() }.ok()?.as_bool().then_some(pattern)
}

fn is_tab_close_button(node: &IUIAutomationElement) -> bool {
    if unsafe { node.CurrentControlType() }.ok() != Some(UIA_ButtonControlTypeId) { return false; }
    let name = unsafe { node.CurrentName() }.ok().map(|value| value.to_string().to_lowercase());
    name.is_some_and(|name| name == "close" || name.starts_with("close ") || name.starts_with("tutup "))
        && unsafe { node.CurrentIsEnabled() }.is_ok_and(|enabled| enabled.as_bool())
        && unsafe { node.CurrentIsOffscreen() }.is_ok_and(|hidden| !hidden.as_bool())
}

pub fn close_site(domain: &str, active: impl Fn() -> bool) -> bool {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.is_null() || !active() { return false; }
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    let browser = process_name(pid).map(|name| name.to_ascii_lowercase());
    if !matches!(browser.as_deref(), Some("chrome.exe" | "msedge.exe")) { return false; }

    with_browser(HWND(hwnd.cast()), |automation, root| {
        if address_bar(automation, root).as_deref() != Some(domain) { return None; }
        let walker = unsafe { automation.RawViewWalker() }.ok()?;
        let mut selected = controls(&walker, root, 250, 14)
            .filter_map(|node| selection(&node).map(|pattern| (node, pattern)));
        let (tab, selection) = selected.next()?;
        if selected.next().is_some() { return None; }

        let mut candidates = controls(&walker, &tab, 28, 3).filter(is_tab_close_button);
        let button = candidates.next()?;
        if candidates.next().is_some() { return None; }
        let invoke: IUIAutomationInvokePattern =
            unsafe { button.GetCurrentPatternAs(UIA_InvokePatternId) }.ok()?;

        if address_bar(automation, root).as_deref() != Some(domain)
            || !unsafe { selection.CurrentIsSelected() }.is_ok_and(|selected| selected.as_bool())
            || unsafe { GetForegroundWindow() } != hwnd || !active() { return None; }
        unsafe { invoke.Invoke() }.ok()
    }).is_some()
}

pub fn foreground() -> Option<(String, Option<String>)> {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.is_null() { return None; }
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid == 0 || pid == std::process::id() { return None; }
    let name = process_name(pid)?;
    let lower = name.to_ascii_lowercase();
    if matches!(lower.as_str(), "lockapp.exe" | "logonui.exe" | "lockin-desktop.exe") { return None; }
    let domain = if matches!(lower.as_str(), "chrome.exe" | "msedge.exe") {
        browser_site(HWND(hwnd.cast()))
    } else { None };
    // Discard an accessibility result if the foreground window changed during the query.
    (unsafe { GetForegroundWindow() } == hwnd).then_some((name, domain))
}

pub fn running_apps() -> Vec<String> {
    use windows_sys::Win32::{
        Foundation::{HWND as RawWindow, LPARAM},
        UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, IsWindowVisible},
    };
    unsafe extern "system" fn collect(hwnd: RawWindow, data: LPARAM) -> i32 {
        if unsafe { IsWindowVisible(hwnd) } != 0 && unsafe { GetWindowTextLengthW(hwnd) } > 0 {
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
            if pid != 0 && pid != std::process::id() {
                // The callback runs synchronously while EnumWindows owns this pointer.
                unsafe { &mut *(data as *mut Vec<u32>) }.push(pid);
            }
        }
        1
    }
    let mut pids: Vec<u32> = Vec::new();
    unsafe { EnumWindows(Some(collect), (&mut pids as *mut Vec<u32>) as LPARAM) };
    pids.sort_unstable();
    pids.dedup();
    let mut apps: Vec<String> = pids.into_iter().filter_map(process_name).collect();
    apps.sort_by_key(|name| name.to_ascii_lowercase());
    apps.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
    apps
}

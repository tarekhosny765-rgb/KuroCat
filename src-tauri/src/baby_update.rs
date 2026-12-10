//! Content updates for the "Mazen" baby skin. A Google Drive folder shared by link holds packs named
//! `mazen-pc-<N>.json`; a newer N is downloaded, checked, dropped into `dropin-packs` and the app
//! restarts once so the startup importer picks it up. The folder id is not in this (public) source:
//! it travels inside the private skin pack (`sprite2d.life.updateFolder`), read from the imported copy.
//! The program itself updates the same way: `mazen-pc-setup-<B>-<sha256>.exe` with a build number B
//! newer than BABY_BUILD is downloaded, checked against the SHA-256 in its name and installed
//! (NSIS passive mode, relaunches itself) once the computer has been idle for a few minutes.

/// Build number of this program (bump with every exe put on the Drive folder).
pub const BABY_BUILD: u32 = 21;

#[cfg(windows)]
mod imp {
    use std::fs;
    use std::time::Duration;
    use super::BABY_BUILD;
    use tauri::AppHandle;

    const PREFIX: &str = "mazen-pc-";

    /** The update folder id from the newest imported baby pack in dropin-packs. */
    fn folder_id() -> Option<String> {
        let dir = crate::wardrobe::dropin_packs_dir();
        let mut files: Vec<_> = fs::read_dir(&dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect();
        files.sort_by_key(|p| std::cmp::Reverse(fs::metadata(p).and_then(|m| m.modified()).ok()));
        for p in files {
            let Ok(raw) = fs::read_to_string(&p) else { continue };
            let key = "\"updateFolder\":\"";
            if let Some(i) = raw.find(key) {
                let rest = &raw[i + key.len()..];
                let id: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
                if id.len() > 10 {
                    return Some(id);
                }
            }
        }
        None
    }

    fn version_path() -> std::path::PathBuf {
        crate::config::app_data_dir().join("baby-pack-version.txt")
    }

    fn installed_version() -> u32 {
        fs::read_to_string(version_path()).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0)
    }

    /// (file id, title) of every file in the folder listing.
    fn parse_entries(html: &str) -> Vec<(String, String)> {
        let mut out = Vec::new();
        let mut rest = html;
        while let Some(i) = rest.find("id=\"entry-") {
            rest = &rest[i + 10..];
            let Some(end) = rest.find('"') else { break };
            let id = rest[..end].to_string();
            let next = rest.find("id=\"entry-").unwrap_or(rest.len());
            let Some(t) = rest[..next].find("flip-entry-title\">") else { continue };
            let after = &rest[t + 18..];
            let title = after[..after.find('<').unwrap_or(after.len())].trim().to_string();
            if id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                out.push((id, title));
            }
        }
        out
    }

    /// (file id, N) of every `mazen-pc-N.json`.
    fn parse_listing(html: &str) -> Vec<(String, u32)> {
        parse_entries(html)
            .into_iter()
            .filter_map(|(id, title)| title.strip_prefix(PREFIX).and_then(|s| s.strip_suffix(".json")).and_then(|s| s.parse::<u32>().ok()).map(|n| (id, n)))
            .collect()
    }

    /// (file id, build, sha256) of every `mazen-pc-setup-<B>-<sha256>.exe`.
    fn parse_setups(html: &str) -> Vec<(String, u32, String)> {
        parse_entries(html)
            .into_iter()
            .filter_map(|(id, title)| {
                let s = title.strip_prefix("mazen-pc-setup-")?.strip_suffix(".exe")?;
                let (b, sha) = s.split_once('-')?;
                let b = b.parse::<u32>().ok()?;
                (sha.len() == 64 && sha.chars().all(|c| c.is_ascii_hexdigit())).then(|| (id, b, sha.to_ascii_lowercase()))
            })
            .collect()
    }

    fn listing() -> Result<Option<String>, String> {
        let Some(folder) = folder_id() else { return Ok(None) };
        let html = crate::updater::baby_http_get(&format!("https://drive.google.com/embeddedfolderview?id={folder}"), 2 << 20)?;
        Ok(Some(String::from_utf8_lossy(&html).into_owned()))
    }

    fn idle_secs() -> u64 {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        #[link(name = "kernel32")]
        extern "system" {
            fn GetTickCount() -> u32;
        }
        let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        // SAFETY: plain Win32 calls with a properly sized struct.
        unsafe {
            if GetLastInputInfo(&mut li) == 0 {
                return 0;
            }
            (GetTickCount().wrapping_sub(li.dwTime) / 1000) as u64
        }
    }

    /// A newer program on Drive: download, verify, install (the app exits; the installer relaunches it).
    /// Returns the build number when an install was started.
    fn update_program(app: &AppHandle, html: &str, need_idle: bool) -> Result<Option<u32>, String> {
        let Some((id, b, sha)) = parse_setups(html).into_iter().max_by_key(|(_, b, _)| *b) else { return Ok(None) };
        if b <= BABY_BUILD {
            return Ok(None);
        }
        if need_idle && idle_secs() < 180 {
            return Ok(None);
        }
        let info = crate::updater::UpdateInfo {
            current_version: crate::updater::CURRENT_VERSION.to_string(),
            latest_version: format!("{} (Мазен {b})", crate::updater::CURRENT_VERSION),
            has_update: true,
            release_url: String::new(),
            changelog_url: String::new(),
            asset_name: Some("KuroCat-Mazen-setup.exe".to_string()),
            download_url: Some(format!("https://drive.usercontent.google.com/download?id={id}&export=download&confirm=t")),
            asset_sha256: Some(sha),
            asset_size: None,
            install_kind: "windows-nsis".to_string(),
            notes_summary: String::new(),
            release_notes: Vec::new(),
        };
        crate::updater::install_windows_update(app, &info)?;
        Ok(Some(b))
    }

    /// Returns true when a newer pack was written to dropin-packs.
    fn check_pack(html: &str) -> Result<bool, String> {
        let Some((id, n)) = parse_listing(html).into_iter().max_by_key(|(_, n)| *n) else { return Ok(false) };
        if n <= installed_version() {
            return Ok(false);
        }
        let body = crate::updater::baby_http_get(
            &format!("https://drive.usercontent.google.com/download?id={id}&export=download&confirm=t"),
            64 << 20,
        )?;
        let v: serde_json::Value = serde_json::from_slice(&body).map_err(|e| format!("bad pack: {e}"))?;
        if v.get("kind").and_then(|k| k.as_str()) != Some("kurocat_skin_package") {
            return Err("not a skin package".into());
        }
        let dir = crate::wardrobe::dropin_packs_dir();
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let tmp = dir.join("mazen-update.json.part");
        fs::write(&tmp, &body).map_err(|e| e.to_string())?;
        fs::rename(&tmp, dir.join("mazen-update.json")).map_err(|e| e.to_string())?;
        fs::write(version_path(), n.to_string()).map_err(|e| e.to_string())?;
        Ok(true)
    }

    /// The menu's update button: check now; install a newer program or pack right away.
    pub fn check_now(app: AppHandle) -> Result<String, String> {
        let Some(html) = listing()? else { return Ok(format!("latest:{}", installed_version())) };
        if let Some(b) = update_program(&app, &html, false)? {
            return Ok(format!("program:{b}"));
        }
        if check_pack(&html)? {
            let v = installed_version();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(1800));
                app.restart();
            });
            Ok(format!("updated:{v}"))
        } else {
            Ok(format!("latest:{}", installed_version()))
        }
    }

    pub fn start(app: AppHandle) {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(90));
            loop {
                let mut wait = 6 * 3600;
                match listing() {
                    Ok(Some(html)) => {
                        // a newer program waits until nobody is using the computer (3 min idle), checked every 10 min
                        let newer_program = parse_setups(&html).iter().any(|(_, b, _)| *b > BABY_BUILD);
                        match update_program(&app, &html, true) {
                            Ok(Some(_)) => return,
                            Ok(None) if newer_program => wait = 600,
                            Ok(None) => {}
                            Err(e) => eprintln!("[KuroCat] baby program update failed: {e}"),
                        }
                        match check_pack(&html) {
                            Ok(true) => {
                                std::thread::sleep(Duration::from_secs(2));
                                app.restart();
                            }
                            Ok(false) => {}
                            Err(e) => eprintln!("[KuroCat] baby pack update failed: {e}"),
                        }
                    }
                    Ok(None) => {}
                    Err(e) => eprintln!("[KuroCat] baby update check failed: {e}"),
                }
                std::thread::sleep(Duration::from_secs(wait));
            }
        });
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn listing() {
            let html = r#"<div class="flip-entry" id="entry-AbC_1-x" tabindex="0"><a href="x"><div class="flip-entry-title">mazen-pc-18.json</div></a></div><div class="flip-entry" id="entry-zzz"><div class="flip-entry-title">mazen-android-19.js</div></div><div class="flip-entry" id="entry-Q9"><div class="flip-entry-title">mazen-pc-20.json</div>"#;
            assert_eq!(super::parse_listing(html), vec![("AbC_1-x".to_string(), 18), ("Q9".to_string(), 20)]);
            let h2 = r#"<div id="entry-E1"><div class="flip-entry-title">mazen-pc-setup-22-0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef.exe</div>"#;
            assert_eq!(super::parse_setups(h2)[0].1, 22);
        }
    }
}

#[cfg(windows)]
pub use imp::{check_now, start};

#[cfg(not(windows))]
pub fn start(_app: tauri::AppHandle) {}

#[cfg(not(windows))]
pub fn check_now(_app: tauri::AppHandle) -> Result<String, String> {
    Ok("latest:0".into())
}

#[tauri::command]
pub async fn baby_check_update(app: tauri::AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || check_now(app)).await.map_err(|e| e.to_string())?
}

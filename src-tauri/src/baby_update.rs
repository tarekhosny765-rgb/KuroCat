//! Content updates for the "Mazen" baby skin. A Google Drive folder shared by link holds packs named
//! `mazen-pc-<N>.json`; a newer N is downloaded, checked, dropped into `dropin-packs` and the app
//! restarts once so the startup importer picks it up. The folder id is not in this (public) source:
//! it travels inside the private skin pack (`sprite2d.life.updateFolder`), read from the imported copy.

#[cfg(windows)]
mod imp {
    use std::fs;
    use std::time::Duration;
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

    /// (file id, N) of every `mazen-pc-N.json` in the folder listing.
    fn parse_listing(html: &str) -> Vec<(String, u32)> {
        let mut out = Vec::new();
        let mut rest = html;
        while let Some(i) = rest.find("id=\"entry-") {
            rest = &rest[i + 10..];
            let Some(end) = rest.find('"') else { break };
            let id = rest[..end].to_string();
            let Some(t) = rest.find("flip-entry-title\">") else { break };
            let after = &rest[t + 18..];
            let title = after[..after.find('<').unwrap_or(after.len())].trim();
            if let Some(n) = title.strip_prefix(PREFIX).and_then(|s| s.strip_suffix(".json")).and_then(|s| s.parse::<u32>().ok()) {
                if id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                    out.push((id, n));
                }
            }
        }
        out
    }

    /// Returns true when a newer pack was written to dropin-packs.
    fn check_once() -> Result<bool, String> {
        let Some(folder) = folder_id() else { return Ok(false) };
        let html = crate::updater::baby_http_get(&format!("https://drive.google.com/embeddedfolderview?id={folder}"), 2 << 20)?;
        let html = String::from_utf8_lossy(&html);
        let Some((id, n)) = parse_listing(&html).into_iter().max_by_key(|(_, n)| *n) else { return Ok(false) };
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

    /// The menu's update button: check now, restart if something new was installed.
    pub fn check_now(app: AppHandle) -> Result<String, String> {
        if check_once()? {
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
                match check_once() {
                    Ok(true) => {
                        // the startup importer installs it; a quick restart brings Mazen back updated
                        std::thread::sleep(Duration::from_secs(2));
                        app.restart();
                    }
                    Ok(false) => {}
                    Err(e) => eprintln!("[KuroCat] baby update check failed: {e}"),
                }
                std::thread::sleep(Duration::from_secs(6 * 3600));
            }
        });
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn listing() {
            let html = r#"<div class="flip-entry" id="entry-AbC_1-x" tabindex="0"><a href="x"><div class="flip-entry-title">mazen-pc-18.json</div></a></div><div class="flip-entry" id="entry-zzz"><div class="flip-entry-title">mazen-android-19.js</div></div><div class="flip-entry" id="entry-Q9"><div class="flip-entry-title">mazen-pc-20.json</div>"#;
            assert_eq!(super::parse_listing(html), vec![("AbC_1-x".to_string(), 18), ("Q9".to_string(), 20)]);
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

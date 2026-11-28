//! File access for the webview: read byte ranges of local videos/photos (telemetry parsing + Dropbox upload chunks),
//! find sidecar files, and manage the optional local video cache.
use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, Runtime};

const MAX_CHUNK: u64 = 256 * 1024 * 1024;
const SIDECAR_EXT: [&str; 6] = ["srt", "gpx", "nmea", "nma", "log", "txt"];

fn allow<R: Runtime>(app: &AppHandle<R>, path: &Path) {
  let _ = app.asset_protocol_scope().allow_file(path);
}

#[tauri::command]
pub async fn read_file_chunk(path: String, offset: u64, len: u64) -> Result<Response, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let mut f = File::open(&path).map_err(|e| format!("{path}: {e}"))?;
    f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let n = len.min(MAX_CHUNK);
    let mut buf = Vec::with_capacity(n as usize);
    f.take(n).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(Response::new(buf))
  })
  .await
  .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct FileInfo {
  name: String,
  path: String,
  size: u64,
  /// epoch ms
  modified: f64,
}

fn info(path: &Path) -> Result<FileInfo, String> {
  let m = fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
  let modified = m
    .modified()
    .ok()
    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
    .map(|d| d.as_millis() as f64)
    .unwrap_or(0.0);
  Ok(FileInfo {
    name: path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default(),
    path: path.to_string_lossy().to_string(),
    size: m.len(),
    modified,
  })
}

/// Size/date of a picked file; also allows the webview to play it through the asset protocol.
#[tauri::command]
pub fn file_info<R: Runtime>(app: AppHandle<R>, path: String) -> Result<FileInfo, String> {
  let p = PathBuf::from(&path);
  allow(&app, &p);
  info(&p)
}

/// Allow playback of a known local file (called before using convertFileSrc after a restart).
#[tauri::command]
pub fn allow_path<R: Runtime>(app: AppHandle<R>, path: String) -> bool {
  let p = PathBuf::from(&path);
  if p.is_file() {
    allow(&app, &p);
    true
  } else {
    false
  }
}

/// Same-stem .SRT / .GPX / .NMEA / .LOG / .TXT files next to a video (case-insensitive).
#[tauri::command]
pub fn find_sidecars(path: String) -> Result<Vec<FileInfo>, String> {
  let p = PathBuf::from(&path);
  let stem = p.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
  let dir = p.parent().ok_or("no folder")?;
  let mut out = vec![];
  for e in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
    let ep = e.path();
    if !ep.is_file() || ep == p {
      continue;
    }
    let s = ep.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let ext = ep.extension().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    if s == stem && SIDECAR_EXT.contains(&ext.as_str()) {
      if let Ok(i) = info(&ep) {
        out.push(i);
      }
    }
  }
  Ok(out)
}

// ---------- cache ----------
fn is_portable() -> bool {
  std::env::current_exe()
    .ok()
    .and_then(|e| e.parent().map(|p| p.join("portable.txt").is_file()))
    .unwrap_or(false)
}

fn cache_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
  let base = if is_portable() {
    std::env::current_exe().map_err(|e| e.to_string())?.parent().ok_or("no exe dir")?.join("data").join("cache")
  } else {
    app.path().app_cache_dir().map_err(|e| e.to_string())?.join("videos")
  };
  fs::create_dir_all(&base).map_err(|e| e.to_string())?;
  Ok(base)
}

fn safe_name(name: &str) -> Result<String, String> {
  if name.is_empty() || name.len() > 120 || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_') || name.starts_with('.') {
    return Err("bad cache file name".into());
  }
  Ok(name.to_string())
}

#[derive(Serialize)]
pub struct CacheFile {
  path: String,
  size: u64,
}

#[tauri::command]
pub fn cache_file_info<R: Runtime>(app: AppHandle<R>, name: String) -> Result<Option<CacheFile>, String> {
  let p = cache_dir(&app)?.join(safe_name(&name)?);
  if !p.is_file() {
    return Ok(None);
  }
  allow(&app, &p);
  let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
  Ok(Some(CacheFile { path: p.to_string_lossy().to_string(), size }))
}

/// Raw-body command: headers x-name, x-offset, x-final. Writes into <name>.part and renames when final.
#[tauri::command]
pub fn cache_write_chunk<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Result<(), String> {
  let h = request.headers();
  let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
  let raw_name = get("x-name").ok_or("missing x-name")?;
  let name = safe_name(&decode(&raw_name))?;
  let offset: u64 = get("x-offset").and_then(|s| s.parse().ok()).ok_or("missing x-offset")?;
  let fin = get("x-final").map(|s| s == "true").unwrap_or(false);
  let InvokeBody::Raw(bytes) = request.body() else {
    return Err("expected raw bytes".into());
  };
  let dir = cache_dir(&app)?;
  let part = dir.join(format!("{name}.part"));
  let mut f = OpenOptions::new().create(true).write(true).truncate(offset == 0).open(&part).map_err(|e| e.to_string())?;
  f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
  f.write_all(bytes).map_err(|e| e.to_string())?;
  drop(f);
  if fin {
    fs::rename(&part, dir.join(&name)).map_err(|e| e.to_string())?;
  }
  Ok(())
}

fn decode(s: &str) -> String {
  let b = s.as_bytes();
  let mut out = Vec::with_capacity(b.len());
  let mut i = 0;
  while i < b.len() {
    if b[i] == b'%' && i + 2 < b.len() {
      if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
        out.push(v);
        i += 3;
        continue;
      }
    }
    out.push(b[i]);
    i += 1;
  }
  String::from_utf8_lossy(&out).to_string()
}

#[derive(Serialize)]
pub struct CacheStats {
  dir: String,
  bytes: u64,
  files: u64,
}

#[tauri::command]
pub fn cache_stats<R: Runtime>(app: AppHandle<R>) -> Result<CacheStats, String> {
  let dir = cache_dir(&app)?;
  let (mut bytes, mut files) = (0u64, 0u64);
  for e in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
    if let Ok(m) = e.metadata() {
      if m.is_file() {
        bytes += m.len();
        files += 1;
      }
    }
  }
  Ok(CacheStats { dir: dir.to_string_lossy().to_string(), bytes, files })
}

#[tauri::command]
pub fn cache_delete<R: Runtime>(app: AppHandle<R>, name: String) -> Result<(), String> {
  let dir = cache_dir(&app)?;
  let n = safe_name(&name)?;
  let _ = fs::remove_file(dir.join(&n));
  let _ = fs::remove_file(dir.join(format!("{n}.part")));
  Ok(())
}

/// Delete every cached file. Returns bytes freed. Originals and Dropbox files are never touched.
#[tauri::command]
pub fn cache_clear<R: Runtime>(app: AppHandle<R>) -> Result<u64, String> {
  let dir = cache_dir(&app)?;
  let mut freed = 0;
  for e in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
    if let Ok(m) = e.metadata() {
      if m.is_file() && fs::remove_file(e.path()).is_ok() {
        freed += m.len();
      }
    }
  }
  Ok(freed)
}

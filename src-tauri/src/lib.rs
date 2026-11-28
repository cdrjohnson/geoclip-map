mod files;
mod oauth;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .invoke_handler(tauri::generate_handler![
      files::read_file_chunk,
      files::file_info,
      files::allow_path,
      files::find_sidecars,
      files::cache_file_info,
      files::cache_write_chunk,
      files::cache_stats,
      files::cache_delete,
      files::cache_clear,
      oauth::dropbox_oauth_loopback,
      oauth::open_external,
    ])
    .run(tauri::generate_context!())
    .expect("error while running GeoClip Map");
}

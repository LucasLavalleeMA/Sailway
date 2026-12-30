use std::{
  path::{Path, PathBuf},
  time::UNIX_EPOCH,
};
use tauri::Manager;

#[derive(serde::Serialize)]
struct WorkspaceFile {
  content: String,
  path: String,
  modified: u64,
}

fn has_extension(path: &Path, allowed: &[&str]) -> bool {
  path
    .extension()
    .and_then(|ext| ext.to_str())
    .map(str::to_ascii_lowercase)
    .is_some_and(|ext| allowed.contains(&ext.as_str()))
}

fn workspace_path(path: &str) -> Result<PathBuf, String> {
  let path = PathBuf::from(path);
  if !path.is_absolute() || !has_extension(&path, &["sail", "txt"]) {
    return Err("Expected an absolute .sail or .txt workspace path.".into());
  }
  Ok(path)
}

fn modified(path: &Path) -> Result<u64, String> {
  let time = std::fs::metadata(path)
    .and_then(|metadata| metadata.modified())
    .map_err(|error| error.to_string())?;
  Ok(
    time
      .duration_since(UNIX_EPOCH)
      .map_err(|error| error.to_string())?
      .as_millis() as u64,
  )
}

/// The `.sail` file Windows passed on the command line (double-click or "Open with"), if any.
#[tauri::command]
fn startup_workspace_path() -> Result<Option<String>, String> {
  let path = std::env::args_os()
    .skip(1)
    .map(PathBuf::from)
    .find(|path| has_extension(path, &["sail"]));
  let Some(path) = path else { return Ok(None) };
  let path = if path.is_absolute() {
    path
  } else {
    std::env::current_dir()
      .map_err(|error| error.to_string())?
      .join(path)
  };
  Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
fn read_workspace_file(path: String) -> Result<Option<WorkspaceFile>, String> {
  let path = workspace_path(&path)?;
  let content = match std::fs::read_to_string(&path) {
    Ok(content) => content,
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
    Err(error) => return Err(error.to_string()),
  };
  Ok(Some(WorkspaceFile {
    content,
    modified: modified(&path)?,
    path: path.to_string_lossy().into_owned(),
  }))
}

#[tauri::command]
fn write_workspace_file(path: String, content: String) -> Result<u64, String> {
  let path = workspace_path(&path)?;
  std::fs::write(&path, content).map_err(|error| error.to_string())?;
  modified(&path)
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(bytes: &[u8]) -> String {
  let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
  for chunk in bytes.chunks(3) {
    let first = u32::from(chunk[0]);
    let second = u32::from(*chunk.get(1).unwrap_or(&0));
    let third = u32::from(*chunk.get(2).unwrap_or(&0));
    let group = (first << 16) | (second << 8) | third;
    out.push(BASE64[((group >> 18) & 63) as usize] as char);
    out.push(BASE64[((group >> 12) & 63) as usize] as char);
    out.push(if chunk.len() > 1 { BASE64[((group >> 6) & 63) as usize] as char } else { '=' });
    out.push(if chunk.len() > 2 { BASE64[(group & 63) as usize] as char } else { '=' });
  }
  out
}

fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
  let mut out = Vec::with_capacity(text.len() / 4 * 3);
  let mut buffer: u32 = 0;
  let mut bits: u32 = 0;
  for byte in text.bytes() {
    if byte == b'=' || byte == b'\n' || byte == b'\r' {
      continue;
    }
    let value = BASE64
      .iter()
      .position(|&candidate| candidate == byte)
      .ok_or_else(|| "Invalid base64 data.".to_string())? as u32;
    buffer = ((buffer << 6) | value) & 0x00ff_ffff;
    bits += 6;
    if bits >= 8 {
      bits -= 8;
      out.push(((buffer >> bits) & 0xff) as u8);
    }
  }
  Ok(out)
}

fn absolute_with_extension(path: &str, allowed: &[&str]) -> Result<PathBuf, String> {
  let path = PathBuf::from(path);
  if !path.is_absolute() || !has_extension(&path, allowed) {
    return Err(format!("Expected an absolute path ending in .{}.", allowed.join(", .")));
  }
  Ok(path)
}

/// Reads a linked data file (CSV or Excel) and returns its bytes as base64, or nothing if it is gone.
#[tauri::command]
fn read_data_file(path: String) -> Result<Option<String>, String> {
  let path = absolute_with_extension(&path, &["csv", "tsv", "txt", "xlsx", "xlsm"])?;
  match std::fs::read(&path) {
    Ok(bytes) => Ok(Some(base64_encode(&bytes))),
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(error) => Err(error.to_string()),
  }
}

/// Writes an exported file (Excel, CSV, HTML) the user chose a location for.
#[tauri::command]
fn write_export_file(path: String, data: String) -> Result<(), String> {
  let path = absolute_with_extension(&path, &["xlsx", "csv", "html", "pdf"])?;
  let bytes = base64_decode(&data)?;
  std::fs::write(&path, bytes).map_err(|error| error.to_string())
}

/// True when started from the "Sailway (Scratchpad)" shortcut.
fn scratchpad_requested() -> bool {
  std::env::args_os().skip(1).any(|arg| arg == "--scratchpad")
}

#[tauri::command]
fn launched_as_scratchpad() -> bool {
  scratchpad_requested()
}

/// Shrinks the window to the scratchpad's size.
#[tauri::command]
fn compact_window(window: tauri::WebviewWindow) -> Result<(), String> {
  window.set_title("Sailway (Scratchpad)").map_err(|error| error.to_string())?;
  if window.is_maximized().map_err(|error| error.to_string())? {
    window.unmaximize().map_err(|error| error.to_string())?;
  }
  window
    .set_size(tauri::LogicalSize::new(680.0, 480.0))
    .map_err(|error| error.to_string())?;
  window.center().map_err(|error| error.to_string())
}

/// Grows the compact scratchpad window into the full app.
#[tauri::command]
fn expand_window(window: tauri::WebviewWindow) -> Result<(), String> {
  window.set_title("Sailway").map_err(|error| error.to_string())?;
  if !window.is_maximized().map_err(|error| error.to_string())? {
    window
      .set_size(tauri::LogicalSize::new(1280.0, 900.0))
      .map_err(|error| error.to_string())?;
    window.center().map_err(|error| error.to_string())?;
  }
  Ok(())
}

fn temporary_folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  let folder = app
    .path()
    .app_data_dir()
    .map_err(|error| error.to_string())?
    .join("New workspaces");
  std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
  Ok(folder)
}

/// Only the names the app itself gives temporary workspaces, so nothing outside the folder can be touched.
fn is_temporary_name(name: &str) -> bool {
  name
    .strip_prefix("New workspace ")
    .and_then(|rest| rest.strip_suffix(".sail"))
    .is_some_and(|number| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit()))
}

/// Writes the disk copy of a temporary workspace, or removes it when there is no content.
#[tauri::command]
fn write_temporary_workspace(app: tauri::AppHandle, name: String, content: Option<String>) -> Result<(), String> {
  if !is_temporary_name(&name) {
    return Err("Unexpected temporary workspace name.".into());
  }
  let path = temporary_folder(&app)?.join(name);
  match content {
    Some(content) => std::fs::write(path, content).map_err(|error| error.to_string()),
    None => match std::fs::remove_file(path) {
      Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
      _ => Ok(()),
    },
  }
}

#[tauri::command]
fn show_temporary_folder(app: tauri::AppHandle) -> Result<(), String> {
  let folder = temporary_folder(&app)?;
  let opener = if cfg!(windows) {
    "explorer"
  } else if cfg!(target_os = "macos") {
    "open"
  } else {
    "xdg-open"
  };
  std::process::Command::new(opener)
    .arg(folder)
    .spawn()
    .map(|_| ())
    .map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .invoke_handler(tauri::generate_handler![
      startup_workspace_path,
      read_workspace_file,
      write_workspace_file,
      read_data_file,
      write_export_file,
      launched_as_scratchpad,
      expand_window,
      compact_window,
      write_temporary_workspace,
      show_temporary_folder
    ])
    .plugin(tauri_plugin_dialog::init())
    .setup(|app| {
      if scratchpad_requested() {
        if let Some(window) = app.get_webview_window("main") {
          window.set_title("Sailway (Scratchpad)")?;
          window.set_size(tauri::LogicalSize::new(680.0, 480.0))?;
          window.center()?;
        }
      }
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}

use crate::WorkspaceState;
use serde::{Deserialize, Serialize};
use tauri::State;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use self::linux::{read_playback, read_track};
#[cfg(windows)]
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as SessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};

#[cfg(any(windows, target_os = "linux"))]
const EXTENSION_ID: &str = "omninote.spotify";
#[cfg(any(windows, target_os = "linux"))]
const PLAYBACK_PERMISSION: &str = "spotify.playback";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum PlaybackAction {
    Status,
    Previous,
    Play,
    Pause,
    Next,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Playback {
    playing: Option<bool>,
    can_previous: bool,
    can_toggle: bool,
    can_next: bool,
}

#[derive(Serialize)]
pub(super) struct Track {
    title: String,
    artist: String,
}

#[cfg(any(windows, target_os = "linux"))]
pub(super) fn install(
    workspace: &omninote_workspace_core::Workspace,
) -> Result<(), omninote_workspace_core::WorkspaceError> {
    if workspace
        .root()
        .join("extensions")
        .join(EXTENSION_ID)
        .exists()
    {
        return Ok(());
    }
    workspace.install_extension(
        EXTENSION_ID,
        &[
            (
                "extension.json".into(),
                include_bytes!("../../../examples/spotify-controls/extension.json").to_vec(),
            ),
            (
                "extension.js".into(),
                include_bytes!("../../../examples/spotify-controls/extension.js").to_vec(),
            ),
        ],
    )
}

#[cfg(any(windows, target_os = "linux"))]
fn playback_granted(extensions: &[serde_json::Value]) -> bool {
    extensions.iter().any(|entry| {
        entry["manifest"]["id"] == EXTENSION_ID
            && entry["enabled"] == true
            && entry["grantedPermissions"]
                .as_array()
                .is_some_and(|permissions| {
                    permissions
                        .iter()
                        .any(|permission| permission == PLAYBACK_PERMISSION)
                })
    })
}

#[cfg(any(windows, target_os = "linux"))]
fn require_playback_grant(state: &WorkspaceState) -> Result<(), String> {
    let extensions = state
        .0
        .lock()
        .map_err(|_| "Workspace lock failed")?
        .list_extensions()
        .map_err(|error| error.to_string())?;
    if playback_granted(&extensions) {
        Ok(())
    } else {
        Err("Enable Spotify in Extensions to use playback controls.".into())
    }
}

#[tauri::command]
pub(super) async fn spotify_playback(
    state: State<'_, WorkspaceState>,
    action: PlaybackAction,
) -> Result<Option<Playback>, String> {
    #[cfg(any(windows, target_os = "linux"))]
    {
        require_playback_grant(&state)?;
        tauri::async_runtime::spawn_blocking(move || read_playback(action))
            .await
            .map_err(|_| "Spotify playback is unavailable.".to_owned())?
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (state, action);
        Err("Spotify playback controls are available on Windows and Linux.".into())
    }
}

#[tauri::command]
pub(super) async fn spotify_track(
    state: State<'_, WorkspaceState>,
) -> Result<Option<Track>, String> {
    #[cfg(any(windows, target_os = "linux"))]
    {
        require_playback_grant(&state)?;
        tauri::async_runtime::spawn_blocking(read_track)
            .await
            .map_err(|_| "Spotify track details are unavailable.".to_owned())?
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = state;
        Err("Spotify playback controls are available on Windows and Linux.".into())
    }
}

#[cfg(windows)]
fn read_playback(action: PlaybackAction) -> Result<Option<Playback>, String> {
    with_spotify_session(|session| playback(session, action))
}

#[cfg(windows)]
fn read_track() -> Result<Option<Track>, String> {
    with_spotify_session(track)
}

#[cfg(windows)]
fn is_spotify(id: &str) -> bool {
    [
        "Spotify",
        "Spotify.exe",
        "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
    ]
    .iter()
    .any(|spotify_id| id.eq_ignore_ascii_case(spotify_id))
}

#[cfg(windows)]
fn unavailable(_: windows::core::Error) -> String {
    "Windows could not read or control Spotify playback.".to_owned()
}

#[cfg(windows)]
fn confirmed_playing(status: Status) -> Option<bool> {
    match status {
        Status::Playing => Some(true),
        Status::Paused | Status::Stopped | Status::Opened => Some(false),
        _ => None,
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn confirm_playback(
    mut read_playing: impl FnMut() -> Result<Option<bool>, String>,
    playing: bool,
    timeout: std::time::Duration,
) -> Result<(), String> {
    use std::time::{Duration, Instant};

    let deadline = Instant::now() + timeout;
    loop {
        if read_playing()? == Some(playing) {
            return Ok(());
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err("Spotify did not confirm the playback change.".into());
        }
        std::thread::sleep(remaining.min(Duration::from_millis(80)));
    }
}

#[cfg(windows)]
fn set_playing(session: &Session, playing: bool) -> Result<(), String> {
    let info = session.GetPlaybackInfo().map_err(unavailable)?;
    let current = confirmed_playing(info.PlaybackStatus().map_err(unavailable)?);
    if current == Some(playing) {
        return Ok(());
    }
    let controls = info.Controls().map_err(unavailable)?;
    let request = if playing && controls.IsPlayEnabled().map_err(unavailable)? {
        session.TryPlayAsync()
    } else if !playing && controls.IsPauseEnabled().map_err(unavailable)? {
        session.TryPauseAsync()
    } else if current.is_some() && controls.IsPlayPauseToggleEnabled().map_err(unavailable)? {
        session.TryTogglePlayPauseAsync()
    } else {
        return Err("Spotify is not ready for that playback action.".into());
    };
    if !request
        .and_then(|request| request.join())
        .map_err(unavailable)?
    {
        return Err("Spotify could not perform that playback action.".into());
    }
    confirm_playback(
        || {
            session
                .GetPlaybackInfo()
                .and_then(|info| info.PlaybackStatus())
                .map(confirmed_playing)
                .map_err(unavailable)
        },
        playing,
        std::time::Duration::from_secs(2),
    )
}

#[cfg(windows)]
fn with_spotify_session<T>(
    read: impl FnOnce(&Session) -> Result<T, String>,
) -> Result<Option<T>, String> {
    let _apartment = crate::windows_runtime::Mta::initialize().map_err(unavailable)?;
    let manager = SessionManager::RequestAsync()
        .and_then(|request| request.join())
        .map_err(unavailable)?;
    let sessions = manager.GetSessions().map_err(unavailable)?;
    let session = sessions.into_iter().find(|session| {
        session
            .SourceAppUserModelId()
            .is_ok_and(|id| is_spotify(&id.to_string()))
    });
    session.as_ref().map(read).transpose()
}

#[cfg(windows)]
fn playback(session: &Session, action: PlaybackAction) -> Result<Playback, String> {
    let accepted = match action {
        PlaybackAction::Status => true,
        PlaybackAction::Previous => session
            .TrySkipPreviousAsync()
            .and_then(|request| request.join())
            .map_err(unavailable)?,
        PlaybackAction::Play | PlaybackAction::Pause => {
            set_playing(session, matches!(action, PlaybackAction::Play))?;
            true
        }
        PlaybackAction::Next => session
            .TrySkipNextAsync()
            .and_then(|request| request.join())
            .map_err(unavailable)?,
    };
    if !accepted {
        return Err("Spotify could not perform that playback action.".into());
    }

    let info = session.GetPlaybackInfo().map_err(unavailable)?;
    let controls = info.Controls().map_err(unavailable)?;
    let playing = confirmed_playing(info.PlaybackStatus().map_err(unavailable)?);
    let can_toggle = match playing {
        Some(true) => controls.IsPauseEnabled().map_err(unavailable)?,
        Some(false) => controls.IsPlayEnabled().map_err(unavailable)?,
        None => false,
    } || (playing.is_some()
        && controls.IsPlayPauseToggleEnabled().map_err(unavailable)?);
    Ok(Playback {
        playing,
        can_previous: controls.IsPreviousEnabled().map_err(unavailable)?,
        can_toggle,
        can_next: controls.IsNextEnabled().map_err(unavailable)?,
    })
}

#[cfg(windows)]
fn track(session: &Session) -> Result<Track, String> {
    let media = session
        .TryGetMediaPropertiesAsync()
        .and_then(|request| request.join())
        .map_err(unavailable)?;
    Ok(Track {
        title: media.Title().map_err(unavailable)?.to_string(),
        artist: media.Artist().map_err(unavailable)?.to_string(),
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_selects_spotify_application_sessions() {
        assert!(is_spotify("spotify.exe"));
        assert!(is_spotify("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"));
        assert!(!is_spotify("Chrome"));
        assert!(!is_spotify("Vendor.Music!Spotify"));
    }

    #[test]
    fn playback_requires_the_enabled_spotify_extension_and_its_grant() {
        let entry = json!({ "manifest": { "id": EXTENSION_ID }, "enabled": true, "grantedPermissions": [PLAYBACK_PERMISSION] });
        assert!(playback_granted(&[entry.clone()]));
        let mut denied = entry.clone();
        denied["enabled"] = json!(false);
        assert!(!playback_granted(&[denied]));
        let mut denied = entry.clone();
        denied["grantedPermissions"] = json!([]);
        assert!(!playback_granted(&[denied]));
        let mut denied = entry;
        denied["manifest"]["id"] = json!("example.music");
        assert!(!playback_granted(&[denied]));
    }

    #[test]
    fn waits_through_old_and_transitional_status_before_confirming() {
        use std::time::Duration;

        for (playing, old, new) in [
            (false, Status::Playing, Status::Paused),
            (true, Status::Paused, Status::Playing),
        ] {
            let mut updates = [old, Status::Changing, new].into_iter();
            confirm_playback(
                || Ok(confirmed_playing(updates.next().unwrap())),
                playing,
                Duration::from_secs(1),
            )
            .expect("the stable target state should confirm the change");
            assert_eq!(updates.next(), None);
        }
        assert!(confirm_playback(|| Ok(None), false, Duration::ZERO).is_err());
    }

    #[test]
    #[ignore = "requires a Windows desktop media session manager"]
    fn reads_windows_playback_status_without_changing_it() {
        let playback = with_spotify_session(|session| playback(session, PlaybackAction::Status))
            .expect("Windows media status should be readable");
        println!("Spotify session available: {}", playback.is_some());
    }
}

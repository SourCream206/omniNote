use std::{collections::HashMap, time::Duration};

use zbus::{
    blocking::{connection::Builder, fdo::DBusProxy, proxy, Proxy},
    names::BusName,
    proxy::CacheProperties,
    zvariant::OwnedValue,
};

use super::{confirm_playback, Playback, PlaybackAction, Track};

const SPOTIFY: &str = "org.mpris.MediaPlayer2.spotify";
const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
const PATH: &str = "/org/mpris/MediaPlayer2";
const TIMEOUT: Duration = Duration::from_secs(2);

fn spotify_name<'a>(names: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
    let mut instance = None;
    for name in names {
        if name == SPOTIFY {
            return Some(name);
        }
        if name
            .strip_prefix(SPOTIFY)
            .is_some_and(|suffix| suffix.starts_with('.'))
        {
            instance = Some(name);
        }
    }
    instance
}

fn with_spotify<T>(
    read: impl FnOnce(&Proxy<'_>) -> Result<T, String>,
) -> Result<Option<T>, String> {
    let connection = Builder::session()
        .and_then(|builder| builder.method_timeout(TIMEOUT).build())
        .map_err(unavailable)?;
    let bus = DBusProxy::new(&connection).map_err(unavailable)?;
    let names = bus.list_names().map_err(unavailable)?;
    let Some(name) = spotify_name(names.iter().map(|name| name.as_str())) else {
        return Ok(None);
    };
    let owner = match bus.get_name_owner(BusName::try_from(name).map_err(unavailable)?) {
        Ok(owner) => owner,
        Err(zbus::fdo::Error::NameHasNoOwner(_)) => return Ok(None),
        Err(error) => return Err(unavailable(error)),
    };
    // Target the current process so a session disappearing cannot start another player.
    let player: Proxy<'_> = proxy::Builder::new(&connection)
        .destination(owner.as_str())
        .and_then(|builder| builder.path(PATH))
        .and_then(|builder| builder.interface(PLAYER))
        .and_then(|builder| builder.cache_properties(CacheProperties::No).build())
        .map_err(unavailable)?;
    read(&player).map(Some)
}

fn unavailable(_: impl std::fmt::Display) -> String {
    "Linux could not read or control Spotify playback over D-Bus.".into()
}

fn playing(player: &Proxy<'_>) -> Result<Option<bool>, String> {
    let status: String = player.get_property("PlaybackStatus").map_err(unavailable)?;
    Ok(match status.as_str() {
        "Playing" => Some(true),
        "Paused" | "Stopped" => Some(false),
        _ => None,
    })
}

pub(super) fn read_playback(action: PlaybackAction) -> Result<Option<Playback>, String> {
    with_spotify(|player| {
        let method = match action {
            PlaybackAction::Status => None,
            PlaybackAction::Previous => Some("Previous"),
            PlaybackAction::Play => Some("Play"),
            PlaybackAction::Pause => Some("Pause"),
            PlaybackAction::Next => Some("Next"),
        };
        if let Some(method) = method {
            player.call::<_, _, ()>(method, &()).map_err(unavailable)?;
        }
        match action {
            PlaybackAction::Play => confirm_playback(|| playing(player), true, TIMEOUT)?,
            PlaybackAction::Pause => confirm_playback(|| playing(player), false, TIMEOUT)?,
            _ => {}
        }
        let playing = playing(player)?;
        let can_control: bool = player.get_property("CanControl").map_err(unavailable)?;
        let can_toggle = can_control
            && match playing {
                Some(true) => player.get_property("CanPause").map_err(unavailable)?,
                Some(false) => player.get_property("CanPlay").map_err(unavailable)?,
                None => false,
            };
        Ok(Playback {
            playing,
            can_previous: can_control
                && player.get_property("CanGoPrevious").map_err(unavailable)?,
            can_toggle,
            can_next: can_control && player.get_property("CanGoNext").map_err(unavailable)?,
        })
    })
}

pub(super) fn read_track() -> Result<Option<Track>, String> {
    with_spotify(|player| {
        let mut metadata: HashMap<String, OwnedValue> =
            player.get_property("Metadata").map_err(unavailable)?;
        let title = metadata
            .remove("xesam:title")
            .and_then(|value| String::try_from(value).ok())
            .unwrap_or_default();
        let artist = metadata
            .remove("xesam:artist")
            .and_then(|value| Vec::<String>::try_from(value).ok())
            .unwrap_or_default()
            .join(", ");
        Ok(Track { title, artist })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use zbus::zvariant::{Str, Value};

    struct TestPlayer {
        playing: bool,
        track: u8,
    }

    #[zbus::interface(name = "org.mpris.MediaPlayer2.Player")]
    impl TestPlayer {
        fn play(&mut self) {
            self.playing = true;
        }

        fn pause(&mut self) {
            self.playing = false;
        }

        fn next(&mut self) {
            self.track += 1;
        }

        fn previous(&mut self) {
            self.track -= 1;
        }

        #[zbus(property)]
        fn playback_status(&self) -> &str {
            if self.playing {
                "Playing"
            } else {
                "Paused"
            }
        }

        #[zbus(property)]
        fn metadata(&self) -> HashMap<String, OwnedValue> {
            HashMap::from([
                (
                    "xesam:title".into(),
                    OwnedValue::from(Str::from(format!("Track {}", self.track))),
                ),
                (
                    "xesam:artist".into(),
                    OwnedValue::try_from(Value::from(vec!["Artist", "Guest"])).unwrap(),
                ),
            ])
        }

        #[zbus(property)]
        fn can_control(&self) -> bool {
            true
        }
        #[zbus(property)]
        fn can_play(&self) -> bool {
            true
        }
        #[zbus(property)]
        fn can_pause(&self) -> bool {
            true
        }
        #[zbus(property)]
        fn can_go_next(&self) -> bool {
            true
        }
        #[zbus(property)]
        fn can_go_previous(&self) -> bool {
            self.track > 1
        }
    }

    #[test]
    #[ignore = "run with dbus-run-session on Linux"]
    fn reads_and_controls_a_spotify_mpris_player() {
        assert!(read_playback(PlaybackAction::Status).unwrap().is_none());
        let _service = Builder::session()
            .unwrap()
            .name(SPOTIFY)
            .unwrap()
            .serve_at(
                PATH,
                TestPlayer {
                    playing: false,
                    track: 1,
                },
            )
            .unwrap()
            .build()
            .unwrap();

        let initial = read_playback(PlaybackAction::Status).unwrap().unwrap();
        assert_eq!(initial.playing, Some(false));
        assert!(initial.can_toggle && initial.can_next && !initial.can_previous);
        assert_eq!(
            read_playback(PlaybackAction::Play)
                .unwrap()
                .unwrap()
                .playing,
            Some(true)
        );
        assert_eq!(
            read_playback(PlaybackAction::Pause)
                .unwrap()
                .unwrap()
                .playing,
            Some(false)
        );
        assert!(
            read_playback(PlaybackAction::Next)
                .unwrap()
                .unwrap()
                .can_previous
        );
        let track = read_track().unwrap().unwrap();
        assert_eq!(track.title, "Track 2");
        assert_eq!(track.artist, "Artist, Guest");
        assert!(
            !read_playback(PlaybackAction::Previous)
                .unwrap()
                .unwrap()
                .can_previous
        );
        assert_eq!(read_track().unwrap().unwrap().title, "Track 1");
    }

    #[test]
    fn finds_only_spotify_desktop_sessions() {
        let instance = "org.mpris.MediaPlayer2.spotify.instance42";
        let unrelated = [
            "org.mpris.MediaPlayer2.chromium",
            "org.mpris.MediaPlayer2.spotifyd",
            "org.mpris.MediaPlayer2.firefox.spotify",
        ];
        assert_eq!(spotify_name(unrelated), None);
        assert_eq!(
            spotify_name(unrelated.into_iter().chain([instance])),
            Some(instance)
        );
        assert_eq!(spotify_name([instance, SPOTIFY]), Some(SPOTIFY));
    }
}

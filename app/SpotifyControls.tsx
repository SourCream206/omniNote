import { useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import type { SpotifyAction, SpotifyPlayback, SpotifyTrack } from './types';

export const SPOTIFY_EXTENSION = 'omninote.spotify';
export const SPOTIFY_OPEN_COMMAND = 'omninote.spotify.open';
export const SPOTIFY_PERMISSION = 'spotify.playback';

function SpotifyIcon() {
  return <svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#1ed760" />
    <path d="M5 9c4.4-1.4 9.7-1 14 1.5M6.2 12.7c3.7-1.1 7.7-.7 11.3 1.2M7.4 16.2c2.9-.8 6.1-.5 8.8 1"
      fill="none" stroke="#102418" strokeWidth="1.75" strokeLinecap="round" />
  </svg>;
}

export default function SpotifyControls({ open, onOpen, onClose }: { open: boolean; onOpen(): void; onClose(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) onClose();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, onClose]);

  return <div className="spotify-controls" ref={root}>
    <button ref={trigger} type="button" className="spotify-trigger" aria-label="Spotify controls" title="Spotify controls"
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={open ? onClose : onOpen}>
      <SpotifyIcon />
    </button>
    {open && <Player id={panelId} onClose={() => { onClose(); trigger.current?.focus(); }} />}
  </div>;
}

function Player({ id, onClose }: { id: string; onClose(): void }) {
  const [playback, setPlayback] = useState<SpotifyPlayback | null>();
  const [track, setTrack] = useState<SpotifyTrack | null>(null);
  const [pending, setPending] = useState<Exclude<SpotifyAction, 'status'> | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const hasPlayback = Boolean(playback);
  const busy = pending !== null;

  useEffect(() => {
    if (pending) return;
    let active = true;
    let timer: number;
    async function refresh() {
      try {
        const result = await window.whiteboard.spotifyPlayback('status');
        if (active) { setPlayback(result); setStatusError(false); }
      } catch {
        if (active) setStatusError(true);
      }
      if (active) timer = window.setTimeout(refresh, 600);
    }
    void refresh();
    return () => { active = false; window.clearTimeout(timer); };
  }, [pending]);

  useEffect(() => {
    if (!hasPlayback) { setTrack(null); return; }
    let active = true;
    let timer: number;
    async function refreshTrack() {
      try {
        const result = await window.whiteboard.spotifyTrack();
        if (active) setTrack(result);
      } catch { /* Keep the last title while Windows refreshes track details. */ }
      if (active) timer = window.setTimeout(refreshTrack, 850);
    }
    void refreshTrack();
    return () => { active = false; window.clearTimeout(timer); };
  }, [hasPlayback]);

  async function control(action: Exclude<SpotifyAction, 'status'>) {
    setPending(action);
    setActionError(false);
    try {
      setPlayback(await window.whiteboard.spotifyPlayback(action));
      setStatusError(false);
    } catch {
      setActionError(true);
    } finally {
      setPending(null);
    }
  }

  const title = statusError ? 'Spotify controls unavailable' : (playback && track?.title) || (
    playback === undefined ? 'Checking Spotify…' : playback ? 'Spotify' : 'Open Spotify and start a song'
  );
  const playing = pending === 'play' ? true : pending === 'pause' ? false : playback?.playing;
  const changing = playing === null;
  const playLabel = changing ? 'Playback changing' : playing ? 'Pause' : 'Play';
  return <section id={id} className="spotify-player" role="dialog" aria-label="Spotify playback">
    <header className="spotify-player-heading">
      <span><SpotifyIcon /> Spotify</span>
      <button type="button" className="icon-button small" aria-label="Close Spotify controls" onClick={onClose}><X size={15} /></button>
    </header>
    <div className="spotify-track" aria-live="polite">
      <strong title={title}>{title}</strong>
      {!statusError && playback && track?.artist && <span title={track.artist}>{track.artist}</span>}
    </div>
    <div className="spotify-transport" aria-busy={busy || undefined}>
      <button type="button" aria-label="Previous track" title="Previous track" disabled={statusError || busy || !playback?.canPrevious} onClick={() => void control('previous')}><SkipBack size={17} /></button>
      <button type="button" className="spotify-play" aria-label={playLabel} title={playLabel} disabled={statusError || busy || changing || !playback?.canToggle} onClick={() => void control(playing ? 'pause' : 'play')}>
        {changing ? <LoaderCircle size={18} /> : playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
      <button type="button" aria-label="Next track" title="Next track" disabled={statusError || busy || !playback?.canNext} onClick={() => void control('next')}><SkipForward size={17} /></button>
    </div>
    {actionError && <p role="status">Spotify couldn’t perform that action.</p>}
  </section>;
}

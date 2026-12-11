import Hls from 'hls.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Captions,
  Check,
  Copy,
  Layers,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  SkipForward,
  SlidersHorizontal,
  Tv,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { SubtitleOverlay } from '../components/player/SubtitleOverlay';
import type { StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import {
  buildStreamProxyUrl,
  buildSubtitleProxyUrl,
  fetchMetaFromAddons,
  fetchStreamsFromAddon,
  fetchSubtitlesFromAddons,
  addonSupportsResource,
} from '../lib/addons';
import {
  computePartyCorrection,
  createWatchParty,
  expectedPartyPositionMs,
  heartbeatWatchParty,
  joinWatchParty,
  listPartyChatMessages,
  sendPartyChatMessage,
  updateWatchPartyPlayback,
} from '../lib/party';
import { fetchIntroDbSegments, type IntroDbSegments } from '../lib/tmdb';
import { scrobbleTrakt } from '../lib/trakt';
import { parseVttCues, type SubtitleCue } from '../lib/vttParser';
import type { MetaVideo, NormalizedStream, PartyChatMessage, SubtitleTrack } from '../types/nuvio';
import './PlayerPage.css';

interface PlayerNavState {
  target: StreamPickerTarget;
  playUrl: string;
  chosenStream?: NormalizedStream;
  allStreams?: NormalizedStream[];
}

type SidePanel = 'sources' | 'subtitles' | 'audio' | 'episodes' | 'party' | null;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PlayerPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state as PlayerNavState | null;

  const {
    addons,
    activeParty,
    activeProfile,
    integrationSettings,
    playerSettings,
    saveProgress,
    setActiveParty,
    showToast,
    toggleWatched,
    updatePlayerSettings,
    user,
    watchProgress,
  } = useNuvio();

  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const [target, setTarget] = useState<StreamPickerTarget | null>(navState?.target || null);
  const [rawStreamUrl, setRawStreamUrl] = useState<string>(navState?.playUrl || '');
  const [activeStream, setActiveStream] = useState<NormalizedStream | undefined>(navState?.chosenStream);
  const [streams, setStreams] = useState<NormalizedStream[]>(navState?.allStreams || []);
  const [usingProxy, setUsingProxy] = useState<boolean>(
    Boolean(navState?.chosenStream?.headers && Object.keys(navState.chosenStream.headers).length > 0),
  );

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(playerSettings.defaultVolume);
  const [muted, setMuted] = useState(false);
  const [boostPct, setBoostPct] = useState(100);
  const [speed, setSpeed] = useState(playerSettings.defaultSpeed);
  const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [sidePanel, setSidePanel] = useState<SidePanel>(null);

  // Subtitles
  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('off');
  const [subCues, setSubCues] = useState<SubtitleCue[]>([]);
  const [subOffsetSec, setSubOffsetSec] = useState(0);
  const [loadingSubs, setLoadingSubs] = useState(false);

  // Embedded HLS audio tracks
  const [hlsAudioTracks, setHlsAudioTracks] = useState<Array<{ id: number; name: string; lang?: string }>>([]);
  const [activeAudioTrackId, setActiveAudioTrackId] = useState<number>(0);

  // Episodes & IntroDB
  const [seriesEpisodes, setSeriesEpisodes] = useState<MetaVideo[]>([]);
  const [introSegments, setIntroSegments] = useState<IntroDbSegments>({});
  const [hoverTime, setHoverTime] = useState<{ xPct: number; sec: number } | null>(null);

  // Watch Party inside player
  const [partyJoinCode, setPartyJoinCode] = useState('');
  const [partyChat, setPartyChat] = useState<PartyChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const partySeqRef = useRef(1);

  const resolvedPlayUrl = useMemo(() => {
    if (!rawStreamUrl) return '';
    if (usingProxy || /\.m3u8($|\?)/i.test(rawStreamUrl)) {
      return buildStreamProxyUrl(rawStreamUrl, activeStream?.headers);
    }
    return rawStreamUrl;
  }, [rawStreamUrl, usingProxy, activeStream?.headers]);

  const scheduleHideHud = useCallback(() => {
    setHudVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!sidePanel) {
      hideTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
      }, 3200);
    }
  }, [sidePanel]);

  useEffect(() => {
    scheduleHideHud();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [scheduleHideHud]);

  // Redirect if opened directly without target
  useEffect(() => {
    if (!target || !rawStreamUrl) {
      navigate('/', { replace: true });
    }
  }, [target, rawStreamUrl, navigate]);

  // Attach media source (HLS.js or native <video>)
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolvedPlayUrl) return;

    setErrorMsg(null);
    setBuffering(true);
    setHlsAudioTracks([]);

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const isHls = /\.m3u8($|\?)/i.test(rawStreamUrl) || resolvedPlayUrl.includes('.m3u8');
    const saved = target ? watchProgress.find((p) => p.videoId === target.videoId) : undefined;
    const resumeSec =
      saved && saved.durationMs > 0 && saved.positionMs / saved.durationMs < 0.92
        ? Math.max(0, saved.positionMs / 1000)
        : 0;

    const applyResumeAndPlay = () => {
      if (resumeSec > 5 && video.duration && resumeSec < video.duration - 10) {
        video.currentTime = resumeSec;
      }
      video.playbackRate = speed;
      video.volume = volume;
      void video.play().catch(() => undefined);
    };

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
      });
      hlsRef.current = hls;
      hls.loadSource(resolvedPlayUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setBuffering(false);
        setHlsAudioTracks(
          hls.audioTracks.map((t, i) => ({
            id: i,
            name: t.name || t.lang || `Track ${i + 1}`,
            lang: t.lang,
          })),
        );
        applyResumeAndPlay();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          if (!usingProxy) {
            setUsingProxy(true);
          } else {
            setBuffering(false);
            setErrorMsg(`Playback error (${data.details}). Try another source from Sources.`);
          }
        }
      });
    } else {
      video.src = resolvedPlayUrl;
      const onLoadedMeta = () => {
        setBuffering(false);
        applyResumeAndPlay();
      };
      const onErr = () => {
        if (!usingProxy) {
          setUsingProxy(true);
        } else {
          setBuffering(false);
          setErrorMsg('Browser could not decode this stream URL. Select another source from Sources.');
        }
      };
      video.addEventListener('loadedmetadata', onLoadedMeta, { once: true });
      video.addEventListener('error', onErr, { once: true });
      return () => {
        video.removeEventListener('loadedmetadata', onLoadedMeta);
        video.removeEventListener('error', onErr);
      };
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [resolvedPlayUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load subtitles, series episodes, and IntroDB segments
  useEffect(() => {
    if (!target) return;
    let cancelled = false;

    const embedded = activeStream?.subtitles || [];
    setLoadingSubs(true);
    fetchSubtitlesFromAddons(addons, target.contentType, target.videoId)
      .then((addonSubs) => {
        if (!cancelled) setSubtitles([...embedded, ...addonSubs]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });

    const imdbId = target.contentId.startsWith('tt') ? target.contentId : undefined;
    void fetchIntroDbSegments(imdbId, target.season, target.episode).then((seg) => {
      if (!cancelled) setIntroSegments(seg);
    });

    if (target.contentType === 'series') {
      void fetchMetaFromAddons(addons, 'series', target.contentId).then((meta) => {
        if (!cancelled && meta?.videos) {
          setSeriesEpisodes(meta.videos);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [target, addons, activeStream]);

  // Save watch progress periodically & mark watched at >= 90%
  const persistCurrentProgress = useCallback(() => {
    const video = videoRef.current;
    if (!video || !target || !Number.isFinite(video.duration) || video.duration <= 0) return;

    const posMs = Math.round(video.currentTime * 1000);
    const durMs = Math.round(video.duration * 1000);
    if (posMs < 3000) return;

    saveProgress({
      progressKey: `${target.contentId}:${target.videoId}`,
      contentId: target.contentId,
      contentType: target.contentType,
      videoId: target.videoId,
      season: target.season,
      episode: target.episode,
      positionMs: posMs,
      durationMs: durMs,
      lastUpdatedEpochMs: Date.now(),
      title: target.title,
      poster: target.poster,
      background: target.background,
      episodeTitle: target.subtitle,
    });

    if (posMs / durMs >= 0.9) {
      toggleWatched({
        id: target.contentId,
        type: target.contentType,
        name: target.title,
        season: target.season,
        episode: target.episode,
        markedAtEpochMs: Date.now(),
      });
    }
  }, [target, saveProgress, toggleWatched]);

  useEffect(() => {
    const interval = window.setInterval(persistCurrentProgress, 10_000);
    return () => {
      window.clearInterval(interval);
      persistCurrentProgress();
    };
  }, [persistCurrentProgress]);

  // Web Audio API volume boost
  const applyBoost = (nextPct: number) => {
    setBoostPct(nextPct);
    const video = videoRef.current;
    if (!video) return;
    if (nextPct > 100 && !gainNodeRef.current) {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaElementSource(video);
        const gain = ctx.createGain();
        src.connect(gain);
        gain.connect(ctx.destination);
        audioCtxRef.current = ctx;
        gainNodeRef.current = gain;
      } catch {
        // Cross-origin media element source cannot be tapped without CORS
      }
    }
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = nextPct / 100;
    }
  };

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play();
      if (integrationSettings.traktAccessToken && target) {
        void scrobbleTrakt('start', integrationSettings.traktClientId, integrationSettings.traktAccessToken, {
          type: target.contentType === 'series' ? 'episode' : 'movie',
          imdbId: target.contentId,
          season: target.season,
          episode: target.episode,
          progress: duration > 0 ? (video.currentTime / duration) * 100 : 0,
        });
      }
    } else {
      video.pause();
      persistCurrentProgress();
    }
  }, [duration, integrationSettings, persistCurrentProgress, target]);

  const seekTo = useCallback((sec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(video.duration || sec, sec));
    video.currentTime = clamped;
    setCurrentTime(clamped);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      void el.requestFullscreen().catch(() => undefined);
    } else {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

      scheduleHideHud();
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime || 0) - 10);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime || 0) + 10);
      } else if (e.key.toLowerCase() === 'm') {
        setMuted((v) => {
          const next = !v;
          if (videoRef.current) videoRef.current.muted = next;
          return next;
        });
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'c') {
        setSidePanel((p) => (p === 'subtitles' ? null : 'subtitles'));
      } else if (e.key === 'Escape') {
        if (sidePanel) setSidePanel(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [scheduleHideHud, seekTo, sidePanel, toggleFullscreen, togglePlay]);

  // Select & load subtitle track
  const handleSelectSubtitle = async (track: SubtitleTrack | 'off') => {
    if (track === 'off') {
      setActiveSubId('off');
      setSubCues([]);
      return;
    }
    setActiveSubId(track.id);
    try {
      const res = await fetch(buildSubtitleProxyUrl(track.url));
      if (!res.ok) throw new Error('Subtitle failed to load');
      const vtt = await res.text();
      const cues = parseVttCues(vtt);
      setSubCues(cues);
      showToast(`Loaded subtitles (${cues.length} cues)`, 'success');
    } catch {
      showToast('Could not load subtitle track', 'error');
    }
  };

  const handleLocalSubtitleUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const normalized = text.startsWith('WEBVTT')
        ? text
        : 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
      const cues = parseVttCues(normalized);
      setSubCues(cues);
      setActiveSubId(`local:${file.name}`);
      showToast(`Loaded ${file.name}`, 'success');
    };
    reader.readAsText(file);
  };

  // Watch Party Sync Heartbeat
  useEffect(() => {
    if (!activeParty) return;
    const timer = window.setInterval(async () => {
      try {
        const snap = await heartbeatWatchParty(activeParty.id);
        setActiveParty(snap);
        const msgs = await listPartyChatMessages(activeParty.id);
        setPartyChat(msgs);

        const video = videoRef.current;
        if (snap.playback && video && snap.playback.member_id !== snap.member_id) {
          if (video.paused !== snap.playback.paused) {
            if (snap.playback.paused) video.pause();
            else void video.play().catch(() => undefined);
          }
          const expectedMs = expectedPartyPositionMs(snap.playback, Date.now(), video.duration * 1000);
          const corr = computePartyCorrection(video.currentTime * 1000, expectedMs, snap.playback, false);
          if (corr.type === 'seek') {
            video.currentTime = corr.positionMs / 1000;
          } else if (corr.type === 'nudge') {
            video.playbackRate = corr.rate;
          }
        }
      } catch {
        // Ignore transient sync failures
      }
    }, 3500);
    return () => window.clearInterval(timer);
  }, [activeParty, setActiveParty]);

  const broadcastPartyState = (pausedState: boolean, posSec: number) => {
    if (!activeParty) return;
    partySeqRef.current += 1;
    void updateWatchPartyPlayback(activeParty.id, {
      paused: pausedState,
      position_ms: Math.round(posSec * 1000),
      rate: speed,
      at: Date.now(),
      seq: partySeqRef.current,
      media_key: activeParty.media?.key,
      member_id: activeParty.member_id,
    }).catch(() => undefined);
  };

  // Determine next episode
  const nextEpisode = useMemo(() => {
    if (!target || target.contentType !== 'series' || seriesEpisodes.length === 0) return null;
    const idx = seriesEpisodes.findIndex((v) => v.id === target.videoId);
    if (idx < 0 || idx + 1 >= seriesEpisodes.length) return null;
    return seriesEpisodes[idx + 1];
  }, [target, seriesEpisodes]);

  const switchToEpisode = async (ep: MetaVideo) => {
    if (!target) return;
    const s = ep.season ?? 1;
    const e = ep.episode ?? ep.number ?? 1;
    const nextTarget: StreamPickerTarget = {
      ...target,
      videoId: ep.id,
      subtitle: `S${s} · E${e} — ${ep.title || ep.name || ''}`,
      season: s,
      episode: e,
    };
    setTarget(nextTarget);
    setSidePanel(null);
    setBuffering(true);
    const streamAddons = addons.filter((a) => a.enabled && addonSupportsResource(a.manifest, 'stream', 'series', ep.id));
    for (const addon of streamAddons) {
      const list = await fetchStreamsFromAddon(addon, 'series', ep.id).catch(() => []);
      const playable = list.find((st) => Boolean(st.url));
      if (playable?.url) {
        setStreams(list);
        setActiveStream(playable);
        setRawStreamUrl(playable.url);
        return;
      }
    }
    showToast('No direct stream auto-found for next episode', 'info');
  };

  // Skip intro/recap/outro button visibility
  const activeSkipSegment = useMemo(() => {
    const pairs: Array<{ label: string; end: number }> = [];
    if (introSegments.intro && currentTime >= introSegments.intro.start_sec && currentTime < introSegments.intro.end_sec - 1) {
      pairs.push({ label: 'Skip Intro', end: introSegments.intro.end_sec });
    }
    if (introSegments.recap && currentTime >= introSegments.recap.start_sec && currentTime < introSegments.recap.end_sec - 1) {
      pairs.push({ label: 'Skip Recap', end: introSegments.recap.end_sec });
    }
    if (introSegments.outro && currentTime >= introSegments.outro.start_sec && currentTime < introSegments.outro.end_sec - 1) {
      pairs.push({ label: 'Skip Outro', end: introSegments.outro.end_sec });
    }
    return pairs[0] || null;
  }, [introSegments, currentTime]);

  if (!target) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      className={`nuvio-player ${!hudVisible && playing ? 'hide-cursor' : ''}`}
      onMouseMove={scheduleHideHud}
      onClick={() => {
        if (sidePanel) setSidePanel(null);
        else scheduleHideHud();
      }}
    >
      <video
        ref={videoRef}
        style={{ objectFit: fitMode }}
        playsInline
        onPlay={() => {
          setPlaying(true);
          broadcastPartyState(false, videoRef.current?.currentTime || 0);
        }}
        onPause={() => {
          setPlaying(false);
          broadcastPartyState(true, videoRef.current?.currentTime || 0);
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onTimeUpdate={() => {
          const v = videoRef.current;
          if (!v) return;
          setCurrentTime(v.currentTime);
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1));
          }
        }}
        onLoadedMetadata={() => {
          if (videoRef.current) setDuration(videoRef.current.duration || 0);
        }}
        onEnded={() => {
          persistCurrentProgress();
          if (playerSettings.autoPlayNext && nextEpisode) {
            void switchToEpisode(nextEpisode);
          }
        }}
      />

      <SubtitleOverlay
        cues={subCues}
        currentTimeSec={currentTime}
        offsetSec={subOffsetSec}
        fontSize={playerSettings.subtitleFontSize}
        color={playerSettings.subtitleColor}
        bgOpacity={playerSettings.subtitleBgOpacity}
        bottomPercent={playerSettings.subtitleBottomPercent}
      />

      {/* Buffering or Error Center Indicator */}
      {(buffering || errorMsg) && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 15,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: errorMsg ? 'auto' : 'none',
            background: errorMsg ? 'rgba(0,0,0,0.65)' : 'transparent',
            padding: 24,
            textAlign: 'center',
          }}
        >
          {errorMsg ? (
            <div className="nuvio-card" style={{ padding: 24, maxWidth: 440 }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Playback Issue</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16 }}>{errorMsg}</div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
                <button type="button" className="nuvio-btn nuvio-btn-primary" onClick={() => setSidePanel('sources')}>
                  Switch Source
                </button>
                <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => navigate(-1)}>
                  Exit Player
                </button>
              </div>
            </div>
          ) : (
            <Loader2 size={46} className="spin" style={{ color: '#fff', opacity: 0.9 }} />
          )}
        </div>
      )}

      {/* Skip Intro / Recap / Outro Floating Pill */}
      {activeSkipSegment && (
        <button
          type="button"
          className="nuvio-btn nuvio-btn-primary"
          onClick={(e) => {
            e.stopPropagation();
            seekTo(activeSkipSegment.end);
          }}
          style={{
            position: 'absolute',
            right: 28,
            bottom: 120,
            zIndex: 30,
            boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
          }}
        >
          <SkipForward size={16} /> {activeSkipSegment.label}
        </button>
      )}

      <div className="nuvio-player-scrim-top" style={{ opacity: hudVisible ? 1 : 0 }} />
      <div className="nuvio-player-scrim-bottom" style={{ opacity: hudVisible ? 1 : 0 }} />

      {/* Player HUD */}
      <div className={`nuvio-player-hud ${!hudVisible && playing ? 'hidden' : ''}`}>
        {/* Header */}
        <div className="nuvio-player-header" onClick={(e) => e.stopPropagation()}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
            <button
              type="button"
              className="nuvio-player-icon-btn"
              onClick={() => {
                persistCurrentProgress();
                navigate(-1);
              }}
              aria-label="Back"
            >
              <ArrowLeft size={20} />
            </button>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 18, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {target.title}
              </div>
              <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.72)' }}>
                {target.subtitle || activeStream?.addonName || ''}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {activeParty && (
              <span className="nuvio-badge nuvio-badge-accent">Party: {activeParty.code}</span>
            )}
            <button
              type="button"
              className="nuvio-player-icon-btn"
              title="Watch Party"
              onClick={() => setSidePanel((p) => (p === 'party' ? null : 'party'))}
            >
              <Users size={18} />
            </button>
          </div>
        </div>

        {/* Center Transport */}
        <div className="nuvio-player-center" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="nuvio-player-center-btn"
            aria-label="Rewind 10 seconds"
            onClick={() => seekTo(currentTime - 10)}
          >
            <RotateCcw size={26} />
          </button>
          <button
            type="button"
            className="nuvio-player-center-btn play"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={togglePlay}
          >
            {playing ? <Pause size={32} fill="#fff" /> : <Play size={32} fill="#fff" />}
          </button>
          <button
            type="button"
            className="nuvio-player-center-btn"
            aria-label="Forward 10 seconds"
            onClick={() => seekTo(currentTime + 10)}
          >
            <RotateCw size={26} />
          </button>
        </div>

        {/* Bottom Timeline & Controls */}
        <div onClick={(e) => e.stopPropagation()}>
          <div
            className="nuvio-timeline-wrap"
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setHoverTime({ xPct: pct * 100, sec: pct * duration });
            }}
            onMouseLeave={() => setHoverTime(null)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              const nextSec = pct * duration;
              seekTo(nextSec);
              broadcastPartyState(!playing, nextSec);
            }}
          >
            {hoverTime && duration > 0 && (
              <div
                style={{
                  position: 'absolute',
                  left: `${hoverTime.xPct}%`,
                  bottom: 28,
                  transform: 'translateX(-50%)',
                  padding: '4px 8px',
                  borderRadius: 6,
                  background: 'rgba(12,12,16,0.9)',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                {formatTime(hoverTime.sec)}
              </div>
            )}
            <div className="nuvio-timeline-track">
              <div className="nuvio-timeline-buffered" style={{ width: `${bufferedPct}%` }} />
              <div className="nuvio-timeline-fill" style={{ width: `${progressPct}%` }} />
              <div className="nuvio-timeline-thumb" style={{ left: `${progressPct}%` }} />
            </div>
          </div>

          <div className="nuvio-player-bottom-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button type="button" className="nuvio-player-icon-btn" onClick={togglePlay} aria-label="Play/Pause">
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button
                type="button"
                className="nuvio-player-icon-btn"
                aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  if (videoRef.current) videoRef.current.muted = next;
                }}
              >
                {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
              <input
                type="range"
                aria-label="Volume"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setVolume(val);
                  setMuted(val === 0);
                  if (videoRef.current) {
                    videoRef.current.volume = val;
                    videoRef.current.muted = val === 0;
                  }
                }}
                style={{ width: 84, accentColor: 'var(--accent)' }}
              />
              <span style={{ fontSize: 12.5, fontVariantNumeric: 'tabular-nums', color: 'rgba(255,255,255,0.85)' }}>
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="nuvio-pill"
                onClick={() => {
                  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
                  const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
                  setSpeed(next);
                  if (videoRef.current) videoRef.current.playbackRate = next;
                }}
              >
                {speed}x
              </button>

              <button
                type="button"
                className="nuvio-pill"
                onClick={() =>
                  setFitMode((m) => (m === 'contain' ? 'cover' : m === 'cover' ? 'fill' : 'contain'))
                }
              >
                {fitMode === 'contain' ? 'Fit' : fitMode === 'cover' ? 'Zoom' : 'Stretch'}
              </button>

              {nextEpisode && (
                <button
                  type="button"
                  className="nuvio-pill"
                  onClick={() => void switchToEpisode(nextEpisode)}
                >
                  <SkipForward size={14} /> Next Ep
                </button>
              )}

              <button
                type="button"
                className={`nuvio-pill ${sidePanel === 'sources' ? 'active' : ''}`}
                onClick={() => setSidePanel((p) => (p === 'sources' ? null : 'sources'))}
              >
                <Layers size={14} /> Sources
              </button>

              <button
                type="button"
                className={`nuvio-pill ${sidePanel === 'subtitles' ? 'active' : ''}`}
                onClick={() => setSidePanel((p) => (p === 'subtitles' ? null : 'subtitles'))}
              >
                <Captions size={14} /> Subtitles
              </button>

              <button
                type="button"
                className={`nuvio-pill ${sidePanel === 'audio' ? 'active' : ''}`}
                onClick={() => setSidePanel((p) => (p === 'audio' ? null : 'audio'))}
              >
                <SlidersHorizontal size={14} /> Audio
              </button>

              {target.contentType === 'series' && seriesEpisodes.length > 0 && (
                <button
                  type="button"
                  className={`nuvio-pill ${sidePanel === 'episodes' ? 'active' : ''}`}
                  onClick={() => setSidePanel((p) => (p === 'episodes' ? null : 'episodes'))}
                >
                  <Tv size={14} /> Episodes
                </button>
              )}

              {document.pictureInPictureEnabled && (
                <button
                  type="button"
                  className="nuvio-player-icon-btn"
                  title="Picture in Picture"
                  aria-label="Picture in Picture"
                  onClick={() => {
                    if (document.pictureInPictureElement) {
                      void document.exitPictureInPicture();
                    } else if (videoRef.current) {
                      void videoRef.current.requestPictureInPicture().catch(() => undefined);
                    }
                  }}
                >
                  <PictureInPicture2 size={17} />
                </button>
              )}

              <button
                type="button"
                className="nuvio-player-icon-btn"
                title="Fullscreen"
                aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                onClick={toggleFullscreen}
              >
                {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Side Panels */}
      {sidePanel && (
        <aside className="nuvio-player-drawer" onClick={(e) => e.stopPropagation()}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 18px',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 700, textTransform: 'capitalize' }}>{sidePanel}</div>
            <button type="button" onClick={() => setSidePanel(null)}>
              <X size={18} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {sidePanel === 'sources' && (
              <>
                {streams.filter((s) => Boolean(s.url)).map((s) => {
                  const isCurrent = s.url === rawStreamUrl;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        if (s.url) {
                          setActiveStream(s);
                          setRawStreamUrl(s.url);
                          setSidePanel(null);
                        }
                      }}
                      style={{
                        textAlign: 'left',
                        padding: 12,
                        borderRadius: 12,
                        background: isCurrent ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'rgba(255,255,255,0.05)',
                        border: isCurrent ? '1px solid var(--accent)' : '1px solid var(--border)',
                      }}
                    >
                      <div style={{ fontSize: 13, fontWeight: 700 }}>{s.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{s.description}</div>
                    </button>
                  );
                })}
                {streams.filter((s) => Boolean(s.url)).length === 0 && (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>No alternate direct sources loaded.</div>
                )}
              </>
            )}

            {sidePanel === 'subtitles' && (
              <>
                <div className="nuvio-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>Timing Offset: {subOffsetSec >= 0 ? `+${subOffsetSec.toFixed(1)}s` : `${subOffsetSec.toFixed(1)}s`}</span>
                    <button type="button" onClick={() => setSubOffsetSec(0)} style={{ color: 'var(--accent)' }}>
                      Reset
                    </button>
                  </div>
                  <input
                    type="range"
                    min={-10}
                    max={10}
                    step={0.1}
                    value={subOffsetSec}
                    onChange={(e) => setSubOffsetSec(Number(e.target.value))}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>Font Size: {playerSettings.subtitleFontSize}px</span>
                    <input
                      type="range"
                      min={16}
                      max={48}
                      step={2}
                      value={playerSettings.subtitleFontSize}
                      onChange={(e) => updatePlayerSettings({ subtitleFontSize: Number(e.target.value) })}
                    />
                  </div>
                  <label className="nuvio-btn nuvio-btn-glass" style={{ height: 34, fontSize: 12, cursor: 'pointer' }}>
                    <Upload size={14} /> Upload Local .SRT / .VTT
                    <input
                      type="file"
                      accept=".srt,.vtt"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLocalSubtitleUpload(f);
                      }}
                    />
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => void handleSelectSubtitle('off')}
                  style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: activeSubId === 'off' ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                    color: activeSubId === 'off' ? 'var(--on-accent)' : '#fff',
                    fontWeight: 600,
                    fontSize: 13,
                  }}
                >
                  Off
                </button>

                {loadingSubs && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Searching subtitle addons...</div>}

                {subtitles.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => void handleSelectSubtitle(sub)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 10,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      background: activeSubId === sub.id ? 'color-mix(in srgb, var(--accent) 20%, transparent)' : 'rgba(255,255,255,0.05)',
                      border: activeSubId === sub.id ? '1px solid var(--accent)' : '1px solid transparent',
                      fontSize: 13,
                    }}
                  >
                    <span>{sub.label || sub.lang}</span>
                    {activeSubId === sub.id && <Check size={14} />}
                  </button>
                ))}
              </>
            )}

            {sidePanel === 'audio' && (
              <>
                <div className="nuvio-card" style={{ padding: 14 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                    Volume Boost: {boostPct}%
                  </div>
                  <input
                    type="range"
                    min={100}
                    max={200}
                    step={10}
                    value={boostPct}
                    onChange={(e) => applyBoost(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>
                {hlsAudioTracks.length > 0 ? (
                  hlsAudioTracks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setActiveAudioTrackId(t.id);
                        if (hlsRef.current) hlsRef.current.audioTrack = t.id;
                      }}
                      style={{
                        textAlign: 'left',
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: activeAudioTrackId === t.id ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                        color: activeAudioTrackId === t.id ? 'var(--on-accent)' : '#fff',
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      {t.name}
                    </button>
                  ))
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Default audio track active.</div>
                )}
              </>
            )}

            {sidePanel === 'episodes' && (
              <>
                {seriesEpisodes.map((ep) => {
                  const isCurr = ep.id === target.videoId;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => void switchToEpisode(ep)}
                      style={{
                        textAlign: 'left',
                        padding: 10,
                        borderRadius: 10,
                        background: isCurr ? 'color-mix(in srgb, var(--accent) 20%, transparent)' : 'rgba(255,255,255,0.05)',
                        border: isCurr ? '1px solid var(--accent)' : '1px solid transparent',
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)' }}>
                        S{ep.season ?? 1} · E{ep.episode ?? ep.number ?? 1}
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
                        {ep.title || ep.name || `Episode ${ep.episode ?? ep.number}`}
                      </div>
                    </button>
                  );
                })}
              </>
            )}

            {sidePanel === 'party' && (
              <>
                {!user ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                    Sign in with a Nuvio account to host or join Watch Parties.
                  </div>
                ) : activeParty ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
                    <div className="nuvio-card" style={{ padding: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>ROOM CODE</div>
                        <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>{activeParty.code}</div>
                      </div>
                      <button
                        type="button"
                        className="nuvio-btn nuvio-btn-glass"
                        style={{ height: 32 }}
                        onClick={() => {
                          void navigator.clipboard.writeText(activeParty.code);
                          showToast('Copied party code', 'success');
                        }}
                      >
                        <Copy size={13} /> Copy
                      </button>
                    </div>

                    <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {partyChat.map((m) => (
                        <div key={m.id} style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(255,255,255,0.05)' }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)' }}>{m.member_name}</div>
                          <div style={{ fontSize: 13, marginTop: 2 }}>{m.body}</div>
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!chatDraft.trim()) return;
                        await sendPartyChatMessage(activeParty.id, chatDraft);
                        setChatDraft('');
                        const msgs = await listPartyChatMessages(activeParty.id);
                        setPartyChat(msgs);
                      }}
                      style={{ display: 'flex', gap: 8 }}
                    >
                      <input
                        className="nuvio-input"
                        style={{ height: 38 }}
                        placeholder="Send message..."
                        value={chatDraft}
                        onChange={(e) => setChatDraft(e.target.value)}
                      />
                      <button type="submit" className="nuvio-btn nuvio-btn-primary" style={{ height: 38, padding: '0 12px' }}>
                        <Send size={14} />
                      </button>
                    </form>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <button
                      type="button"
                      className="nuvio-btn nuvio-btn-primary"
                      onClick={async () => {
                        try {
                          const p = await createWatchParty(
                            activeProfile.name,
                            activeProfile.profileIndex,
                            {
                              key: `${target.contentType}:${target.contentId}`,
                              content_id: target.contentId,
                              content_type: target.contentType,
                              title: target.title,
                              poster: target.poster,
                              season: target.season,
                              episode: target.episode,
                            },
                            {
                              paused: !playing,
                              position_ms: Math.round(currentTime * 1000),
                              rate: speed,
                              at: Date.now(),
                              seq: 1,
                            },
                          );
                          setActiveParty(p);
                          showToast(`Party started: ${p.code}`, 'success');
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : 'Failed to start party', 'error');
                        }
                      }}
                    >
                      Create Watch Party
                    </button>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        try {
                          const p = await joinWatchParty(
                            partyJoinCode,
                            activeProfile.name,
                            activeProfile.profileIndex,
                          );
                          setActiveParty(p);
                          showToast(`Joined party ${p.code}`, 'success');
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : 'Failed to join party', 'error');
                        }
                      }}
                      style={{ display: 'flex', gap: 8 }}
                    >
                      <input
                        className="nuvio-input"
                        style={{ height: 38 }}
                        placeholder="Room code"
                        value={partyJoinCode}
                        onChange={(e) => setPartyJoinCode(e.target.value)}
                      />
                      <button type="submit" className="nuvio-btn nuvio-btn-glass" style={{ height: 38 }}>
                        Join
                      </button>
                    </form>
                  </div>
                )}
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

import Hls from 'hls.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Check, Copy, Loader2, Send, SkipForward, Upload } from 'lucide-react';
import { NuvioPlayerSvgSprite } from '../components/icons/NuvioIcons';
import { SubtitleOverlay } from '../components/player/SubtitleOverlay';
import type { StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import {
  addonSupportsResource,
  buildStreamProxyUrl,
  buildSubtitleProxyUrl,
  fetchMetaFromAddons,
  fetchStreamsFromAddon,
  fetchSubtitlesFromAddons,
} from '../lib/addons';
import { parseMkvTracks, parseMp4Tracks } from '../../worker/tracks';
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

type SidePanel = 'sources' | 'subtitles' | 'audio' | 'episodes' | 'info' | 'party' | null;

function isAppleMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh in UA with touch support
  if (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1) {
    return true;
  }
  return false;
}

function buildExternalPlayerLinks(streamUrl: string): Array<{ label: string; href: string }> {
  const encoded = encodeURIComponent(streamUrl);
  return [
    { label: 'Outplayer', href: `outplayer://${streamUrl}` },
    { label: 'VLC', href: `vlc-x-callback://x-callback-url/stream?url=${encoded}` },
    { label: 'Infuse', href: `infuse://x-callback-url/play?url=${encoded}` },
    { label: 'VidHub', href: `open-vidhub://x-callback-url/open?url=${encoded}` },
  ];
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function PlayerPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state as PlayerNavState | null;

  const {
    addons,
    activeParty,
    activeProfile,
    getEnrichedMeta,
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
  const [showRemaining, setShowRemaining] = useState(false);

  // 0..200 slider matching NuvioDesktop controls.html (100 = 100%, 200 = +200% boost)
  const [volumeLevel, setVolumeLevel] = useState(Math.round(playerSettings.defaultVolume * 100));
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(playerSettings.defaultSpeed);
  const [fitMode, setFitMode] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [sidePanel, setSidePanel] = useState<SidePanel>(null);

  const [subtitles, setSubtitles] = useState<SubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('off');
  const [subCues, setSubCues] = useState<SubtitleCue[]>([]);
  const [subOffsetSec, setSubOffsetSec] = useState(0);
  const [loadingSubs, setLoadingSubs] = useState(false);

  const [hlsAudioTracks, setHlsAudioTracks] = useState<Array<{ id: number; name: string; lang?: string }>>([]);
  const [activeAudioTrackId, setActiveAudioTrackId] = useState<number>(0);
  const [containerAudioTracks, setContainerAudioTracks] = useState<
    Array<{
      trackNumber: number;
      language: string;
      languageCode: string;
      name: string;
      codecLabel: string;
      channels?: number;
      isDefault: boolean;
      browserSupported: boolean;
    }>
  >([]);
  const [containerType, setContainerType] = useState<'mkv' | 'mp4' | 'unknown'>('unknown');
  const [tracksLoading, setTracksLoading] = useState(false);
  const [tracksProbeNote, setTracksProbeNote] = useState<string | null>(null);
  const [resolvedDirectUrl, setResolvedDirectUrl] = useState<string | null>(null);
  const [selectedContainerAudioTrack, setSelectedContainerAudioTrack] = useState<number | null>(null);
  const [nativeAudioTracks, setNativeAudioTracks] = useState<
    Array<{ index: number; id: string; label: string; language: string; enabled: boolean }>
  >([]);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [iosUnsupportedMkv, setIosUnsupportedMkv] = useState(false);
  const [sourceFormatFilter, setSourceFormatFilter] = useState<'ALL' | 'MP4_HLS' | 'MP4' | 'HLS' | 'MKV'>('ALL');
  const [sourceDualAudioOnly, setSourceDualAudioOnly] = useState(false);
  const isAppleMobile = useMemo(() => isAppleMobileBrowser(), []);
  const pendingSeekRef = useRef<number | null>(null);

  const [seriesEpisodes, setSeriesEpisodes] = useState<MetaVideo[]>([]);
  const [introSegments, setIntroSegments] = useState<IntroDbSegments>({});

  const [partyJoinCode, setPartyJoinCode] = useState('');
  const [partyChat, setPartyChat] = useState<PartyChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const partySeqRef = useRef(1);

  const resolvedPlayUrl = useMemo(() => {
    if (!rawStreamUrl) return '';
    const effectiveUrl = resolvedDirectUrl || rawStreamUrl;
    if (usingProxy || selectedContainerAudioTrack !== null || /\.m3u8($|\?)/i.test(rawStreamUrl)) {
      return buildStreamProxyUrl(effectiveUrl, activeStream?.headers, selectedContainerAudioTrack ?? undefined);
    }
    return rawStreamUrl;
  }, [rawStreamUrl, resolvedDirectUrl, usingProxy, activeStream?.headers, selectedContainerAudioTrack]);

  // Reset and probe MKV/MP4 container audio tracks whenever the raw stream URL changes
  useEffect(() => {
    setSelectedContainerAudioTrack(null);
    setContainerAudioTracks([]);
    setNativeAudioTracks([]);
    setContainerType('unknown');
    setTracksProbeNote(null);
    setResolvedDirectUrl(null);
    if (!rawStreamUrl || /\.m3u8($|\?)/i.test(rawStreamUrl)) {
      setTracksLoading(false);
      return;
    }
    let cancelled = false;
    setTracksLoading(true);

    const probeDirectInBrowser = async (): Promise<{
      container: 'mkv' | 'mp4' | 'unknown';
      audioTracks: Array<{
        trackNumber: number;
        language: string;
        languageCode: string;
        name: string;
        codecLabel: string;
        channels?: number;
        isDefault: boolean;
        browserSupported: boolean;
      }>;
      directUrl?: string;
    } | null> => {
      try {
        const res = await fetch(rawStreamUrl, {
          method: 'GET',
          headers: { Range: 'bytes=0-262143' },
          mode: 'cors',
          redirect: 'follow',
        });
        if (!res.ok) return null;
        const finalUrl = res.url || rawStreamUrl;
        if (finalUrl.toLowerCase().includes('slate.')) return null;

        const cr = res.headers.get('Content-Range');
        let totalSize: number | null = null;
        if (cr) {
          const m = cr.match(/bytes\s+\d+-\d+\/(\d+)/i);
          if (m) totalSize = Number(m[1]);
        }
        const headBytes = new Uint8Array(await res.arrayBuffer());
        let parsed = parseMkvTracks(headBytes, 0);
        if (parsed && parsed.audioTracks.length === 0 && parsed.seekTracksOffset && parsed.seekTracksOffset > 0) {
          const fetchLen = Math.min(262_144, Math.max(65_536, (parsed.seekTracksSize || 65_536) + 4096));
          const r2 = await fetch(finalUrl, {
            method: 'GET',
            headers: { Range: `bytes=${parsed.seekTracksOffset}-${parsed.seekTracksOffset + fetchLen - 1}` },
            mode: 'cors',
          });
          if (r2.ok) {
            const tailParsed = parseMkvTracks(new Uint8Array(await r2.arrayBuffer()), parsed.seekTracksOffset);
            if (tailParsed && tailParsed.audioTracks.length > 0) parsed = tailParsed;
          }
        }
        if (!parsed) {
          parsed = parseMp4Tracks(headBytes, 0);
          if (parsed && parsed.moovOffset !== undefined && parsed.moovSize && parsed.moovSize <= 8 * 1024 * 1024) {
            const r2 = await fetch(finalUrl, {
              method: 'GET',
              headers: { Range: `bytes=${parsed.moovOffset}-${parsed.moovOffset + parsed.moovSize - 1}` },
              mode: 'cors',
            });
            if (r2.ok) {
              const fullParsed = parseMp4Tracks(new Uint8Array(await r2.arrayBuffer()), parsed.moovOffset);
              if (fullParsed && fullParsed.audioTracks.length >= parsed.audioTracks.length) parsed = fullParsed;
            }
          } else if (!parsed && totalSize && totalSize > 262_144) {
            const tailStart = Math.max(0, totalSize - 524_288);
            const r2 = await fetch(finalUrl, {
              method: 'GET',
              headers: { Range: `bytes=${tailStart}-${totalSize - 1}` },
              mode: 'cors',
            });
            if (r2.ok) {
              parsed = parseMp4Tracks(new Uint8Array(await r2.arrayBuffer()), tailStart);
            }
          }
        }
        if (parsed && parsed.audioTracks.length > 0) {
          return {
            container: parsed.container,
            audioTracks: parsed.audioTracks.map((t) => ({
              trackNumber: t.trackNumber,
              language: t.language,
              languageCode: t.languageCode,
              name: t.name,
              codecLabel: t.codecLabel,
              channels: t.channels,
              isDefault: t.isDefault,
              browserSupported: t.browserSupported,
            })),
            directUrl: finalUrl,
          };
        }
        return null;
      } catch {
        return null;
      }
    };

    const runProbe = async () => {
      const direct = await probeDirectInBrowser();
      if (cancelled) return;
      if (direct && direct.audioTracks.length > 0) {
        setContainerType(direct.container);
        setContainerAudioTracks(direct.audioTracks);
        if (direct.directUrl) setResolvedDirectUrl(direct.directUrl);
        return;
      }

      const res = await fetch('/api/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawStreamUrl, headers: activeStream?.headers }),
      });
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as {
        container?: 'mkv' | 'mp4' | 'unknown';
        resolvedHost?: string;
        slateTitle?: string;
        slateBody?: string;
        error?: string;
        audioTracks?: Array<{
          trackNumber: number;
          language: string;
          languageCode: string;
          name: string;
          codecLabel: string;
          channels?: number;
          isDefault: boolean;
          browserSupported: boolean;
        }>;
      };
      if (cancelled || !data) return;
      setContainerType(data.container || 'unknown');
      if (Array.isArray(data.audioTracks) && data.audioTracks.length > 0) {
        setContainerAudioTracks(data.audioTracks);
      } else if (data.slateTitle || data.slateBody) {
        setTracksProbeNote(`${data.slateTitle || 'Stream resolver notice'}: ${data.slateBody || ''}`.trim());
      } else if (data.error) {
        setTracksProbeNote(data.error);
      }
    };

    void runProbe()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setTracksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rawStreamUrl, activeStream?.headers]);

  const activeContainerAudioNumber = useMemo(() => {
    if (selectedContainerAudioTrack !== null) return selectedContainerAudioTrack;
    const def = containerAudioTracks.find((t) => t.isDefault) || containerAudioTracks[0];
    return def ? def.trackNumber : null;
  }, [selectedContainerAudioTrack, containerAudioTracks]);

  const activeAudioBadge = useMemo(() => {
    if (hlsAudioTracks.length > 1) {
      const curr = hlsAudioTracks.find((t) => t.id === activeAudioTrackId) || hlsAudioTracks[0];
      return (curr?.lang || curr?.name || '').toUpperCase().slice(0, 3) || null;
    }
    if (containerAudioTracks.length > 0) {
      const curr =
        containerAudioTracks.find((t) => t.trackNumber === activeContainerAudioNumber) || containerAudioTracks[0];
      if (!curr) return null;
      if (curr.languageCode && curr.languageCode !== 'UND' && curr.languageCode !== 'UN') {
        return curr.languageCode;
      }
      return containerAudioTracks.length > 1 ? `T${curr.trackNumber}` : null;
    }
    if (nativeAudioTracks.length > 1) {
      const curr = nativeAudioTracks.find((t) => t.enabled) || nativeAudioTracks[0];
      return (curr?.language || curr?.label || '').toUpperCase().slice(0, 3) || null;
    }
    return null;
  }, [hlsAudioTracks, activeAudioTrackId, containerAudioTracks, activeContainerAudioNumber, nativeAudioTracks]);

  const scheduleHideHud = useCallback(() => {
    setHudVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (!sidePanel && playing) {
      hideTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
      }, 3200);
    }
  }, [sidePanel, playing]);

  useEffect(() => {
    scheduleHideHud();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [scheduleHideHud]);

  useEffect(() => {
    if (!target || !rawStreamUrl) {
      navigate('/', { replace: true });
    }
  }, [target, rawStreamUrl, navigate]);

  const applyVolumeLevel = useCallback((nextLevel: number) => {
    const clamped = Math.max(0, Math.min(200, nextLevel));
    setVolumeLevel(clamped);
    setMuted(clamped === 0);
    const video = videoRef.current;
    if (!video) return;
    video.muted = clamped === 0;
    video.volume = Math.min(1, clamped / 100);
    if (clamped > 100 && !gainNodeRef.current) {
      try {
        const ctx = new AudioContext();
        const src = ctx.createMediaElementSource(video);
        const gain = ctx.createGain();
        src.connect(gain);
        gain.connect(ctx.destination);
        audioCtxRef.current = ctx;
        gainNodeRef.current = gain;
      } catch {
        // Ignore cross-origin WebAudio limitation
      }
    }
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = Math.max(1, clamped / 100);
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !resolvedPlayUrl) return;

    setErrorMsg(null);
    setBuffering(true);
    setNeedsTapToPlay(false);
    setIosUnsupportedMkv(false);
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

    let playStarted = false;
    const applyResumeAndPlay = () => {
      if (playStarted) return;
      playStarted = true;
      setBuffering(false);
      if (pendingSeekRef.current !== null) {
        const seekTo = pendingSeekRef.current;
        pendingSeekRef.current = null;
        if (seekTo > 0 && (!video.duration || seekTo < video.duration - 1)) {
          video.currentTime = seekTo;
        }
      } else if (resumeSec > 5 && video.duration && resumeSec < video.duration - 10) {
        video.currentTime = resumeSec;
      }
      video.playbackRate = speed;
      video.volume = Math.min(1, volumeLevel / 100);
      const p = video.play();
      if (p) {
        p.then(() => {
          setNeedsTapToPlay(false);
          setBuffering(false);
        }).catch(() => {
          // iOS/iPadOS Safari requires a direct user tap for unmuted playback
          setBuffering(false);
          setNeedsTapToPlay(true);
          setHudVisible(true);
        });
      }
    };

    const syncNativeAudioTracks = () => {
      const audioTracksList = (
        video as HTMLVideoElement & {
          audioTracks?: ArrayLike<{ id?: string; label?: string; language?: string; enabled: boolean }>;
        }
      ).audioTracks;
      if (audioTracksList && audioTracksList.length > 0) {
        const items: Array<{ index: number; id: string; label: string; language: string; enabled: boolean }> = [];
        for (let i = 0; i < audioTracksList.length; i += 1) {
          const tr = audioTracksList[i];
          if (!tr) continue;
          items.push({
            index: i,
            id: tr.id || String(i),
            label: tr.label || tr.language || `Track ${i + 1}`,
            language: tr.language || '',
            enabled: Boolean(tr.enabled),
          });
        }
        setNativeAudioTracks(items);
      }
    };

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hlsRef.current = hls;
      hls.loadSource(resolvedPlayUrl);
      hls.attachMedia(video);
      const syncHlsTracks = () => {
        setHlsAudioTracks(
          hls.audioTracks.map((t, i) => ({
            id: i,
            name: t.name || t.lang || `Track ${i + 1}`,
            lang: t.lang,
          })),
        );
        if (typeof hls.audioTrack === 'number' && hls.audioTrack >= 0) {
          setActiveAudioTrackId(hls.audioTrack);
        }
      };
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setBuffering(false);
        syncHlsTracks();
        applyResumeAndPlay();
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, syncHlsTracks);
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (data.fatal) {
          if (!usingProxy) {
            setUsingProxy(true);
          } else {
            setBuffering(false);
            setErrorMsg(`Playback error (${data.details}). Select another source from Sources.`);
          }
        }
      });
    } else {
      video.src = resolvedPlayUrl;
      video.load();
      const onReady = () => {
        setBuffering(false);
        syncNativeAudioTracks();
        applyResumeAndPlay();
      };
      const onErr = () => {
        const looksMkv =
          containerType === 'mkv' ||
          /\.mkv($|\?)/i.test(resolvedDirectUrl || rawStreamUrl) ||
          /\bmkv\b/i.test(`${activeStream?.name || ''} ${activeStream?.description || ''}`);
        if (isAppleMobile && looksMkv) {
          setBuffering(false);
          setIosUnsupportedMkv(true);
          setHudVisible(true);
          return;
        }
        if (!usingProxy) {
          setUsingProxy(true);
        } else {
          setBuffering(false);
          if (isAppleMobile) {
            setIosUnsupportedMkv(true);
            setHudVisible(true);
          } else {
            setErrorMsg('Browser could not decode this stream URL. Select another source from Sources.');
          }
        }
      };
      const stallTimer = window.setTimeout(() => {
        if (video.readyState === 0 && !playStarted) {
          setBuffering(false);
          if (isAppleMobile) {
            setIosUnsupportedMkv(true);
            setHudVisible(true);
          } else {
            setNeedsTapToPlay(true);
            setHudVisible(true);
          }
        }
      }, 14000);
      video.addEventListener('loadedmetadata', onReady, { once: true });
      video.addEventListener('loadeddata', onReady, { once: true });
      video.addEventListener('canplay', onReady, { once: true });
      video.addEventListener('error', onErr, { once: true });
      return () => {
        window.clearTimeout(stallTimer);
        video.removeEventListener('loadedmetadata', onReady);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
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

  useEffect(() => {
    if (!target) return;
    let cancelled = false;

    const enriched = getEnrichedMeta(target.contentType, target.contentId);
    const resolvedImdbId = target.contentId.startsWith('tt') ? target.contentId : enriched?.imdbId;

    const embedded = activeStream?.subtitles || [];
    setLoadingSubs(true);
    fetchSubtitlesFromAddons(addons, target.contentType, target.videoId, undefined, {
      imdbId: resolvedImdbId,
      season: target.season,
      episode: target.episode,
    })
      .then((addonSubs) => {
        if (!cancelled) setSubtitles([...embedded, ...addonSubs]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSubs(false);
      });

    void fetchIntroDbSegments(resolvedImdbId, target.season, target.episode).then((seg) => {
      if (!cancelled) setIntroSegments(seg);
    });

    if (target.contentType === 'series') {
      void fetchMetaFromAddons(addons, 'series', target.contentId).then((meta) => {
        if (!cancelled && meta?.videos) setSeriesEpisodes(meta.videos);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [target, addons, activeStream, getEnrichedMeta]);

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
    const el = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void }) | null;
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!document.fullscreenElement) {
      if (el?.requestFullscreen) {
        void el.requestFullscreen().catch(() => {
          video?.webkitEnterFullscreen?.();
        });
      } else if (el?.webkitRequestFullscreen) {
        void el.webkitRequestFullscreen();
      } else if (video?.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      }
    } else if (document.exitFullscreen) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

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
        const nextMuted = !muted;
        setMuted(nextMuted);
        if (videoRef.current) videoRef.current.muted = nextMuted;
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
  }, [muted, scheduleHideHud, seekTo, sidePanel, toggleFullscreen, togglePlay]);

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

  // On iOS/iPadOS WebKit, native <video> cannot demux MKV containers; surface instant external player / MP4 options
  useEffect(() => {
    if (!isAppleMobile || containerType !== 'mkv') return;
    const v = videoRef.current;
    if (v && v.readyState >= 2) return;
    if (v && v.canPlayType('video/x-matroska')) return;
    setBuffering(false);
    setIosUnsupportedMkv(true);
    setHudVisible(true);
  }, [isAppleMobile, containerType]);

  const iosCompatibleFallbackStream = useMemo(() => {
    if (!isAppleMobile || streams.length <= 1) return null;
    return (
      streams.find((s) => {
        if (!s.url || s.url === rawStreamUrl) return false;
        const text = `${s.url} ${s.name} ${s.description}`.toLowerCase();
        return s.badges.isHls || /\.mp4($|\?)|\.m4v($|\?)|\.m3u8($|\?)|\bmp4\b|\bhls\b/.test(text);
      }) || null
    );
  }, [isAppleMobile, streams, rawStreamUrl]);

  const externalPlayerUrl = resolvedDirectUrl || rawStreamUrl;
  const externalPlayerLinks = useMemo(
    () => (externalPlayerUrl ? buildExternalPlayerLinks(externalPlayerUrl) : []),
    [externalPlayerUrl],
  );

  if (!target) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;

  return (
    <div
      ref={containerRef}
      className={`player ${!hudVisible && playing ? 'chrome-hidden' : ''}`}
      onMouseMove={scheduleHideHud}
      onTouchStart={scheduleHideHud}
      onClick={() => {
        if (sidePanel) setSidePanel(null);
        else scheduleHideHud();
      }}
    >
      <NuvioPlayerSvgSprite />

      <video
        ref={videoRef}
        style={{ objectFit: fitMode }}
        preload="auto"
        playsInline
        x-webkit-airplay="allow"
        onPlay={() => {
          setPlaying(true);
          setNeedsTapToPlay(false);
          setIosUnsupportedMkv(false);
          broadcastPartyState(false, videoRef.current?.currentTime || 0);
        }}
        onPause={() => {
          setPlaying(false);
          setHudVisible(true);
          broadcastPartyState(true, videoRef.current?.currentTime || 0);
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => {
          setBuffering(false);
          setNeedsTapToPlay(false);
        }}
        onCanPlay={() => setBuffering(false)}
        onLoadedData={() => setBuffering(false)}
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

      {(buffering || errorMsg || iosUnsupportedMkv || (needsTapToPlay && !playing)) && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 25,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: errorMsg || iosUnsupportedMkv || (needsTapToPlay && !playing) ? 'auto' : 'none',
            background: errorMsg || iosUnsupportedMkv ? 'rgba(0,0,0,0.72)' : 'transparent',
            padding: 20,
            textAlign: 'center',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {iosUnsupportedMkv ? (
            <div className="nuvio-card" style={{ padding: 22, maxWidth: 460, width: '100%' }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>
                {containerType === 'mkv' ? 'MKV Stream on iPhone / iPad' : 'iOS / iPadOS Playback Notice'}
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 16, lineHeight: 1.45 }}>
                {containerType === 'mkv'
                  ? 'Apple Safari on iPhone and iPad cannot natively decode MKV containers in the browser. Open this exact stream in an iOS player (with all audio tracks & subtitles) or switch to an MP4/HLS source.'
                  : 'Safari on iPhone/iPad could not decode this stream in-browser (likely MKV or an unsupported codec). Open it directly in an iOS player or switch sources.'}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginBottom: 14 }}>
                {externalPlayerLinks.map((ext) => (
                  <a
                    key={ext.label}
                    href={ext.href}
                    className="nuvio-btn nuvio-btn-primary"
                    style={{ fontSize: 13, padding: '8px 14px', textDecoration: 'none' }}
                  >
                    Open in {ext.label}
                  </a>
                ))}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                {iosCompatibleFallbackStream && (
                  <button
                    type="button"
                    className="nuvio-btn nuvio-btn-glass"
                    onClick={() => {
                      setIosUnsupportedMkv(false);
                      setActiveStream(iosCompatibleFallbackStream);
                      setRawStreamUrl(iosCompatibleFallbackStream.url!);
                      setUsingProxy(false);
                    }}
                  >
                    Try MP4 / HLS Source
                  </button>
                )}
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  onClick={() => {
                    setIosUnsupportedMkv(false);
                    setSidePanel('sources');
                  }}
                >
                  Switch Source
                </button>
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-glass"
                  onClick={() => {
                    void navigator.clipboard?.writeText(externalPlayerUrl);
                    showToast('Stream URL copied', 'success');
                  }}
                >
                  Copy URL
                </button>
                <button type="button" className="nuvio-btn nuvio-btn-glass" onClick={() => navigate(-1)}>
                  Back
                </button>
              </div>
            </div>
          ) : errorMsg ? (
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
          ) : needsTapToPlay && !playing ? (
            <button
              type="button"
              className="nuvio-btn nuvio-btn-primary"
              style={{
                padding: '14px 26px',
                borderRadius: 999,
                fontSize: 15,
                fontWeight: 700,
                boxShadow: '0 10px 30px rgba(0,0,0,0.55)',
              }}
              onClick={() => {
                setNeedsTapToPlay(false);
                if (videoRef.current) {
                  void videoRef.current.play().catch(() => {
                    if (isAppleMobile) setIosUnsupportedMkv(true);
                  });
                }
              }}
            >
              Tap to Play
            </button>
          ) : (
            <Loader2 size={46} className="spin" style={{ color: '#fff', opacity: 0.9 }} />
          )}
        </div>
      )}

      {activeSkipSegment && (
        <button
          type="button"
          className="skip-prompt"
          onClick={(e) => {
            e.stopPropagation();
            seekTo(activeSkipSegment.end);
          }}
        >
          <SkipForward size={16} />
          {activeSkipSegment.label}
        </button>
      )}

      <div className="top-gradient" />
      <div className="bottom-gradient" />

      {/* Player Content Chrome matching controls.html */}
      <div className="content">
        <header className="header" onClick={(e) => e.stopPropagation()}>
          {activeParty && <span className="nuvio-badge nuvio-badge-accent">Party: {activeParty.code}</span>}
          <button
            type="button"
            className="header-btn"
            aria-label="Watch Party"
            title="Watch Party"
            onClick={() => setSidePanel((p) => (p === 'party' ? null : 'party'))}
          >
            <svg><use href="#icon-chat" /></svg>
          </button>
          {document.pictureInPictureEnabled && (
            <button
              type="button"
              className="header-btn"
              aria-label="Picture in Picture"
              title="Picture in Picture"
              onClick={() => {
                if (document.pictureInPictureElement) void document.exitPictureInPicture();
                else if (videoRef.current) void videoRef.current.requestPictureInPicture().catch(() => undefined);
              }}
            >
              <svg><use href="#icon-pip" /></svg>
            </button>
          )}
          <button
            type="button"
            className="header-btn"
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            title="Fullscreen"
            onClick={toggleFullscreen}
          >
            <svg><use href={isFullscreen ? '#icon-fullscreen-exit' : '#icon-fullscreen'} /></svg>
          </button>
          <button
            type="button"
            className="header-btn"
            aria-label="Close Player"
            title="Close"
            onClick={() => {
              persistCurrentProgress();
              navigate(-1);
            }}
          >
            <svg><use href="#icon-close" /></svg>
          </button>
        </header>

        <div className="center-controls" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="center-btn side"
            aria-label="Rewind 10 seconds"
            onClick={() => seekTo(currentTime - 10)}
          >
            <svg><use href="#icon-replay10" /></svg>
          </button>
          <button
            type="button"
            className="center-btn play"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={togglePlay}
          >
            <svg><use href={playing ? '#icon-pause' : '#icon-play'} /></svg>
          </button>
          <button
            type="button"
            className="center-btn side"
            aria-label="Forward 10 seconds"
            onClick={() => seekTo(currentTime + 10)}
          >
            <svg><use href="#icon-forward10" /></svg>
          </button>
        </div>

        <section className="progress" onClick={(e) => e.stopPropagation()}>
          <div className="metadata">
            <div className="title">{target.title}</div>
            {target.subtitle && <div className="episode">{target.subtitle}</div>}
            {activeStream && (
              <div className="meta-row">
                <span className="stream-title">{activeStream.name}</span>
                <span className="provider">{activeStream.addonName}</span>
              </div>
            )}
          </div>

          <input
            type="range"
            aria-label="Seek timeline"
            className="scrub"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.1}
            value={currentTime}
            style={
              {
                '--progress': `${progressPct}%`,
                '--bufferProgress': `${bufferedPct}%`,
              } as React.CSSProperties
            }
            onChange={(e) => {
              const sec = Number(e.target.value);
              seekTo(sec);
              broadcastPartyState(!playing, sec);
            }}
          />

          <div className="action-row">
            <div className="action-pill">
              <button
                type="button"
                className="action playback-action"
                aria-label={playing ? 'Pause' : 'Play'}
                onClick={togglePlay}
              >
                <svg><use href={playing ? '#icon-pause' : '#icon-play'} /></svg>
                <span>{playing ? 'Pause' : 'Play'}</span>
              </button>

              {nextEpisode && (
                <button
                  type="button"
                  className="action"
                  onClick={() => void switchToEpisode(nextEpisode)}
                >
                  <svg><use href="#icon-skip-next" /></svg>
                  <span>Next</span>
                </button>
              )}

              <button
                type="button"
                className="action"
                onClick={() =>
                  setFitMode((m) => (m === 'contain' ? 'cover' : m === 'cover' ? 'fill' : 'contain'))
                }
              >
                <svg><use href="#icon-aspect" /></svg>
                <span>{fitMode === 'contain' ? 'Fit' : fitMode === 'cover' ? 'Zoom' : 'Stretch'}</span>
              </button>

              <button
                type="button"
                className="action"
                onClick={() => {
                  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
                  const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
                  setSpeed(next);
                  if (videoRef.current) videoRef.current.playbackRate = next;
                }}
              >
                <svg><use href="#icon-speed" /></svg>
                <span>{speed}x</span>
              </button>

              <button
                type="button"
                className="action"
                onClick={() => setSidePanel((p) => (p === 'subtitles' ? null : 'subtitles'))}
              >
                <svg><use href="#icon-subs" /></svg>
                <span>Subs</span>
              </button>

              <button
                type="button"
                className="action"
                onClick={() => setSidePanel((p) => (p === 'audio' ? null : 'audio'))}
              >
                <svg><use href="#icon-audio" /></svg>
                <span>{activeAudioBadge ? `Audio · ${activeAudioBadge}` : 'Audio'}</span>
              </button>

              <button
                type="button"
                className="action"
                onClick={() => setSidePanel((p) => (p === 'sources' ? null : 'sources'))}
              >
                <svg><use href="#icon-source" /></svg>
                <span>Sources</span>
              </button>

              {target.contentType === 'series' && seriesEpisodes.length > 0 && (
                <button
                  type="button"
                  className="action"
                  onClick={() => setSidePanel((p) => (p === 'episodes' ? null : 'episodes'))}
                >
                  <svg><use href="#icon-episodes" /></svg>
                  <span>Episodes</span>
                </button>
              )}

              <button
                type="button"
                className="action"
                onClick={() => setSidePanel((p) => (p === 'info' ? null : 'info'))}
              >
                <svg><use href="#icon-info" /></svg>
                <span>Stream info</span>
              </button>
            </div>

            <div className="playback-status">
              <div className="volume-control">
                <button
                  type="button"
                  className="volume-button"
                  aria-label={muted || volumeLevel === 0 ? 'Unmute' : 'Mute'}
                  onClick={() => {
                    const nextMuted = !muted;
                    setMuted(nextMuted);
                    if (videoRef.current) videoRef.current.muted = nextMuted;
                  }}
                >
                  <svg><use href={muted || volumeLevel === 0 ? '#icon-volume-off' : '#icon-volume'} /></svg>
                </button>
                <input
                  type="range"
                  aria-label="Volume"
                  className="volume-slider"
                  min={0}
                  max={200}
                  value={muted ? 0 : volumeLevel}
                  style={{ '--volume-position': `${((muted ? 0 : volumeLevel) / 200) * 100}%` } as React.CSSProperties}
                  onChange={(e) => applyVolumeLevel(Number(e.target.value))}
                />
              </div>

              <button
                type="button"
                className="time-label"
                title="Toggle remaining time"
                onClick={() => setShowRemaining((v) => !v)}
              >
                {showRemaining && duration > currentTime
                  ? `-${formatTime(duration - currentTime)} / ${formatTime(duration)}`
                  : `${formatTime(currentTime)} / ${formatTime(duration)}`}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Exact .track-panel Modal Drawer */}
      {sidePanel && (
        <div className="track-panel-backdrop" onClick={() => setSidePanel(null)}>
          <aside className="track-panel" onClick={(e) => e.stopPropagation()}>
            <div className="track-header">
              <span style={{ textTransform: 'capitalize' }}>
                {sidePanel === 'info' ? 'Stream Info' : sidePanel === 'party' ? 'Watch Party' : sidePanel}
              </span>
              <button
                type="button"
                className="header-btn"
                style={{ width: 32, height: 32 }}
                aria-label="Close panel"
                onClick={() => setSidePanel(null)}
              >
                <svg><use href="#icon-close" /></svg>
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {sidePanel === 'sources' && (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingBottom: 6, borderBottom: '0.5px solid var(--border)' }}>
                    {(
                      [
                        { id: 'ALL', label: 'All' },
                        { id: 'MP4_HLS', label: 'MP4 & HLS' },
                        { id: 'MP4', label: 'MP4' },
                        { id: 'HLS', label: 'HLS' },
                        { id: 'MKV', label: 'MKV' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`nuvio-pill ${sourceFormatFilter === f.id ? 'active' : ''}`}
                        style={{ padding: '4px 10px', fontSize: 11 }}
                        onClick={() => setSourceFormatFilter(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`nuvio-pill ${sourceDualAudioOnly ? 'active' : ''}`}
                      style={{ padding: '4px 10px', fontSize: 11 }}
                      onClick={() => setSourceDualAudioOnly((v) => !v)}
                    >
                      Dual Audio
                    </button>
                  </div>
                  {(() => {
                    const directStreams = streams.filter((s) => {
                      if (!s.url) return false;
                      const isHls = s.badges.format === 'HLS' || s.badges.isHls;
                      const isMp4 = s.badges.format === 'MP4';
                      const isMkv = s.badges.format === 'MKV';
                      if (sourceFormatFilter === 'MP4_HLS' && !isMp4 && !isHls) return false;
                      if (sourceFormatFilter === 'MP4' && !isMp4) return false;
                      if (sourceFormatFilter === 'HLS' && !isHls) return false;
                      if (sourceFormatFilter === 'MKV' && !isMkv) return false;
                      if (sourceDualAudioOnly && !s.badges.isDualAudio) return false;
                      return true;
                    });
                    if (directStreams.length === 0) {
                      return (
                        <div style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <span>No sources match the selected filter.</span>
                          {(sourceFormatFilter !== 'ALL' || sourceDualAudioOnly) && (
                            <button
                              type="button"
                              className="nuvio-btn nuvio-btn-glass"
                              style={{ alignSelf: 'flex-start', padding: '6px 12px', fontSize: 12 }}
                              onClick={() => {
                                setSourceFormatFilter('ALL');
                                setSourceDualAudioOnly(false);
                              }}
                            >
                              Reset Filters
                            </button>
                          )}
                        </div>
                      );
                    }
                    return directStreams.map((s) => {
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
                            borderRadius: 14,
                            background: isCurrent ? 'color-mix(in srgb, var(--accent) 18%, transparent)' : 'rgba(255,255,255,0.05)',
                            border: isCurrent ? '1px solid var(--accent)' : '0.5px solid var(--border)',
                          }}
                        >
                          <div style={{ fontSize: 13, fontWeight: 700 }}>{s.name}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{s.description}</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
                            {s.badges.format && (
                              <span
                                className="nuvio-badge"
                                style={
                                  s.badges.format === 'MP4' || s.badges.format === 'HLS'
                                    ? { color: '#34D399', borderColor: 'rgba(52,211,153,0.45)' }
                                    : undefined
                                }
                              >
                                {s.badges.format}
                              </span>
                            )}
                            {s.badges.resolution && <span className="nuvio-badge">{s.badges.resolution}</span>}
                            {s.badges.isDualAudio && <span className="nuvio-badge">Dual Audio</span>}
                            {s.badges.languages && s.badges.languages.length > 0 && (
                              <span className="nuvio-badge">{s.badges.languages.join(' / ')}</span>
                            )}
                            {s.badges.sizeText && <span className="nuvio-badge">{s.badges.sizeText}</span>}
                          </div>
                        </button>
                      );
                    });
                  })()}
                </>
              )}

              {sidePanel === 'subtitles' && (
                <>
                  <div style={{ padding: 12, borderRadius: 16, background: 'rgba(255,255,255,0.04)', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                      <span>Subtitle Delay</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <button
                          type="button"
                          className="round-step"
                          onClick={() => setSubOffsetSec((v) => Math.max(-10, Number((v - 0.1).toFixed(1))))}
                        >
                          -
                        </button>
                        <span style={{ minWidth: 52, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                          {subOffsetSec >= 0 ? `+${subOffsetSec.toFixed(1)}s` : `${subOffsetSec.toFixed(1)}s`}
                        </span>
                        <button
                          type="button"
                          className="round-step"
                          onClick={() => setSubOffsetSec((v) => Math.min(10, Number((v + 0.1).toFixed(1))))}
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                      <span>Font Size ({playerSettings.subtitleFontSize}px)</span>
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
                      borderRadius: 12,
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
                        borderRadius: 12,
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
                  <div style={{ padding: 14, borderRadius: 14, background: 'rgba(255,255,255,0.04)' }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                      Volume / Boost: {volumeLevel}%
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={5}
                      value={volumeLevel}
                      onChange={(e) => applyVolumeLevel(Number(e.target.value))}
                      style={{ width: '100%' }}
                    />
                  </div>
                  {hlsAudioTracks.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        HLS Audio Tracks ({hlsAudioTracks.length})
                      </div>
                      {hlsAudioTracks.map((t) => (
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
                            borderRadius: 12,
                            background: activeAudioTrackId === t.id ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                            color: activeAudioTrackId === t.id ? 'var(--on-accent)' : '#fff',
                            fontSize: 13,
                            fontWeight: 600,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <span>{t.name}</span>
                          {t.lang && (
                            <span style={{ fontSize: 11, opacity: 0.85, textTransform: 'uppercase' }}>{t.lang}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  ) : containerAudioTracks.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        {containerType !== 'unknown' ? `${containerType.toUpperCase()} ` : ''}Audio Tracks ({containerAudioTracks.length})
                      </div>
                      {containerAudioTracks.map((t, idx) => {
                        const isActive = activeContainerAudioNumber === t.trackNumber;
                        const chLabel =
                          t.channels === 8
                            ? '7.1'
                            : t.channels === 6
                              ? '5.1'
                              : t.channels === 2
                                ? '2.0'
                                : t.channels
                                  ? `${t.channels}ch`
                                  : '';
                        const normName = t.name.trim();
                        const normLang = t.language.trim();
                        const titleText =
                          normName && normLang && normName.toLowerCase().startsWith(normLang.toLowerCase())
                            ? normName
                            : normName && normName.toLowerCase() !== normLang.toLowerCase()
                              ? `${normLang} · ${normName}`
                              : normLang || `Track ${t.trackNumber}`;
                        const metaParts = [t.languageCode, t.codecLabel, chLabel].filter(Boolean);
                        const runtimeSupported = (() => {
                          if (t.browserSupported) return true;
                          const v = videoRef.current;
                          if (!v) return false;
                          if (t.codecLabel === 'EAC3') {
                            return Boolean(v.canPlayType('audio/mp4; codecs="ec-3"') || v.canPlayType('audio/eac3'));
                          }
                          if (t.codecLabel === 'AC3') {
                            return Boolean(v.canPlayType('audio/mp4; codecs="ac-3"') || v.canPlayType('audio/ac3'));
                          }
                          return false;
                        })();
                        return (
                          <button
                            key={t.trackNumber}
                            type="button"
                            onClick={() => {
                              const videoEl = videoRef.current as
                                | (HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> })
                                | null;
                              if (
                                videoEl?.audioTracks &&
                                videoEl.audioTracks.length === containerAudioTracks.length &&
                                videoEl.audioTracks.length > 1
                              ) {
                                for (let i = 0; i < videoEl.audioTracks.length; i += 1) {
                                  const tr = videoEl.audioTracks[i];
                                  if (tr) tr.enabled = i === idx;
                                }
                                setSelectedContainerAudioTrack(t.trackNumber);
                                setNativeAudioTracks((prev) =>
                                  prev.map((item, i) => ({ ...item, enabled: i === idx })),
                                );
                                return;
                              }
                              if (isActive && selectedContainerAudioTrack === t.trackNumber) return;
                              pendingSeekRef.current = videoRef.current?.currentTime ?? 0;
                              setUsingProxy(true);
                              setSelectedContainerAudioTrack(t.trackNumber);
                            }}
                            style={{
                              textAlign: 'left',
                              padding: '10px 12px',
                              borderRadius: 12,
                              background: isActive ? 'var(--accent)' : 'rgba(255,255,255,0.06)',
                              color: isActive ? 'var(--on-accent)' : '#fff',
                              border: isActive ? '1px solid rgba(255,255,255,0.22)' : '1px solid rgba(255,255,255,0.08)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <span style={{ fontSize: 13, fontWeight: 700 }}>{titleText}</span>
                              {t.isDefault && (
                                <span style={{ fontSize: 10, fontWeight: 700, opacity: 0.8, textTransform: 'uppercase' }}>
                                  Default
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11, opacity: 0.82 }}>
                              <span>{metaParts.join(' · ')}</span>
                              {!runtimeSupported && (
                                <span style={{ color: isActive ? 'inherit' : '#FBBF24', fontWeight: 600 }}>
                                  Browser codec limited
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : nativeAudioTracks.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                        Audio Tracks ({nativeAudioTracks.length})
                      </div>
                      {nativeAudioTracks.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            const videoEl = videoRef.current as
                              | (HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> })
                              | null;
                            if (videoEl?.audioTracks) {
                              for (let i = 0; i < videoEl.audioTracks.length; i += 1) {
                                const tr = videoEl.audioTracks[i];
                                if (tr) tr.enabled = i === t.index;
                              }
                            }
                            setNativeAudioTracks((prev) =>
                              prev.map((item) => ({ ...item, enabled: item.index === t.index })),
                            );
                          }}
                          style={{
                            textAlign: 'left',
                            padding: '10px 12px',
                            borderRadius: 12,
                            background: t.enabled ? 'var(--accent)' : 'rgba(255,255,255,0.05)',
                            color: t.enabled ? 'var(--on-accent)' : '#fff',
                            fontSize: 13,
                            fontWeight: 600,
                          }}
                        >
                          {t.label} {t.language ? `(${t.language.toUpperCase()})` : ''}
                        </button>
                      ))}
                    </div>
                  ) : tracksLoading ? (
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Inspecting stream audio tracks…</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, color: 'var(--text-muted)' }}>
                      <div>
                        Default audio track active.
                        {activeStream?.badges?.languages && activeStream.badges.languages.length > 0
                          ? ` Source metadata: ${activeStream.badges.languages.join(' / ')}.`
                          : ''}
                      </div>
                      {tracksProbeNote && (
                        <div style={{ fontSize: 12, color: '#FBBF24', lineHeight: 1.4 }}>{tracksProbeNote}</div>
                      )}
                    </div>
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
                          borderRadius: 12,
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

              {sidePanel === 'info' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                  <div><strong>Title:</strong> {target.title}</div>
                  {target.subtitle && <div><strong>Episode:</strong> {target.subtitle}</div>}
                  <div><strong>Provider:</strong> {activeStream?.addonName || 'Direct'}</div>
                  <div><strong>Resolution:</strong> {activeStream?.badges.resolution || 'Auto'}</div>
                  <div><strong>Mode:</strong> {usingProxy ? 'Edge Proxy (/api/stream)' : 'Direct HTTPS'}</div>
                  {externalPlayerLinks.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
                        Open in External Player
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {externalPlayerLinks.map((ext) => (
                          <a
                            key={ext.label}
                            href={ext.href}
                            className="nuvio-btn nuvio-btn-glass"
                            style={{ fontSize: 12, padding: '6px 10px', textDecoration: 'none' }}
                          >
                            {ext.label}
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                  <div style={{ wordBreak: 'break-all', color: 'var(--text-muted)', fontSize: 12 }}>
                    {externalPlayerUrl}
                  </div>
                </div>
              )}

              {sidePanel === 'party' && (
                <>
                  {!user ? (
                    <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                      Sign in with a Nuvio account to host or join Watch Parties.
                    </div>
                  ) : activeParty ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
                      <div style={{ padding: 12, borderRadius: 14, background: 'rgba(255,255,255,0.04)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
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
        </div>
      )}
    </div>
  );
}

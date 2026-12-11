import Hls from 'hls.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Captions,
  Check,
  Cloud,
  Copy,
  Info,
  Layers,
  Loader2,
  Send,
  SkipForward,
  Sparkles,
  Speaker,
  Upload,
  Users,
} from 'lucide-react';
import { NuvioPlayerSvgSprite } from '../components/icons/NuvioIcons';
import { SubtitleOverlay } from '../components/player/SubtitleOverlay';
import type { StreamPickerTarget } from '../components/streams/StreamPickerModal';
import { useNuvio } from '../context/NuvioContext';
import {
  addonSupportsResource,
  buildMkvHlsPlaylistUrl,
  buildMkvInfoUrl,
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

function isAppleSafariBrowser(): boolean {
  if (isAppleMobileBrowser()) return true;
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /^((?!chrome|chromium|crios|fxios|edg|opr|android).)*safari/i.test(ua);
}

const MKV_TRANSLATOR_AUTO_KEY = 'nuvio_safari_mkv_translator_auto';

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
  const [autoMkvTranslator, setAutoMkvTranslator] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MKV_TRANSLATOR_AUTO_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [mkvTranslatorEnabled, setMkvTranslatorEnabled] = useState(false);
  const [mkvTranslatorStatus, setMkvTranslatorStatus] = useState<{
    loading: boolean;
    videoFourcc?: string;
    audioLabel?: string;
    warning?: string;
    error?: string;
  } | null>(null);
  const [sourceFormatFilter, setSourceFormatFilter] = useState<'ALL' | 'MP4_HLS' | 'MP4' | 'HLS' | 'MKV'>('ALL');
  const [sourceDualAudioOnly, setSourceDualAudioOnly] = useState(false);
  const [reloadingSources, setReloadingSources] = useState(false);
  const [subtitleLangFilter, setSubtitleLangFilter] = useState<string>('ALL');
  const [episodeDrawerSeason, setEpisodeDrawerSeason] = useState<number>(navState?.target?.season ?? 1);
  const [videoDims, setVideoDims] = useState<{ width: number; height: number } | null>(null);
  const isAppleMobile = useMemo(() => isAppleMobileBrowser(), []);
  const isAppleSafari = useMemo(() => isAppleSafariBrowser(), []);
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
    if (mkvTranslatorEnabled) {
      return buildMkvHlsPlaylistUrl(effectiveUrl, activeStream?.headers, selectedContainerAudioTrack ?? undefined);
    }
    if (usingProxy || selectedContainerAudioTrack !== null || /\.m3u8($|\?)/i.test(rawStreamUrl)) {
      return buildStreamProxyUrl(effectiveUrl, activeStream?.headers, selectedContainerAudioTrack ?? undefined);
    }
    return rawStreamUrl;
  }, [rawStreamUrl, resolvedDirectUrl, mkvTranslatorEnabled, usingProxy, activeStream?.headers, selectedContainerAudioTrack]);

  const setAutoMkvTranslatorPref = useCallback((next: boolean) => {
    setAutoMkvTranslator(next);
    try {
      localStorage.setItem(MKV_TRANSLATOR_AUTO_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const enableMkvTranslator = useCallback(async () => {
    const effectiveUrl = resolvedDirectUrl || rawStreamUrl;
    if (!effectiveUrl) return;
    setMkvTranslatorStatus({ loading: true });
    try {
      const infoUrl = buildMkvInfoUrl(effectiveUrl, activeStream?.headers, selectedContainerAudioTrack ?? undefined);
      const res = await fetch(infoUrl);
      const data = (await res.json()) as {
        supported?: boolean;
        video?: { fourcc?: string; width?: number; height?: number } | null;
        audio?: { trackNumber?: number; codecLabel?: string; languageCode?: string } | null;
        audioWarning?: string | null;
        error?: string | null;
      };
      if (!res.ok || !data.supported) {
        const reason = data.error || `MKV translator could not prepare this stream (HTTP ${res.status}).`;
        setMkvTranslatorStatus({ loading: false, error: reason });
        setMkvTranslatorEnabled(false);
        setIosUnsupportedMkv(true);
        setHudVisible(true);
        return;
      }
      const audioLabel = data.audio
        ? `${data.audio.codecLabel || 'Audio'}${data.audio.languageCode && data.audio.languageCode !== 'und' ? ` (${data.audio.languageCode.toUpperCase()})` : ''}`
        : 'Video only';
      setMkvTranslatorStatus({
        loading: false,
        videoFourcc: data.video?.fourcc,
        audioLabel,
        warning: data.audioWarning || undefined,
      });
      if (data.audioWarning) {
        showToast(data.audioWarning, 'info');
      }
      if (videoRef.current && videoRef.current.currentTime > 1) {
        pendingSeekRef.current = videoRef.current.currentTime;
      }
      setIosUnsupportedMkv(false);
      setErrorMsg(null);
      setMkvTranslatorEnabled(true);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Failed to connect to MKV translator.';
      setMkvTranslatorStatus({ loading: false, error: reason });
      setMkvTranslatorEnabled(false);
      setIosUnsupportedMkv(true);
      setHudVisible(true);
    }
  }, [resolvedDirectUrl, rawStreamUrl, activeStream?.headers, selectedContainerAudioTrack, showToast]);

  // Reset and probe MKV/MP4 container audio tracks whenever the raw stream URL changes
  useEffect(() => {
    setSelectedContainerAudioTrack(null);
    setContainerAudioTracks([]);
    setNativeAudioTracks([]);
    setContainerType('unknown');
    setTracksProbeNote(null);
    setResolvedDirectUrl(null);
    setMkvTranslatorEnabled(false);
    setMkvTranslatorStatus(null);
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

    const isMkvTranslated = resolvedPlayUrl.startsWith('/api/mkv/playlist.m3u8');
    const prefersNativeHls = Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
    const useHlsJs = isHls && Hls.isSupported() && !(isMkvTranslated && prefersNativeHls);

    if (useHlsJs) {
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
          if (isMkvTranslated) {
            setBuffering(false);
            setMkvTranslatorEnabled(false);
            setMkvTranslatorStatus({
              loading: false,
              error: `MKV Translator playback failed (${data.details}). Try an external player or another source.`,
            });
            setIosUnsupportedMkv(true);
            setHudVisible(true);
            return;
          }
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
        if (isMkvTranslated) {
          setBuffering(false);
          setMkvTranslatorEnabled(false);
          setMkvTranslatorStatus({
            loading: false,
            error: 'Safari could not decode the translated MKV segments (likely an unsupported video profile or corrupted cluster). Try an external player or MP4/HLS source.',
          });
          setIosUnsupportedMkv(true);
          setHudVisible(true);
          return;
        }
        const looksMkv =
          containerType === 'mkv' ||
          /\.mkv($|\?)/i.test(resolvedDirectUrl || rawStreamUrl) ||
          /\bmkv\b/i.test(`${activeStream?.name || ''} ${activeStream?.description || ''}`);
        if (isAppleSafari && looksMkv) {
          setBuffering(false);
          setIosUnsupportedMkv(true);
          setHudVisible(true);
          return;
        }
        if (!usingProxy) {
          setUsingProxy(true);
        } else {
          setBuffering(false);
          if (isAppleSafari) {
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
          if (isAppleSafari && !isMkvTranslated) {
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

  // On Apple Safari (iPhone, iPad, macOS Safari), native <video> cannot demux MKV containers;
  // either auto-enable the MKV -> Safari HLS translator (if user opted in) or surface the notice popup.
  useEffect(() => {
    if (!isAppleSafari || containerType !== 'mkv' || mkvTranslatorEnabled) return;
    if (mkvTranslatorStatus?.loading || mkvTranslatorStatus?.error) return;
    const v = videoRef.current;
    if (v && v.readyState >= 2) return;
    if (v && v.canPlayType('video/x-matroska')) return;
    if (autoMkvTranslator) {
      void enableMkvTranslator();
      return;
    }
    setBuffering(false);
    setIosUnsupportedMkv(true);
    setHudVisible(true);
  }, [isAppleSafari, containerType, mkvTranslatorEnabled, mkvTranslatorStatus, autoMkvTranslator, enableMkvTranslator]);

  const iosCompatibleFallbackStream = useMemo(() => {
    if (!isAppleSafari || streams.length <= 1) return null;
    return (
      streams.find((s) => {
        if (!s.url || s.url === rawStreamUrl) return false;
        const text = `${s.url} ${s.name} ${s.description}`.toLowerCase();
        return s.badges.isHls || /\.mp4($|\?)|\.m4v($|\?)|\.m3u8($|\?)|\bmp4\b|\bhls\b/.test(text);
      }) || null
    );
  }, [isAppleSafari, streams, rawStreamUrl]);

  const externalPlayerUrl = resolvedDirectUrl || rawStreamUrl;
  const externalPlayerLinks = useMemo(
    () => (externalPlayerUrl ? buildExternalPlayerLinks(externalPlayerUrl) : []),
    [externalPlayerUrl],
  );

  const episodeSeasons = useMemo(() => {
    const set = new Set<number>();
    for (const ep of seriesEpisodes) {
      if (typeof ep.season === 'number') set.add(ep.season);
    }
    return Array.from(set).sort((a, b) => {
      if (a === 0 && b !== 0) return 1;
      if (b === 0 && a !== 0) return -1;
      return a - b;
    });
  }, [seriesEpisodes]);

  useEffect(() => {
    if (typeof target?.season === 'number') {
      setEpisodeDrawerSeason(target.season);
    } else if (episodeSeasons.length > 0) {
      setEpisodeDrawerSeason(episodeSeasons[0]);
    }
  }, [target?.season, episodeSeasons]);

  const episodesInDrawerSeason = useMemo(() => {
    if (episodeSeasons.length === 0) return seriesEpisodes;
    return seriesEpisodes
      .filter((ep) => ep.season === episodeDrawerSeason)
      .sort((a, b) => (a.episode ?? a.number ?? 0) - (b.episode ?? b.number ?? 0));
  }, [seriesEpisodes, episodeSeasons.length, episodeDrawerSeason]);

  const subtitleLanguages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const sub of subtitles) {
      const lang = (sub.lang || 'Unknown').trim();
      const label = lang.length <= 3 ? lang.toUpperCase() : lang;
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [subtitles]);

  const filteredSubtitles = useMemo(() => {
    if (subtitleLangFilter === 'ALL') return subtitles;
    return subtitles.filter((sub) => {
      const lang = (sub.lang || 'Unknown').trim();
      const label = lang.length <= 3 ? lang.toUpperCase() : lang;
      return label === subtitleLangFilter;
    });
  }, [subtitles, subtitleLangFilter]);

  const activeSubtitleTrack = useMemo(
    () => subtitles.find((s) => s.id === activeSubId) || null,
    [subtitles, activeSubId],
  );

  const activeContainerAudioTrack = useMemo(
    () => containerAudioTracks.find((t) => t.trackNumber === activeContainerAudioNumber) || containerAudioTracks[0] || null,
    [containerAudioTracks, activeContainerAudioNumber],
  );

  const reloadStreamsForCurrentTarget = useCallback(async () => {
    if (!target || reloadingSources) return;
    setReloadingSources(true);
    try {
      const streamAddons = addons.filter(
        (a) => a.enabled && addonSupportsResource(a.manifest, 'stream', target.contentType, target.videoId),
      );
      const found: NormalizedStream[] = [];
      await Promise.all(
        streamAddons.map(async (addon) => {
          const list = await fetchStreamsFromAddon(addon, target.contentType, target.videoId).catch(() => []);
          found.push(...list);
        }),
      );
      if (found.length > 0) {
        setStreams(found.sort((a, b) => b.qualityScore - a.qualityScore));
        showToast(`Reloaded ${found.length} sources`, 'success');
      } else {
        showToast('No additional sources found', 'info');
      }
    } finally {
      setReloadingSources(false);
    }
  }, [addons, reloadingSources, showToast, target]);

  if (!target) return null;

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const formattedSubtitleLine = target.subtitle
    ? target.subtitle.replace(/\s*-\s*/g, ' • ').replace(/\s*—\s*/g, ' • ')
    : undefined;

  const SUB_COLOR_SWATCHES = ['#FFFFFF', '#FDE047', '#38BDF8', '#F87171', '#4ADE80', '#C084FC', '#FB923C', '#60A5FA', '#000000'];

  const formatAudioDesktopTitle = (t: (typeof containerAudioTracks)[number]) => {
    const chNum = t.channels === 8 ? '7.1' : t.channels === 6 ? '5.1' : t.channels === 2 ? '2.0' : t.channels ? `${t.channels}.0` : '';
    const chWord = t.channels === 8 ? '7.1' : t.channels === 6 ? '5.1' : t.channels === 2 ? 'Stereo' : t.channels === 1 ? 'Mono' : '';
    const codecPretty =
      t.codecLabel === 'EAC3' ? 'E-AC-3' : t.codecLabel === 'AC3' ? 'AC-3' : t.codecLabel || '';
    const detail = [chWord, codecPretty].filter(Boolean).join(', ');
    const base = t.name && t.name.toLowerCase() !== t.language.toLowerCase()
      ? t.name
      : [t.language || `Track ${t.trackNumber}`, chNum].filter(Boolean).join(' ');
    return detail ? `${base} (${detail})` : base;
  };

  const formatEpDrawerDate = (raw?: string) => {
    if (!raw) return '';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  };

  return (
    <div
      ref={containerRef}
      className={`player ${!hudVisible && playing && !sidePanel ? 'chrome-hidden' : ''}`}
      onMouseMove={scheduleHideHud}
      onTouchStart={scheduleHideHud}
      onClick={() => {
        if (sidePanel) {
          setSidePanel(null);
        } else {
          togglePlay();
          scheduleHideHud();
        }
      }}
      onDoubleClick={() => {
        if (!sidePanel) toggleFullscreen();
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
          const v = videoRef.current;
          if (v) {
            setDuration(v.duration || 0);
            if (v.videoWidth > 0 && v.videoHeight > 0) {
              setVideoDims({ width: v.videoWidth, height: v.videoHeight });
            }
          }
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
            <div className="nuvio-card" style={{ padding: 22, maxWidth: 480, width: '100%' }}>
              <div style={{ fontSize: 16.5, fontWeight: 700, marginBottom: 8 }}>
                {containerType === 'mkv'
                  ? isAppleMobile
                    ? 'MKV Stream on iPhone / iPad'
                    : 'MKV Stream on Apple Safari'
                  : isAppleMobile
                    ? 'iOS / iPadOS Playback Notice'
                    : 'Apple Safari Playback Notice'}
              </div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 14, lineHeight: 1.48 }}>
                {containerType === 'mkv'
                  ? 'Apple Safari cannot natively play MKV containers. Enable the built-in MKV Translator below to convert this stream on the fly into Apple HLS (fMP4) right inside Safari, or open it in an external player.'
                  : 'Safari could not natively decode this stream (likely an MKV container). Enable the built-in MKV Translator below to remux it into Apple HLS (fMP4), or open it in an external player.'}
              </div>

              {/* Built-in MKV -> Safari HLS Translator controls */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  marginBottom: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <button
                  type="button"
                  className="nuvio-btn nuvio-btn-primary"
                  disabled={Boolean(mkvTranslatorStatus?.loading)}
                  style={{
                    width: '100%',
                    justifyContent: 'center',
                    gap: 8,
                    padding: '10px 16px',
                    fontSize: 13.5,
                    fontWeight: 700,
                  }}
                  onClick={() => void enableMkvTranslator()}
                >
                  {mkvTranslatorStatus?.loading ? (
                    <>
                      <Loader2 size={16} className="spin" />
                      Translating MKV to Apple HLS…
                    </>
                  ) : (
                    <>
                      <Sparkles size={16} />
                      Enable MKV → Safari Translator
                    </>
                  )}
                </button>
                <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.68)', lineHeight: 1.4 }}>
                  Remuxes H.264/HEVC + AAC/E-AC-3/AC-3/FLAC on the fly into Safari-native HLS fMP4 with full seeking &amp; audio track switching.
                </div>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: 12.5,
                    color: 'rgba(255,255,255,0.88)',
                    cursor: 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={autoMkvTranslator}
                    onChange={(e) => setAutoMkvTranslatorPref(e.target.checked)}
                    style={{ width: 15, height: 15, accentColor: 'var(--accent)', cursor: 'pointer' }}
                  />
                  Always auto-translate MKV on Apple devices
                </label>
                {mkvTranslatorStatus?.error && (
                  <div
                    style={{
                      fontSize: 12,
                      color: '#FCD34D',
                      background: 'rgba(245,158,11,0.12)',
                      border: '1px solid rgba(245,158,11,0.32)',
                      borderRadius: 10,
                      padding: '8px 10px',
                      lineHeight: 1.4,
                    }}
                  >
                    {mkvTranslatorStatus.error}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginBottom: 12 }}>
                {externalPlayerLinks.map((ext) => (
                  <a
                    key={ext.label}
                    href={ext.href}
                    className="nuvio-btn nuvio-btn-glass"
                    style={{ fontSize: 12.5, padding: '7px 12px', textDecoration: 'none' }}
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
                      setMkvTranslatorEnabled(false);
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
                    if (isAppleSafari && !mkvTranslatorEnabled) setIosUnsupportedMkv(true);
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

      {/* 1:1 Nuvio Desktop Player Chrome */}
      <div className="content">
        <header className="header" onClick={(e) => e.stopPropagation()}>
          {activeParty && <span className="nuvio-badge nuvio-badge-accent">Party: {activeParty.code}</span>}
          <button
            type="button"
            className={`header-btn ${sidePanel === 'party' ? 'active' : ''}`}
            aria-label="Watch Party"
            title="Watch Party"
            onClick={() => setSidePanel((p) => (p === 'party' ? null : 'party'))}
          >
            <Users size={21} />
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
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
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

        <section className="progress" onClick={(e) => e.stopPropagation()}>
          {sidePanel !== 'info' && (
            <div className="metadata">
              <div className="title">{target.title}</div>
              {formattedSubtitleLine && <div className="episode">{formattedSubtitleLine}</div>}
              {activeStream && (
                <div className="meta-row">
                  <span className="stream-title">{activeStream.name}</span>
                  <span className="provider">{activeStream.addonName}</span>
                </div>
              )}
            </div>
          )}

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
            <div className="desktop-controls-left no-scrollbar">
              <button
                type="button"
                className="player-play-circle"
                aria-label={playing ? 'Pause' : 'Play'}
                title={playing ? 'Pause (Space)' : 'Play (Space)'}
                onClick={togglePlay}
              >
                <svg><use href={playing ? '#icon-pause' : '#icon-play'} /></svg>
              </button>

              {nextEpisode && (
                <button
                  type="button"
                  className="player-icon-btn"
                  aria-label="Next Episode"
                  title="Next Episode"
                  onClick={() => void switchToEpisode(nextEpisode)}
                >
                  <svg><use href="#icon-skip-next" /></svg>
                </button>
              )}

              <button
                type="button"
                className="player-icon-btn"
                aria-label={`Aspect ratio: ${fitMode === 'contain' ? 'Fit' : fitMode === 'cover' ? 'Zoom' : 'Stretch'}`}
                title={`Aspect: ${fitMode === 'contain' ? 'Fit' : fitMode === 'cover' ? 'Zoom' : 'Stretch'}`}
                onClick={() => {
                  const next = fitMode === 'contain' ? 'cover' : fitMode === 'cover' ? 'fill' : 'contain';
                  setFitMode(next);
                  showToast(`Aspect: ${next === 'contain' ? 'Fit' : next === 'cover' ? 'Zoom' : 'Stretch'}`, 'info');
                }}
              >
                <svg><use href="#icon-aspect" /></svg>
              </button>

              <button
                type="button"
                className="player-icon-btn"
                aria-label={`Playback speed ${speed}x`}
                title={`Speed: ${speed}x`}
                onClick={() => {
                  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
                  const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
                  setSpeed(next);
                  if (videoRef.current) videoRef.current.playbackRate = next;
                  showToast(`Speed: ${next}x`, 'info');
                }}
              >
                <svg><use href="#icon-speed" /></svg>
                {speed !== 1 && <span className="player-icon-badge">{speed}x</span>}
              </button>

              <button
                type="button"
                className={`player-icon-btn ${sidePanel === 'subtitles' ? 'active' : ''}`}
                aria-label="Subtitles"
                title="Subtitles (C)"
                onClick={() => setSidePanel((p) => (p === 'subtitles' ? null : 'subtitles'))}
              >
                <Captions size={21} />
              </button>

              <button
                type="button"
                className={`player-icon-btn ${sidePanel === 'audio' ? 'active' : ''}`}
                aria-label={activeAudioBadge ? `Audio Tracks (${activeAudioBadge})` : 'Audio Tracks'}
                title={activeAudioBadge ? `Audio: ${activeAudioBadge}` : 'Audio Tracks'}
                onClick={() => setSidePanel((p) => (p === 'audio' ? null : 'audio'))}
              >
                <Speaker size={20} />
                {activeAudioBadge && <span className="player-icon-badge">{activeAudioBadge}</span>}
              </button>

              <button
                type="button"
                className={`player-icon-btn ${sidePanel === 'sources' ? 'active' : ''}`}
                aria-label="Sources"
                title="Sources"
                onClick={() => setSidePanel((p) => (p === 'sources' ? null : 'sources'))}
              >
                <Cloud size={20} />
              </button>

              {(target.contentType === 'series' || target.contentType === 'anime') && seriesEpisodes.length > 0 && (
                <button
                  type="button"
                  className={`player-icon-btn ${sidePanel === 'episodes' ? 'active' : ''}`}
                  aria-label="Episodes"
                  title="Episodes"
                  onClick={() => setSidePanel((p) => (p === 'episodes' ? null : 'episodes'))}
                >
                  <Layers size={20} />
                </button>
              )}

              <button
                type="button"
                className={`player-icon-btn ${sidePanel === 'info' ? 'active' : ''}`}
                aria-label="Stream Info"
                title="Stream Info"
                onClick={() => setSidePanel((p) => (p === 'info' ? null : 'info'))}
              >
                <Info size={20} />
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

      {/* 1:1 Desktop Full-Screen Audio Tracks Overlay */}
      {sidePanel === 'audio' && (
        <div className="player-fullscreen-overlay" onClick={() => setSidePanel(null)}>
          <div className="audio-tracks-stack" onClick={(e) => e.stopPropagation()}>
            <h2 className="player-overlay-heading">Audio Tracks</h2>

            {hlsAudioTracks.length > 0 ? (
              hlsAudioTracks.map((t) => {
                const isActive = activeAudioTrackId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`audio-track-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      setActiveAudioTrackId(t.id);
                      if (hlsRef.current) hlsRef.current.audioTrack = t.id;
                    }}
                  >
                    <div>
                      <div className="audio-track-title">{t.name}</div>
                      {t.lang && <div className="audio-track-sub">{t.lang}</div>}
                    </div>
                    {isActive && <Check size={22} />}
                  </button>
                );
              })
            ) : containerAudioTracks.length > 0 ? (
              containerAudioTracks.map((t, idx) => {
                const isActive = activeContainerAudioNumber === t.trackNumber;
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
                    className={`audio-track-row ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      const videoEl = videoRef.current as
                        | (HTMLVideoElement & { audioTracks?: ArrayLike<{ enabled: boolean }> })
                        | null;
                      if (
                        !mkvTranslatorEnabled &&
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
                  >
                    <div>
                      <div className="audio-track-title">{formatAudioDesktopTitle(t)}</div>
                      <div className="audio-track-sub">
                        {t.language || t.languageCode || `Track ${t.trackNumber}`}
                        {!runtimeSupported ? ' · Browser codec limited' : ''}
                      </div>
                    </div>
                    {isActive && <Check size={22} />}
                  </button>
                );
              })
            ) : nativeAudioTracks.length > 0 ? (
              nativeAudioTracks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`audio-track-row ${t.enabled ? 'active' : ''}`}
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
                >
                  <div>
                    <div className="audio-track-title">{t.label}</div>
                    {t.language && <div className="audio-track-sub">{t.language}</div>}
                  </div>
                  {t.enabled && <Check size={22} />}
                </button>
              ))
            ) : tracksLoading ? (
              <div style={{ fontSize: 15, color: 'rgba(255,255,255,0.68)' }}>Inspecting stream audio tracks…</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="audio-track-row active" style={{ cursor: 'default' }}>
                  <div>
                    <div className="audio-track-title">Default Audio Track</div>
                    <div className="audio-track-sub">
                      {activeStream?.badges?.languages && activeStream.badges.languages.length > 0
                        ? activeStream.badges.languages.join(' · ')
                        : 'Original'}
                    </div>
                  </div>
                  <Check size={22} />
                </div>
                {tracksProbeNote && (
                  <div style={{ fontSize: 13, color: '#FBBF24', paddingLeft: 6 }}>{tracksProbeNote}</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1:1 Desktop 3-Column Subtitles Overlay */}
      {sidePanel === 'subtitles' && (
        <div className="player-fullscreen-overlay" onClick={() => setSidePanel(null)}>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }} onClick={(e) => e.stopPropagation()}>
            <h2 className="player-overlay-heading">Subtitles</h2>

            <div className="subs-three-col">
              {/* Column 1: Languages */}
              <div className="subs-col">
                <div className="subs-col-title">Languages</div>
                <div className="subs-col-scroll">
                  <button
                    type="button"
                    className={`subs-lang-btn ${activeSubId === 'off' ? 'active' : ''}`}
                    onClick={() => void handleSelectSubtitle('off')}
                  >
                    <span>None</span>
                  </button>
                  {subtitleLanguages.length > 1 && (
                    <button
                      type="button"
                      className={`subs-lang-btn ${activeSubId !== 'off' && subtitleLangFilter === 'ALL' ? 'active' : ''}`}
                      onClick={() => setSubtitleLangFilter('ALL')}
                    >
                      <span>All</span>
                      <span className="subs-lang-count">{subtitles.length}</span>
                    </button>
                  )}
                  {subtitleLanguages.map(([lang, count]) => (
                    <button
                      key={lang}
                      type="button"
                      className={`subs-lang-btn ${subtitleLangFilter === lang ? 'active' : ''}`}
                      onClick={() => setSubtitleLangFilter(lang)}
                    >
                      <span>{lang}</span>
                      <span className="subs-lang-count">{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Column 2: Subtitle Tracks */}
              <div className="subs-col">
                <div className="subs-col-title">Subtitles</div>
                <div className="subs-col-scroll">
                  {loadingSubs && (
                    <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.6)', padding: '8px 4px' }}>
                      Searching subtitle addons…
                    </div>
                  )}
                  {!loadingSubs && filteredSubtitles.length === 0 && (
                    <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.55)', padding: '8px 4px' }}>
                      No subtitles found for this selection.
                    </div>
                  )}
                  {filteredSubtitles.map((sub) => {
                    const isActive = activeSubId === sub.id;
                    const providerLabel = sub.isEmbedded ? 'Built-in' : sub.addonName || 'Addon';
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        className={`subs-track-card ${isActive ? 'active' : ''}`}
                        onClick={() => void handleSelectSubtitle(sub)}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="subs-provider-chip">{providerLabel}</div>
                          <div style={{ fontSize: 16, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {sub.label || sub.lang}
                          </div>
                          {sub.lang && sub.label && sub.label !== sub.lang && (
                            <div style={{ fontSize: 12.5, opacity: 0.72, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {sub.lang}
                            </div>
                          )}
                        </div>
                        {isActive && <Check size={20} style={{ flexShrink: 0 }} />}
                      </button>
                    );
                  })}

                  <label
                    className="player-drawer-pill-btn"
                    style={{
                      marginTop: 8,
                      alignSelf: 'flex-start',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      cursor: 'pointer',
                    }}
                  >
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
              </div>

              {/* Column 3: Style */}
              <div className="subs-col">
                <div className="subs-col-title">Style</div>
                <div className="subs-col-scroll">
                  <div className="subs-style-group">
                    <div className="subs-style-label">Subtitle Delay</div>
                    <div className="subs-stepper-row">
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() => setSubOffsetSec((v) => Math.max(-10, Number((v - 0.1).toFixed(3))))}
                      >
                        −
                      </button>
                      <span className="subs-step-val">
                        {subOffsetSec >= 0 ? `+${subOffsetSec.toFixed(3)}s` : `${subOffsetSec.toFixed(3)}s`}
                      </span>
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() => setSubOffsetSec((v) => Math.min(10, Number((v + 0.1).toFixed(3))))}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="subs-step-btn"
                        style={{ fontSize: 12.5, fontWeight: 600 }}
                        onClick={() => setSubOffsetSec(0)}
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  <div className="subs-style-group">
                    <div className="subs-style-label">Font Size</div>
                    <div className="subs-stepper-row">
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() =>
                          updatePlayerSettings({ subtitleFontSize: Math.max(14, playerSettings.subtitleFontSize - 2) })
                        }
                      >
                        −
                      </button>
                      <span className="subs-step-val">{playerSettings.subtitleFontSize}px</span>
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() =>
                          updatePlayerSettings({ subtitleFontSize: Math.min(54, playerSettings.subtitleFontSize + 2) })
                        }
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="subs-style-group">
                    <div className="subs-style-label">Color</div>
                    <div className="subs-color-grid">
                      {SUB_COLOR_SWATCHES.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          aria-label={`Subtitle color ${hex}`}
                          className={`subs-color-swatch ${playerSettings.subtitleColor.toLowerCase() === hex.toLowerCase() ? 'active' : ''}`}
                          style={{ background: hex }}
                          onClick={() => updatePlayerSettings({ subtitleColor: hex })}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="subs-style-group">
                    <div className="subs-style-label">
                      Background Opacity ({Math.round(playerSettings.subtitleBgOpacity * 100)}%)
                    </div>
                    <div className="subs-stepper-row">
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() =>
                          updatePlayerSettings({
                            subtitleBgOpacity: Math.max(0, Number((playerSettings.subtitleBgOpacity - 0.1).toFixed(2))),
                          })
                        }
                      >
                        −
                      </button>
                      <span className="subs-step-val">{Math.round(playerSettings.subtitleBgOpacity * 100)}%</span>
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() =>
                          updatePlayerSettings({
                            subtitleBgOpacity: Math.min(1, Number((playerSettings.subtitleBgOpacity + 0.1).toFixed(2))),
                          })
                        }
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="subs-style-group">
                    <div className="subs-style-label">Bottom Position ({playerSettings.subtitleBottomPercent}%)</div>
                    <div className="subs-stepper-row">
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() =>
                          updatePlayerSettings({
                            subtitleBottomPercent: Math.max(4, playerSettings.subtitleBottomPercent - 2),
                          })
                        }
                      >
                        −
                      </button>
                      <span className="subs-step-val">{playerSettings.subtitleBottomPercent}%</span>
                      <button
                        type="button"
                        className="subs-step-btn"
                        onClick={() =>
                          updatePlayerSettings({
                            subtitleBottomPercent: Math.min(35, playerSettings.subtitleBottomPercent + 2),
                          })
                        }
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1:1 Desktop Bottom-Left Stream Info Overlay */}
      {sidePanel === 'info' && (
        <div className="player-info-overlay" onClick={() => setSidePanel(null)}>
          <div className="player-info-grid" onClick={(e) => e.stopPropagation()}>
            <div>
              <div className="player-info-section-label">SOURCE</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {activeStream?.addonLogo && (
                  <img
                    src={activeStream.addonLogo}
                    alt=""
                    style={{ width: 28, height: 28, borderRadius: 7, objectFit: 'cover' }}
                  />
                )}
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{activeStream?.addonName || 'Direct Stream'}</div>
                  <div style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.86)' }}>{activeStream?.name || target.title}</div>
                </div>
              </div>
              {activeStream?.description && (
                <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.68)', marginTop: 6 }}>
                  {activeStream.description.replace(/\n+/g, ' · ')}
                </div>
              )}
            </div>

            <div>
              <div className="player-info-section-label">VIDEO</div>
              <div className="player-info-stats-row">
                <div>
                  <div className="player-info-stat-label">Codec</div>
                  <div className="player-info-stat-val">{activeStream?.badges.videoCodec || 'Auto'}</div>
                </div>
                <div>
                  <div className="player-info-stat-label">Resolution</div>
                  <div className="player-info-stat-val">
                    {videoDims
                      ? `${videoDims.width} × ${videoDims.height} (${activeStream?.badges.resolution || `${videoDims.height}p`})`
                      : activeStream?.badges.resolution || 'Auto'}
                  </div>
                </div>
                <div>
                  <div className="player-info-stat-label">Container</div>
                  <div className="player-info-stat-val">
                    {containerType !== 'unknown'
                      ? containerType.toUpperCase()
                      : activeStream?.badges.format || (activeStream?.badges.isHls ? 'HLS' : 'Direct')}
                  </div>
                </div>
                <div>
                  <div className="player-info-stat-label">Transport</div>
                  <div className="player-info-stat-val">
                    {mkvTranslatorEnabled
                      ? `MKV → HLS Translator${mkvTranslatorStatus?.videoFourcc ? ` (${mkvTranslatorStatus.videoFourcc})` : ''}`
                      : usingProxy
                        ? 'Edge Proxy'
                        : 'Direct HTTPS'}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div className="player-info-section-label">AUDIO</div>
              <div className="player-info-stats-row">
                <div>
                  <div className="player-info-stat-label">Codec</div>
                  <div className="player-info-stat-val">
                    {activeContainerAudioTrack?.codecLabel === 'EAC3'
                      ? 'E-AC-3'
                      : activeContainerAudioTrack?.codecLabel || activeStream?.badges.audio || 'Default'}
                  </div>
                </div>
                <div>
                  <div className="player-info-stat-label">Channels</div>
                  <div className="player-info-stat-val">
                    {activeContainerAudioTrack?.channels === 8
                      ? '7.1'
                      : activeContainerAudioTrack?.channels === 6
                        ? '5.1'
                        : activeContainerAudioTrack?.channels === 2
                          ? 'Stereo'
                          : 'Auto'}
                  </div>
                </div>
                <div>
                  <div className="player-info-stat-label">Language</div>
                  <div className="player-info-stat-val">
                    {activeContainerAudioTrack?.language || activeAudioBadge || 'Default'}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div className="player-info-section-label">SUBTITLE</div>
              <div className="player-info-stats-row">
                <div>
                  <div className="player-info-stat-label">Name</div>
                  <div className="player-info-stat-val">
                    {activeSubId === 'off' ? 'Off' : activeSubtitleTrack?.label || activeSubId.replace(/^local:/, '')}
                  </div>
                </div>
                {activeSubtitleTrack?.lang && (
                  <div>
                    <div className="player-info-stat-label">Language</div>
                    <div className="player-info-stat-val">{activeSubtitleTrack.lang}</div>
                  </div>
                )}
                <div>
                  <div className="player-info-stat-label">Source</div>
                  <div className="player-info-stat-val">
                    {activeSubId === 'off'
                      ? 'None'
                      : activeSubtitleTrack?.isEmbedded
                        ? 'Embedded'
                        : activeSubtitleTrack?.addonName || 'External'}
                  </div>
                </div>
              </div>
            </div>

            {(containerType === 'mkv' || mkvTranslatorEnabled) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 }}>
                <button
                  type="button"
                  className="player-drawer-pill-btn"
                  disabled={Boolean(mkvTranslatorStatus?.loading)}
                  style={{
                    fontSize: 12,
                    borderColor: mkvTranslatorEnabled ? 'rgba(52,211,153,0.55)' : undefined,
                    color: mkvTranslatorEnabled ? '#34D399' : undefined,
                  }}
                  onClick={() => {
                    if (mkvTranslatorEnabled) {
                      if (videoRef.current && videoRef.current.currentTime > 1) {
                        pendingSeekRef.current = videoRef.current.currentTime;
                      }
                      setMkvTranslatorEnabled(false);
                      showToast('MKV → Safari Translator disabled', 'info');
                    } else {
                      void enableMkvTranslator();
                    }
                  }}
                >
                  {mkvTranslatorStatus?.loading
                    ? 'Enabling MKV Translator…'
                    : mkvTranslatorEnabled
                      ? 'MKV → Safari Translator: ON'
                      : 'Enable MKV → Safari Translator'}
                </button>
                <button
                  type="button"
                  className="player-drawer-pill-btn"
                  style={{ fontSize: 12 }}
                  onClick={() => {
                    const next = !autoMkvTranslator;
                    setAutoMkvTranslatorPref(next);
                    showToast(
                      next ? 'Auto-translate MKV on Apple devices enabled' : 'Auto-translate MKV on Apple devices disabled',
                      'info',
                    );
                  }}
                >
                  Auto-Translate MKV: {autoMkvTranslator ? 'ON' : 'OFF'}
                </button>
              </div>
            )}

            {externalPlayerLinks.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 }}>
                {externalPlayerLinks.map((ext) => (
                  <a
                    key={ext.label}
                    href={ext.href}
                    className="player-drawer-pill-btn"
                    style={{ textDecoration: 'none', fontSize: 12 }}
                  >
                    Open in {ext.label}
                  </a>
                ))}
                <button
                  type="button"
                  className="player-drawer-pill-btn"
                  style={{ fontSize: 12 }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(externalPlayerUrl);
                    showToast('Stream URL copied', 'success');
                  }}
                >
                  Copy URL
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1:1 Desktop Full-Height Frosted Right Drawers (Sources, Episodes, Party) */}
      {(sidePanel === 'sources' || sidePanel === 'episodes' || sidePanel === 'party') && (
        <div className="player-drawer-backdrop" onClick={() => setSidePanel(null)}>
          <aside className="player-right-drawer" onClick={(e) => e.stopPropagation()}>
            {sidePanel === 'sources' && (
              <>
                <div className="player-drawer-header">
                  <h2 className="player-drawer-title">Sources</h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                      type="button"
                      className="player-drawer-pill-btn"
                      disabled={reloadingSources}
                      onClick={() => void reloadStreamsForCurrentTarget()}
                    >
                      {reloadingSources ? 'Reloading…' : 'Reload'}
                    </button>
                    <button type="button" className="player-drawer-pill-btn" onClick={() => setSidePanel(null)}>
                      Close
                    </button>
                  </div>
                </div>
                {formattedSubtitleLine && <div className="player-drawer-sub">{formattedSubtitleLine}</div>}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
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
                      style={{ padding: '5px 11px', fontSize: 11.5 }}
                      onClick={() => setSourceFormatFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`nuvio-pill ${sourceDualAudioOnly ? 'active' : ''}`}
                    style={{ padding: '5px 11px', fontSize: 11.5 }}
                    onClick={() => setSourceDualAudioOnly((v) => !v)}
                  >
                    Dual Audio
                  </button>
                </div>

                <div className="player-drawer-scroll">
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
                        <div style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.62)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <span>No sources match the selected filter.</span>
                          {(sourceFormatFilter !== 'ALL' || sourceDualAudioOnly) && (
                            <button
                              type="button"
                              className="player-drawer-pill-btn"
                              style={{ alignSelf: 'flex-start' }}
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
                          className={`player-source-card ${isCurrent ? 'playing' : ''}`}
                          onClick={() => {
                            if (s.url) {
                              setActiveStream(s);
                              setRawStreamUrl(s.url);
                              setSidePanel(null);
                            }
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                            <div style={{ fontSize: 14.5, fontWeight: 700, whiteSpace: 'pre-line', lineHeight: 1.35 }}>
                              {s.name}
                            </div>
                            {isCurrent && <span className="player-playing-badge">Playing</span>}
                          </div>
                          {s.description && (
                            <div
                              style={{
                                fontSize: 12.5,
                                color: 'rgba(255,255,255,0.72)',
                                marginTop: 6,
                                whiteSpace: 'pre-line',
                                lineHeight: 1.45,
                              }}
                            >
                              {s.description}
                            </div>
                          )}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                            {s.badges.sizeText && (
                              <span className="nuvio-badge" style={{ background: 'rgba(0,0,0,0.45)', fontWeight: 700 }}>
                                SIZE {s.badges.sizeText}
                              </span>
                            )}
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
                            {s.badges.isDualAudio && <span className="nuvio-badge">Dual Audio</span>}
                            {s.badges.languages && s.badges.languages.length > 0 && (
                              <span className="nuvio-badge">{s.badges.languages.join(' · ')}</span>
                            )}
                          </div>
                        </button>
                      );
                    });
                  })()}
                </div>
              </>
            )}

            {sidePanel === 'episodes' && (
              <>
                <div className="player-drawer-header">
                  <h2 className="player-drawer-title">Episodes</h2>
                  <button type="button" className="player-drawer-pill-btn" onClick={() => setSidePanel(null)}>
                    Close
                  </button>
                </div>

                {episodeSeasons.length > 0 && (
                  <div className="player-season-pills no-scrollbar">
                    {episodeSeasons.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={`player-season-pill ${episodeDrawerSeason === s ? 'active' : ''}`}
                        onClick={() => setEpisodeDrawerSeason(s)}
                      >
                        {s === 0 ? 'Specials' : `Season ${s}`}
                      </button>
                    ))}
                  </div>
                )}

                <div className="player-drawer-scroll">
                  {episodesInDrawerSeason.map((ep) => {
                    const isCurr = ep.id === target.videoId;
                    const sNum = ep.season ?? episodeDrawerSeason;
                    const eNum = ep.episode ?? ep.number ?? 1;
                    const dateStr = formatEpDrawerDate(ep.released || ep.firstAired);
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        className={`player-ep-drawer-card ${isCurr ? 'active' : ''}`}
                        onClick={() => void switchToEpisode(ep)}
                      >
                        <div className="player-ep-drawer-thumb">
                          {(ep.thumbnail || target.background || target.poster) && (
                            <img src={ep.thumbnail || target.background || target.poster} alt="" loading="lazy" />
                          )}
                          <span className="player-ep-drawer-badge">
                            S{sNum} E{eNum}
                          </span>
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.25 }}>
                            {ep.title || ep.name || `Episode ${eNum}`}
                          </div>
                          {dateStr && (
                            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.52)', marginTop: 3 }}>
                              {dateStr}
                            </div>
                          )}
                          {(ep.overview || ep.description) && (
                            <div
                              style={{
                                fontSize: 12.5,
                                color: 'rgba(255,255,255,0.72)',
                                marginTop: 5,
                                lineHeight: 1.38,
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                              }}
                            >
                              {ep.overview || ep.description}
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {sidePanel === 'party' && (
              <>
                <div className="player-drawer-header">
                  <h2 className="player-drawer-title">Watch Party</h2>
                  <button type="button" className="player-drawer-pill-btn" onClick={() => setSidePanel(null)}>
                    Close
                  </button>
                </div>

                <div className="player-drawer-scroll" style={{ marginTop: 10 }}>
                  {!user ? (
                    <div style={{ fontSize: 13.5, color: 'rgba(255,255,255,0.65)' }}>
                      Sign in with a Nuvio account to host or join Watch Parties.
                    </div>
                  ) : activeParty ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
                      <div style={{ padding: 14, borderRadius: 14, background: 'rgba(255,255,255,0.05)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)' }}>ROOM CODE</div>
                          <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>{activeParty.code}</div>
                        </div>
                        <button
                          type="button"
                          className="player-drawer-pill-btn"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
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
                          <div key={m.id} style={{ padding: '8px 12px', borderRadius: 10, background: 'rgba(255,255,255,0.05)' }}>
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
                </div>
              </>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

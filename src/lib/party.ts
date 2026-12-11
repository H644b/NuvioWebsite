import { getSupabaseClient, getSyncOriginClientId } from './supabase';
import type { ActiveParty, PartyChatMessage, PartyMedia, PartyPlayback } from '../types/nuvio';

export const PARTY_NUDGE_START_MS = 250;
export const PARTY_NUDGE_STOP_MS = 80;
export const PARTY_SEEK_THRESHOLD_MS = 1500;
export const PARTY_PAUSED_TOLERANCE_MS = 500;
export const PARTY_NUDGE_FACTOR = 0.05;

export function normalizePartyCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
}

export function expectedPartyPositionMs(playback: PartyPlayback, nowMs: number, durationMs = 0): number {
  const raw = playback.paused
    ? playback.position_ms
    : playback.position_ms + Math.max(0, nowMs - playback.at) * (playback.rate || 1);
  const clamped = Math.max(0, raw);
  return durationMs > 0 ? Math.min(clamped, durationMs) : clamped;
}

export type PartyCorrection =
  | { type: 'in_sync' }
  | { type: 'seek'; positionMs: number }
  | { type: 'nudge'; rate: number };

export function computePartyCorrection(
  localPositionMs: number,
  expectedPositionMs: number,
  playback: PartyPlayback,
  currentlyNudging: boolean,
): PartyCorrection {
  const drift = localPositionMs - expectedPositionMs;
  const dist = Math.abs(drift);
  if (playback.paused) {
    return dist > PARTY_PAUSED_TOLERANCE_MS ? { type: 'seek', positionMs: expectedPositionMs } : { type: 'in_sync' };
  }
  const threshold = currentlyNudging ? PARTY_NUDGE_STOP_MS : PARTY_NUDGE_START_MS;
  if (dist > PARTY_SEEK_THRESHOLD_MS) {
    return { type: 'seek', positionMs: expectedPositionMs };
  }
  if (dist > threshold) {
    const factor = drift > 0 ? 1 - PARTY_NUDGE_FACTOR : 1 + PARTY_NUDGE_FACTOR;
    return { type: 'nudge', rate: (playback.rate || 1) * factor };
  }
  return { type: 'in_sync' };
}

function parsePartySnapshot(raw: unknown): ActiveParty {
  const obj = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | undefined;
  if (!obj) throw new Error('Empty Watch Party response.');
  if (obj.error) throw new Error(String(obj.error));
  const party = (obj.party as Record<string, unknown> | undefined) || obj;
  return {
    id: String(party.id || ''),
    code: String(party.code || ''),
    host_member_id: String(party.host_member_id || ''),
    member_id: String(obj.member_id || party.member_id || ''),
    host_only: Boolean(party.host_only),
    members: Array.isArray(party.members) ? (party.members as ActiveParty['members']) : [],
    media: party.media as PartyMedia | undefined,
    playback: party.playback as PartyPlayback | undefined,
  };
}

export async function createWatchParty(
  displayName: string,
  profileIndex: number,
  media: PartyMedia,
  playback?: PartyPlayback,
): Promise<ActiveParty> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('watch_party_create', {
    p_device_id: getSyncOriginClientId(),
    p_display_name: displayName,
    p_avatar_url: null,
    p_avatar_color: '#3185F5',
    p_profile_index: profileIndex,
    p_media: media,
    p_playback: playback ?? null,
  });
  if (error) throw new Error(error.message);
  return parsePartySnapshot(data);
}

export async function joinWatchParty(
  code: string,
  displayName: string,
  profileIndex: number,
): Promise<ActiveParty> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('watch_party_join', {
    p_code: normalizePartyCode(code),
    p_device_id: getSyncOriginClientId(),
    p_display_name: displayName,
    p_avatar_url: null,
    p_avatar_color: '#3185F5',
    p_profile_index: profileIndex,
  });
  if (error) throw new Error(error.message);
  return parsePartySnapshot(data);
}

export async function heartbeatWatchParty(partyId: string): Promise<ActiveParty> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('watch_party_heartbeat', {
    p_party_id: partyId,
    p_device_id: getSyncOriginClientId(),
  });
  if (error) throw new Error(error.message);
  return parsePartySnapshot(data);
}

export async function updateWatchPartyPlayback(
  partyId: string,
  playback: PartyPlayback,
  media?: PartyMedia,
): Promise<ActiveParty> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('watch_party_update', {
    p_party_id: partyId,
    p_device_id: getSyncOriginClientId(),
    ...(media ? { p_media: media } : {}),
    p_playback: playback,
  });
  if (error) throw new Error(error.message);
  return parsePartySnapshot(data);
}

export async function leaveWatchParty(partyId: string): Promise<void> {
  const supabase = getSupabaseClient();
  await supabase.rpc('watch_party_leave', {
    p_party_id: partyId,
    p_device_id: getSyncOriginClientId(),
  });
}

export async function endWatchParty(partyId: string): Promise<void> {
  const supabase = getSupabaseClient();
  await supabase.rpc('watch_party_end', {
    p_party_id: partyId,
    p_device_id: getSyncOriginClientId(),
  });
}

export async function sendPartyChatMessage(partyId: string, body: string): Promise<void> {
  const supabase = getSupabaseClient();
  const clientId = `${getSyncOriginClientId()}-${Date.now()}`;
  const { error } = await supabase.rpc('watch_party_send_message', {
    p_party_id: partyId,
    p_device_id: getSyncOriginClientId(),
    p_body: body.trim(),
    p_client_id: clientId,
  });
  if (error) throw new Error(error.message);
}

export async function listPartyChatMessages(partyId: string): Promise<PartyChatMessage[]> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('watch_party_list_messages', {
    p_party_id: partyId,
    p_device_id: getSyncOriginClientId(),
  });
  if (error) return [];
  const obj = data as { messages?: PartyChatMessage[] } | PartyChatMessage[] | null;
  if (Array.isArray(obj)) return obj;
  return obj?.messages || [];
}

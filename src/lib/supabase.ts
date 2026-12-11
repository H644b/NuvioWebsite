import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ServerConfiguration } from '../types/nuvio';

export const OFFICIAL_SUPABASE_URL = 'https://api.nuvio.tv';
export const OFFICIAL_SUPABASE_FALLBACK_URL = 'https://api-two.nuvioapp.space';
export const OFFICIAL_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzgxNTIxMzQ2LCJleHAiOjE5MzkyMDEzNDZ9.tmQaj682pwzehpqlgCDMnySOqiUvpgRbrE43T4VJpDI';

const SERVER_CONFIG_KEY = 'nuvio_server_config_v1';
const CLIENT_ID_KEY = 'nuvio_sync_client_id_v1';

const RETRY_STATUS_CODES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526]);

export function getOfficialServerConfiguration(): ServerConfiguration {
  return {
    backendUrl: OFFICIAL_SUPABASE_URL,
    fallbackBackendUrl: OFFICIAL_SUPABASE_FALLBACK_URL,
    publishableKey: OFFICIAL_SUPABASE_ANON_KEY,
    isCustom: false,
    capabilities: {
      emailPasswordAuth: true,
      tvLogin: true,
      watchParty: true,
    },
  };
}

export function loadServerConfiguration(): ServerConfiguration {
  try {
    const raw = localStorage.getItem(SERVER_CONFIG_KEY);
    if (!raw) return getOfficialServerConfiguration();
    const parsed = JSON.parse(raw) as Partial<ServerConfiguration>;
    if (!parsed.backendUrl || !parsed.publishableKey) {
      return getOfficialServerConfiguration();
    }
    return {
      backendUrl: parsed.backendUrl.trim().replace(/\/+$/, ''),
      fallbackBackendUrl: parsed.fallbackBackendUrl?.trim().replace(/\/+$/, ''),
      publishableKey: parsed.publishableKey.trim(),
      isCustom: Boolean(parsed.isCustom),
      capabilities: {
        emailPasswordAuth: parsed.capabilities?.emailPasswordAuth ?? true,
        tvLogin: parsed.capabilities?.tvLogin ?? true,
        watchParty: parsed.capabilities?.watchParty ?? false,
      },
    };
  } catch {
    return getOfficialServerConfiguration();
  }
}

export function saveCustomServerConfiguration(backendUrl: string, publishableKey: string): ServerConfiguration {
  const normalizedUrl = backendUrl.trim().replace(/\/+$/, '');
  const cfg: ServerConfiguration = {
    backendUrl: normalizedUrl,
    publishableKey: publishableKey.trim(),
    isCustom: true,
    capabilities: {
      emailPasswordAuth: true,
      tvLogin: true,
      watchParty: true,
    },
  };
  localStorage.setItem(SERVER_CONFIG_KEY, JSON.stringify(cfg));
  resetSupabaseClient();
  return cfg;
}

export function resetToOfficialServer(): ServerConfiguration {
  localStorage.removeItem(SERVER_CONFIG_KEY);
  resetSupabaseClient();
  return getOfficialServerConfiguration();
}

export function getSyncOriginClientId(): string {
  try {
    const existing = localStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_KEY, generated);
    return generated;
  } catch {
    return 'web-ephemeral-client';
  }
}

function createFallbackFetch(primaryUrl: string, fallbackUrl?: string): typeof fetch {
  const normalizedPrimary = primaryUrl.replace(/\/+$/, '');
  const normalizedFallback = fallbackUrl?.replace(/\/+$/, '');

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    try {
      const response = await fetch(input, init);
      if (
        normalizedFallback &&
        normalizedFallback !== normalizedPrimary &&
        rawUrl.startsWith(normalizedPrimary) &&
        RETRY_STATUS_CODES.has(response.status)
      ) {
        const altUrl = normalizedFallback + rawUrl.slice(normalizedPrimary.length);
        return fetch(altUrl, init);
      }
      return response;
    } catch (error) {
      if (normalizedFallback && normalizedFallback !== normalizedPrimary && rawUrl.startsWith(normalizedPrimary)) {
        const altUrl = normalizedFallback + rawUrl.slice(normalizedPrimary.length);
        return fetch(altUrl, init);
      }
      throw error;
    }
  };
}

let cachedClient: SupabaseClient | null = null;

export function resetSupabaseClient(): void {
  cachedClient = null;
}

export function getSupabaseClient(): SupabaseClient {
  if (cachedClient) return cachedClient;
  const config = loadServerConfiguration();
  cachedClient = createClient(config.backendUrl, config.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'nuvio_supabase_auth_v1',
    },
    global: {
      fetch: createFallbackFetch(config.backendUrl, config.fallbackBackendUrl),
    },
  });
  return cachedClient;
}

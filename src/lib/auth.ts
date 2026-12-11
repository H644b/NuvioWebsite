import { getSupabaseClient, loadServerConfiguration } from './supabase';
import type { NuvioUser } from '../types/nuvio';

export interface DeviceLoginSession {
  deviceCode: string;
  userCode: string;
  formattedCode: string;
  verificationUrl: string;
  pollIntervalSeconds: number;
  nonce: string;
}

export function formatDeviceLinkCode(value: string): string {
  const normalized = value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (normalized.length <= 3) return normalized;
  return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
}

function generateNonce(): string {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
}

export async function getCurrentUser(): Promise<NuvioUser | null> {
  const supabase = getSupabaseClient();
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user || user.is_anonymous) return null;
  return {
    id: user.id,
    email: user.email || '',
  };
}

export async function signInWithEmail(email: string, password: string): Promise<NuvioUser> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('Sign in succeeded but no user was returned.');
  return {
    id: data.user.id,
    email: data.user.email || email.trim(),
  };
}

export async function signUpWithEmail(
  email: string,
  password: string,
): Promise<{ user: NuvioUser | null; needsConfirmation: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) throw new Error(error.message);
  const needsConfirmation = !data.session;
  return {
    user: data.user ? { id: data.user.id, email: data.user.email || email.trim() } : null,
    needsConfirmation,
  };
}

export async function sendPasswordReset(email: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
    redirectTo: window.location.origin,
  });
  if (error) throw new Error(error.message);
}

export async function signOutAccount(): Promise<void> {
  const supabase = getSupabaseClient();
  await supabase.auth.signOut();
}

export async function startDeviceLinkLogin(): Promise<DeviceLoginSession> {
  const supabase = getSupabaseClient();
  const config = loadServerConfiguration();
  const nonce = generateNonce();
  const redirectBase = config.isCustom ? `${config.backendUrl}/link` : 'https://nuvio.tv/link';

  const { data, error } = await supabase.rpc('start_device_login_session', {
    p_device_nonce: nonce,
    p_device_name: 'Nuvio Web',
    p_redirect_base_url: redirectBase,
  });

  if (error) throw new Error(error.message || 'Could not start device login session.');

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.device_code || !row.user_code || !row.verification_uri_complete) {
    throw new Error('Server returned an invalid device login session.');
  }

  return {
    deviceCode: String(row.device_code),
    userCode: String(row.user_code),
    formattedCode: formatDeviceLinkCode(String(row.user_code)),
    verificationUrl: String(row.verification_uri_complete),
    pollIntervalSeconds: Math.max(2, Math.min(10, Number(row.poll_interval_seconds || 3))),
    nonce,
  };
}

export async function pollDeviceLinkOnce(
  session: DeviceLoginSession,
): Promise<'pending' | 'approved' | 'expired'> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('poll_tv_login_session', {
    p_code: session.deviceCode,
    p_device_nonce: session.nonce,
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  const status = String(row?.status || '').trim().toLowerCase();
  if (status === 'approved') return 'approved';
  if (status === 'pending') return 'pending';
  return 'expired';
}

export async function exchangeDeviceLinkSession(session: DeviceLoginSession): Promise<NuvioUser> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.functions.invoke('tv-logins-exchange', {
    body: {
      code: session.deviceCode,
      device_nonce: session.nonce,
    },
  });

  if (error) throw new Error(error.message || 'Failed to complete device link.');

  const payload = typeof data === 'string' ? JSON.parse(data) : data;
  if (!payload?.access_token || !payload?.refresh_token) {
    throw new Error('Device link exchange did not return a valid session.');
  }

  const { data: sessionData, error: setErr } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  });
  if (setErr) throw new Error(setErr.message);

  const user = sessionData.user || payload.user;
  return {
    id: user?.id || 'linked',
    email: user?.email || '',
  };
}

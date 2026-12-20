import { supabase } from '../lib/supabaseClient';

export const SECURITY_QUESTIONS = [
  'What is your childhood nickname?',
  'What was the name of your first school?',
  'What is your favourite memorable place?',
  "What was your first pet's name?",
];

export const GMAIL_REGEX = /^[a-zA-Z0-9](?:[a-zA-Z0-9._%+-]{0,62}[a-zA-Z0-9])?@gmail\.com$/i;

const PENDING_PROFILE_PREFIX = 'vista_pending_profile:';

export function isValidGmail(email) {
  const cleaned = String(email || '').trim().toLowerCase();
  if (!cleaned || cleaned.includes('..')) return false;
  return GMAIL_REGEX.test(cleaned);
}

export function requireSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase client is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.'
    );
  }
  return supabase;
}

export async function getSupabaseAccessToken() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token || null;
}

async function hashSecurityAnswer(answer) {
  const normalized = String(answer || '').trim().toLowerCase();
  if (!normalized) return '';
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const encoded = new TextEncoder().encode(normalized);
    const digest = await window.crypto.subtle.digest('SHA-256', encoded);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sha256$${hex}`;
  }
  return '';
}

function savePendingProfile(email, payload) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        `${PENDING_PROFILE_PREFIX}${email.toLowerCase()}`,
        JSON.stringify(payload)
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

function popPendingProfile(email) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const key = `${PENDING_PROFILE_PREFIX}${email.toLowerCase()}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    window.localStorage.removeItem(key);
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function toPublicUser(authUser, profile = null) {
  const email = String(profile?.email || authUser?.email || '').toLowerCase();
  const fullName =
    profile?.full_name ||
    authUser?.user_metadata?.full_name ||
    (email.includes('@') ? email.split('@')[0] : 'Operator');
  return {
    id: authUser.id,
    full_name: fullName,
    email,
    created_at: profile?.created_at || authUser?.created_at || new Date().toISOString(),
  };
}

async function syncProfileRow(authUser, explicit = null, createIfMissing = false) {
  if (!authUser?.id || !authUser?.email) return null;
  const email = authUser.email.toLowerCase();
  const pending = explicit || popPendingProfile(email);
  if (!pending && !createIfMissing) {
    return null;
  }

  const client = requireSupabase();
  const row = {
    id: authUser.id,
    email,
    full_name:
      pending?.full_name ||
      authUser.user_metadata?.full_name ||
      (email.includes('@') ? email.split('@')[0] : 'Operator'),
    updated_at: new Date().toISOString(),
  };
  if (pending?.security_question) {
    row.security_question = pending.security_question;
  }
  if (pending?.security_answer_hash) {
    row.security_answer_hash = pending.security_answer_hash;
  }

  try {
    const { data } = await client
      .from('profiles')
      .upsert(row, { onConflict: 'id' })
      .select('id, full_name, email, created_at')
      .maybeSingle();
    return data || null;
  } catch {
    return null;
  }
}

async function fetchProfileRow(authUser) {
  const client = requireSupabase();
  try {
    const { data } = await client
      .from('profiles')
      .select('id, full_name, email, created_at')
      .eq('id', authUser.id)
      .maybeSingle();
    if (data) return data;
  } catch {
    // Fall back to metadata/sync
  }
  return syncProfileRow(authUser, null, true);
}

function formatSupabaseAuthError(error, fallback) {
  const msg = String(error?.message || '').trim();
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Invalid Gmail address or password.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your Gmail address via the verification link we sent before logging in.';
  }
  if (lower.includes('user already registered') || lower.includes('already exists')) {
    return 'An account with this Gmail address already exists. Please log in instead.';
  }
  if (lower.includes('rate limit') || error?.status === 429) {
    return 'Too many requests in a short time. Please wait a minute and try again.';
  }
  return msg || fallback;
}

export async function fetchCurrentUser() {
  if (!supabase) return null;

  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData?.session) {
    return null;
  }

  const { data: userData, error } = await supabase.auth.getUser();
  if (error || !userData?.user) {
    await supabase.auth.signOut().catch(() => {});
    return null;
  }

  const synced = await syncProfileRow(userData.user);
  const profile = synced || (await fetchProfileRow(userData.user));
  return toPublicUser(userData.user, profile);
}

export async function loginUser({ email, password }) {
  const client = requireSupabase();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!isValidGmail(cleanEmail)) {
    throw new Error('Please enter a valid @gmail.com address.');
  }
  if (!password) {
    throw new Error('Please enter your password.');
  }

  const { data, error } = await client.auth.signInWithPassword({
    email: cleanEmail,
    password,
  });

  if (error || !data?.user) {
    throw new Error(formatSupabaseAuthError(error, 'Invalid Gmail address or password.'));
  }

  const synced = await syncProfileRow(data.user);
  const profile = synced || (await fetchProfileRow(data.user));
  return toPublicUser(data.user, profile);
}

export async function signupUser({
  fullName,
  email,
  password,
  confirmPassword,
  securityQuestion,
  securityAnswer,
}) {
  const client = requireSupabase();
  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanAnswer = String(securityAnswer || '').trim();

  if (cleanName.length < 2) {
    throw new Error('Full Name must be at least 2 characters.');
  }
  if (!isValidGmail(cleanEmail)) {
    throw new Error('Registration requires a valid @gmail.com email address.');
  }
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (password !== confirmPassword) {
    throw new Error('Password and Confirm Password do not match.');
  }
  if (!securityQuestion) {
    throw new Error('Please select a Security Question.');
  }
  if (cleanAnswer.length < 2) {
    throw new Error('Security Answer must be at least 2 characters.');
  }

  const securityAnswerHash = await hashSecurityAnswer(cleanAnswer);
  const redirectOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  const { data, error } = await client.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        full_name: cleanName,
      },
      emailRedirectTo: redirectOrigin,
    },
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'Unable to create account.'));
  }

  if (!data?.user) {
    throw new Error('Unable to create account. Please try again.');
  }

  // Supabase returns an empty identities array when email confirmation is on and the email already exists.
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error('An account with this Gmail address already exists. Please log in instead.');
  }

  if (data.session) {
    const profile = await syncProfileRow(data.user, {
      full_name: cleanName,
      security_question: securityQuestion,
      security_answer_hash: securityAnswerHash,
    });
    return {
      user: toPublicUser(data.user, profile),
      confirmationRequired: false,
      message: 'Account created successfully.',
    };
  }

  savePendingProfile(cleanEmail, {
    full_name: cleanName,
    security_question: securityQuestion,
    security_answer_hash: securityAnswerHash,
  });

  return {
    user: toPublicUser(data.user, { full_name: cleanName }),
    confirmationRequired: true,
    message:
      'Verification link sent to your Gmail address. Please confirm your email and then sign in.',
  };
}

export async function resendConfirmationEmail(email) {
  const client = requireSupabase();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!isValidGmail(cleanEmail)) {
    throw new Error('Please enter a valid @gmail.com address.');
  }

  const redirectOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : undefined;

  const { error } = await client.auth.resend({
    type: 'signup',
    email: cleanEmail,
    options: {
      emailRedirectTo: redirectOrigin,
    },
  });

  if (error) {
    throw new Error(formatSupabaseAuthError(error, 'Failed to resend verification email.'));
  }

  return {
    message: 'Verification email resent. Please check your Gmail inbox and spam folder.',
  };
}

export async function logoutUser() {
  if (!supabase) return;
  await supabase.auth.signOut();
}

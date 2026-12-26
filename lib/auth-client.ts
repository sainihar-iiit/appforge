'use client';

import { useEffect, useState } from 'react';

export type CloudHikeUser = {
  id: string;
  name: string;
  email: string;
  credits: number | null;
};

type Session = { user: CloudHikeUser };
type AuthResponse = { data: Session | null; error: { message: string } | null };

async function postAuth(path: string, values: Record<string, string>): Promise<AuthResponse> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(values),
      credentials: 'same-origin',
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      return { data: null, error: { message: payload.error || 'We could not complete that request. Please try again.' } };
    }
    window.dispatchEvent(new Event('appforge:session-change'));
    return { data: payload, error: null };
  } catch {
    return { data: null, error: { message: 'Unable to reach the sign-in service. Check your connection and try again.' } };
  }
}

export const authClient = {
  useSession() {
    const [data, setData] = useState<Session | null>(null);
    const [isPending, setIsPending] = useState(true);

    useEffect(() => {
      let active = true;
      const refresh = async () => {
        try {
          const response = await fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' });
          const payload = response.ok ? await response.json() : { user: null };
          if (active) setData(payload.user ? { user: payload.user as CloudHikeUser } : null);
        } catch {
          if (active) setData(null);
        } finally {
          if (active) setIsPending(false);
        }
      };

      void refresh();
      window.addEventListener('appforge:session-change', refresh);
      return () => {
        active = false;
        window.removeEventListener('appforge:session-change', refresh);
      };
    }, []);

    return { data, isPending };
  },
  signIn: {
    email: (values: { email: string; password: string }) => postAuth('/api/auth/sign-in/email', values),
  },
  signUp: {
    email: (values: { name: string; email: string; password: string }) => postAuth('/api/auth/sign-up/email', values),
  },
  async signOut() {
    try {
      await fetch('/api/auth/sign-out', { method: 'POST', credentials: 'same-origin' });
    } finally {
      window.dispatchEvent(new Event('appforge:session-change'));
    }
  },
};

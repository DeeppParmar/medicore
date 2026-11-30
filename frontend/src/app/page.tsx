'use client';

import { useState } from 'react';
import { z } from 'zod';
import { apiFetch, AuthUser } from '@/lib/api';
import { RoleDashboard } from '@/components/RoleDashboard';

const loginSchema = z.object({
  email: z.string().email('Valid email required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

const DEMO_ACCOUNTS = [
  { label: 'Patient', email: 'patient@medicore.local' },
  { label: 'Receptionist', email: 'receptionist@medicore.local' },
  { label: 'Doctor', email: 'doctor@medicore.local' },
  { label: 'Nurse', email: 'nurse@medicore.local' },
  { label: 'Lab Tech', email: 'lab@medicore.local' },
  { label: 'Billing', email: 'billing@medicore.local' },
  { label: 'Admin', email: 'admin@medicore.local' },
];

export default function HomePage() {
  const [email, setEmail] = useState('doctor@medicore.local');
  const [password, setPassword] = useState('MediCorePass123!');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<{ token: string; user: AuthUser } | null>(null);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Invalid credentials');
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<{ accessToken: string; user: AuthUser }>('/auth/login', null, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setSession({ token: data.accessToken, user: data.user });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  if (session) {
    return (
      <RoleDashboard
        user={session.user}
        token={session.token}
        onLogout={() => setSession(null)}
      />
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">MediCore</h1>
        <p className="mt-1 text-sm text-slate-600">
          Hospital, Appointment &amp; Patient Care Management (Synthetic Data)
        </p>

        <form onSubmit={handleLogin} className="mt-6 space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-700">
              Email
            </label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-700">
              Password
            </label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              required
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-rose-600">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {loading ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="mt-6 border-t border-slate-200 pt-4">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
            Synthetic Role Quick-Fill
          </p>
          <div className="flex flex-wrap gap-1.5">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setEmail(acc.email);
                  setPassword('MediCorePass123!');
                }}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100"
              >
                {acc.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}

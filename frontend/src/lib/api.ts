export type UserRole =
  | 'patient'
  | 'receptionist'
  | 'doctor'
  | 'nurse'
  | 'laboratory_technician'
  | 'billing_officer'
  | 'hospital_administrator';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  staffProfileId?: string | null;
  patientId?: string | null;
  permissions?: string[];
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
export const PYTHON_URL = process.env.NEXT_PUBLIC_PYTHON_URL || 'http://localhost:8000';

export async function apiFetch<T = unknown>(
  path: string,
  token: string | null,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || `Request failed (${res.status})`);
  }
  return body as T;
}

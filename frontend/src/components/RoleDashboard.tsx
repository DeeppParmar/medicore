'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch, AuthUser, PYTHON_URL } from '../lib/api';

const patientSchema = z.object({
  firstName: z.string().min(1, 'First name required'),
  lastName: z.string().min(1, 'Last name required'),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  sex: z.enum(['M', 'F', 'O', 'U']),
  phone: z.string().min(5, 'Phone required'),
});

interface Props {
  user: AuthUser;
  token: string;
  onLogout: () => void;
}

export function RoleDashboard({ user, token, onLogout }: Props) {
  const qc = useQueryClient();
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [auditOutcome, setAuditOutcome] = useState<string>('');
  const [consentRole, setConsentRole] = useState<string>('');

  // Patient registration form (receptionist/admin)
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dob, setDob] = useState('1990-01-01');
  const [sex, setSex] = useState<'M' | 'F' | 'O' | 'U'>('F');
  const [phone, setPhone] = useState('+1-555-0150');

  // Appointment booking form
  const [apptPatientId, setApptPatientId] = useState('');
  const [apptProviderId, setApptProviderId] = useState('');
  const [apptStart, setApptStart] = useState('2026-12-15T10:00:00Z');
  const [apptEnd, setApptEnd] = useState('2026-12-15T10:30:00Z');
  const [apptReason, setApptReason] = useState('Routine follow-up');

  const perms = user.permissions;
  const hasPerm = (p: string, fallbackRoles: string[]) =>
    perms ? perms.includes(p) : fallbackRoles.includes(user.role);

  const canSeePatients =
    hasPerm('patient:read_all', ['receptionist', 'doctor', 'nurse', 'hospital_administrator', 'billing_officer']);
  const canCreatePatient = hasPerm('patient:create', ['receptionist', 'doctor', 'nurse', 'hospital_administrator']);
  const canSeeAppointments =
    hasPerm('appointment:read_own', ['patient']) ||
    hasPerm('appointment:read_all', ['receptionist', 'doctor', 'nurse', 'hospital_administrator']);
  const canBookAppointment = hasPerm('appointment:create', ['patient', 'receptionist', 'doctor', 'nurse', 'hospital_administrator']);
  const canSeeClinical =
    hasPerm('encounter:read_own', ['patient']) ||
    hasPerm('encounter:read_all', ['doctor', 'nurse', 'hospital_administrator']);
  const canSeeLabs =
    hasPerm('lab_order:read_own', ['patient']) ||
    hasPerm('lab_order:read_all', ['doctor', 'nurse', 'laboratory_technician', 'hospital_administrator']);
  const canSeeBilling =
    hasPerm('invoice:read_own', ['patient']) ||
    hasPerm('invoice:read_all', ['billing_officer', 'receptionist', 'hospital_administrator']);
  const canManageInvoices = hasPerm('invoice:update_status', ['billing_officer', 'hospital_administrator']);
  const canManageConsent = hasPerm('consent:manage', ['patient', 'receptionist', 'hospital_administrator']);
  const canReadAudit = hasPerm('audit:read', ['hospital_administrator']);

  const patientsQ = useQuery({
    queryKey: ['patients'],
    queryFn: () => apiFetch<{ data: Array<Record<string, string>> }>('/patients', token),
    enabled: canSeePatients,
  });

  const providersQ = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiFetch<{ data: Array<Record<string, string>> }>('/providers', token),
    enabled: canSeeAppointments,
  });

  const apptsQ = useQuery({
    queryKey: ['appointments'],
    queryFn: () => apiFetch<{ data: Array<Record<string, string>> }>('/appointments', token),
    enabled: canSeeAppointments,
  });

  const encountersQ = useQuery({
    queryKey: ['encounters'],
    queryFn: () => apiFetch<{ data: Array<Record<string, string>> }>('/encounters', token),
    enabled: canSeeClinical,
  });

  const labsQ = useQuery({
    queryKey: ['lab-orders'],
    queryFn: () => apiFetch<{ data: Array<Record<string, string>> }>('/labs/orders', token),
    enabled: canSeeLabs,
  });

  const invoicesQ = useQuery({
    queryKey: ['invoices'],
    queryFn: () => apiFetch<{ data: Array<Record<string, unknown>> }>('/invoices', token),
    enabled: canSeeBilling,
  });

  const consentsQ = useQuery({
    queryKey: ['consents', user.patientId],
    queryFn: () => apiFetch<{ data: Array<Record<string, string>> }>(`/consents/${user.patientId}`, token),
    enabled: user.role === 'patient' && Boolean(user.patientId),
  });

  const auditsQ = useQuery({
    queryKey: ['audit-logs', auditOutcome],
    queryFn: () =>
      apiFetch<{ data: Array<Record<string, string>> }>(
        `/audit-logs?limit=15${auditOutcome ? `&outcome=${auditOutcome}` : ''}`,
        token,
      ),
    enabled: canReadAudit,
  });

  const permissionsMatrixQ = useQuery({
    queryKey: ['permissions-matrix'],
    queryFn: () => apiFetch<{ data: Record<string, string[]> }>('/auth/permissions', token),
    enabled: canReadAudit,
  });

  const analyticsQ = useQuery({
    queryKey: ['python-analytics'],
    queryFn: async () => {
      const res = await fetch(`${PYTHON_URL}/api/v1/analytics/appointments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          records: (apptsQ.data?.data || []).map((a) => ({
            appointment_id: a.id,
            provider_id: a.provider_id,
            department: a.department_name || 'General',
            status: a.status,
            scheduled_start: a.scheduled_start,
            duration_minutes: 30,
          })),
        }),
      });
      return res.json();
    },
    enabled: canReadAudit && Boolean(apptsQ.data),
  });

  const createPatient = useMutation({
    mutationFn: async () => {
      const parsed = patientSchema.parse({ firstName, lastName, dateOfBirth: dob, sex, phone });
      return apiFetch('/patients', token, { method: 'POST', body: JSON.stringify(parsed) });
    },
    onSuccess: () => {
      setErrorMsg(null);
      setStatusMsg('Synthetic patient registered.');
      setFirstName('');
      setLastName('');
      void qc.invalidateQueries({ queryKey: ['patients'] });
    },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  const bookAppointment = useMutation({
    mutationFn: async () =>
      apiFetch('/appointments', token, {
        method: 'POST',
        body: JSON.stringify({
          patientId: apptPatientId || user.patientId,
          providerId: apptProviderId,
          scheduledStart: apptStart,
          scheduledEnd: apptEnd,
          timezone: 'UTC',
          reason: apptReason,
        }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setStatusMsg('Appointment booked.');
      void qc.invalidateQueries({ queryKey: ['appointments'] });
    },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  const toggleConsent = useMutation({
    mutationFn: async (vars: { scope: string; status: 'granted' | 'revoked' }) =>
      apiFetch('/consents', token, {
        method: 'POST',
        body: JSON.stringify({
          patientId: user.patientId,
          ...vars,
          ...(consentRole ? { grantedToRole: consentRole } : {}),
          reason: 'Patient portal update',
        }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setStatusMsg('Consent preference updated.');
      void qc.invalidateQueries({ queryKey: ['consents', user.patientId] });
    },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  const markInvoicePaid = useMutation({
    mutationFn: async (id: string) =>
      apiFetch(`/invoices/${id}/status`, token, { method: 'PATCH', body: JSON.stringify({ status: 'paid' }) }),
    onSuccess: () => {
      setStatusMsg('Invoice marked paid.');
      void qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (e: Error) => setErrorMsg(e.message),
  });

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">MediCore Operations Portal</h1>
          <p className="text-sm text-slate-600">
            Signed in as <span className="font-medium">{user.fullName}</span> ({user.role}) — Synthetic Data Only
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Sign out
        </button>
      </header>

      {statusMsg && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Patient Consent Portal */}
      {user.role === 'patient' && canManageConsent && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">My Consent Controls</h2>
            <select
              aria-label="Consent target role"
              value={consentRole}
              onChange={(e) => setConsentRole(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1 text-xs"
            >
              <option value="">All authorized staff roles</option>
              <option value="doctor">doctor only</option>
              <option value="nurse">nurse only</option>
              <option value="laboratory_technician">laboratory_technician only</option>
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {['clinical_records', 'lab_sharing', 'fhir_exchange', 'notifications'].map((scope) => {
              const latest = consentsQ.data?.data?.find((c) => c.scope === scope)?.status || 'not_set';
              return (
                <div key={scope} className="rounded-lg border border-slate-200 p-3">
                  <div className="text-sm font-medium">{scope}</div>
                  <div className="mb-2 text-xs text-slate-500">Current: {latest}</div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => toggleConsent.mutate({ scope, status: 'granted' })}
                      className="rounded bg-slate-900 px-2 py-1 text-xs text-white"
                    >
                      Grant
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleConsent.mutate({ scope, status: 'revoked' })}
                      className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-700"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Receptionist / Admin: Patient Registration */}
      {canCreatePatient && user.role !== 'doctor' && user.role !== 'nurse' && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">Register Synthetic Patient</h2>
          <form
            className="grid gap-3 sm:grid-cols-6"
            onSubmit={(e) => {
              e.preventDefault();
              createPatient.mutate();
            }}
          >
            <input
              aria-label="First name"
              placeholder="First name"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5 text-sm"
            />
            <input
              aria-label="Last name"
              placeholder="Last name"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5 text-sm"
            />
            <input
              aria-label="Date of birth"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5 text-sm"
            />
            <select
              aria-label="Sex"
              value={sex}
              onChange={(e) => setSex(e.target.value as 'M' | 'F' | 'O' | 'U')}
              className="rounded border border-slate-300 px-2 py-1.5 text-sm"
            >
              <option value="F">F</option>
              <option value="M">M</option>
              <option value="O">O</option>
              <option value="U">U</option>
            </select>
            <input
              aria-label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1.5 text-sm"
            />
            <button type="submit" className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
              Register
            </button>
          </form>
        </section>
      )}

      {/* Appointments */}
      {canSeeAppointments && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">Appointments</h2>
          {canBookAppointment && (
            <form
              className="mb-4 grid gap-2 sm:grid-cols-5"
              onSubmit={(e) => {
                e.preventDefault();
                bookAppointment.mutate();
              }}
            >
              {user.role !== 'patient' && (
                <select
                  aria-label="Patient"
                  value={apptPatientId}
                  onChange={(e) => setApptPatientId(e.target.value)}
                  className="rounded border border-slate-300 px-2 py-1.5 text-sm"
                >
                  <option value="">Select patient...</option>
                  {patientsQ.data?.data?.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.first_name} {p.last_name} ({p.mrn})
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="Provider"
                value={apptProviderId}
                onChange={(e) => setApptProviderId(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1.5 text-sm"
              >
                <option value="">Select provider...</option>
                {providersQ.data?.data?.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.full_name} ({pr.specialty})
                  </option>
                ))}
              </select>
              <input
                aria-label="Start ISO"
                value={apptStart}
                onChange={(e) => setApptStart(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1.5 text-sm"
              />
              <input
                aria-label="End ISO"
                value={apptEnd}
                onChange={(e) => setApptEnd(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1.5 text-sm"
              />
              <button type="submit" className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white">
                Book Slot
              </button>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2">Patient</th>
                  <th className="py-2">Provider</th>
                  <th className="py-2">Start</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody>
                {apptsQ.data?.data?.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100">
                    <td className="py-2">{a.patient_name || a.patient_id}</td>
                    <td className="py-2">{a.provider_name}</td>
                    <td className="py-2">{new Date(a.scheduled_start).toISOString()}</td>
                    <td className="py-2 font-medium">{a.status}</td>
                    <td className="py-2">{a.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Clinical Encounters */}
      {canSeeClinical && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-semibold">Clinical Encounters</h2>
          {encountersQ.isLoading ? (
            <p className="text-sm text-slate-500">Loading encounters...</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {encountersQ.data?.data?.map((e) => (
                <li key={e.id} className="rounded border border-slate-100 p-2">
                  <span className="font-medium">{e.chief_complaint}</span> — Status: {e.status} (Provider: {e.provider_name})
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Laboratory Orders & Results */}
      {canSeeLabs && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-semibold">Laboratory Orders & Results</h2>
          <ul className="space-y-2 text-sm">
            {labsQ.data?.data?.map((l) => (
              <li key={l.id} className="rounded border border-slate-100 p-2">
                <span className="font-medium">{l.test_code}</span> ({l.test_name}) — {l.status}
                {l.value ? ` | Result: ${l.value} ${l.unit} (${l.abnormal_flag})` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Billing Invoices */}
      {canSeeBilling && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-semibold">Billing Invoices</h2>
          <div className="space-y-2 text-sm">
            {invoicesQ.data?.data?.map((inv) => (
              <div key={String(inv.id)} className="flex items-center justify-between rounded border border-slate-100 p-2">
                <span>
                  <span className="font-medium">{String(inv.invoice_number)}</span> — ${(Number(inv.amount_cents) / 100).toFixed(2)} ({String(inv.status)})
                </span>
                {canManageInvoices && inv.status === 'issued' && (
                  <button
                    type="button"
                    onClick={() => markInvoicePaid.mutate(String(inv.id))}
                    className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white"
                  >
                    Mark Paid
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Hospital Admin: Python Analytics + Audit Logs + Role-Permission Matrix */}
      {canReadAudit && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-lg font-semibold">Operational Analytics (FastAPI)</h2>
            {analyticsQ.data ? (
              <div className="space-y-1 text-sm">
                <p>Utilization: {analyticsQ.data.utilization_percent}%</p>
                <p>Average Wait: {analyticsQ.data.average_wait_minutes} min</p>
                <p className="text-xs text-slate-500">{analyticsQ.data.advisory_notice}</p>
              </div>
            ) : (
              <p className="text-sm text-slate-500">Analytics service standby.</p>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-lg font-semibold">Recent Audit Logs</h2>
              <select
                aria-label="Audit outcome filter"
                value={auditOutcome}
                onChange={(e) => setAuditOutcome(e.target.value)}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              >
                <option value="">All outcomes</option>
                <option value="allow">allow</option>
                <option value="deny">deny</option>
              </select>
            </div>
            <ul className="max-h-56 space-y-1 overflow-y-auto text-xs">
              {auditsQ.data?.data?.map((a) => (
                <li key={a.id} className="rounded bg-slate-50 p-1.5">
                  [{a.outcome}] {a.actor_role} → {a.action} ({a.resource_type})
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
            <h2 className="mb-2 text-lg font-semibold">Role &amp; Permission Matrix</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Object.entries(permissionsMatrixQ.data?.data || {}).map(([roleName, rolePerms]) => (
                <div key={roleName} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                  <div className="mb-1 font-semibold text-slate-900">{roleName}</div>
                  <div className="flex flex-wrap gap-1">
                    {rolePerms.map((p) => (
                      <span key={p} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

import '../test/setup';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoleDashboard } from './RoleDashboard';

afterEach(() => {
  cleanup();
});

function renderWithQuery(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('RoleDashboard RBAC UI rendering', () => {
  it('shows consent controls for patient and hides admin audit logs', () => {
    renderWithQuery(
      <RoleDashboard
        user={{ id: 'u1', email: 'patient@medicore.local', fullName: 'Samira', role: 'patient', patientId: 'p1' }}
        token="tok"
        onLogout={vi.fn()}
      />,
    );
    expect(screen.getByText('My Consent Controls')).toBeInTheDocument();
    expect(screen.queryByText('Recent Audit Logs')).not.toBeInTheDocument();
    expect(screen.queryByText('Register Synthetic Patient')).not.toBeInTheDocument();
  });

  it('shows audit logs, analytics, and permission matrix for hospital_administrator', () => {
    renderWithQuery(
      <RoleDashboard
        user={{ id: 'u2', email: 'admin@medicore.local', fullName: 'Avery', role: 'hospital_administrator' }}
        token="tok"
        onLogout={vi.fn()}
      />,
    );
    expect(screen.getByText('Recent Audit Logs')).toBeInTheDocument();
    expect(screen.getByText('Operational Analytics (FastAPI)')).toBeInTheDocument();
    expect(screen.getByText('Role & Permission Matrix')).toBeInTheDocument();
  });

  it('shows only lab orders for laboratory_technician', () => {
    renderWithQuery(
      <RoleDashboard
        user={{ id: 'u3', email: 'lab@medicore.local', fullName: 'Liam', role: 'laboratory_technician' }}
        token="tok"
        onLogout={vi.fn()}
      />,
    );
    expect(screen.getByText('Laboratory Orders & Results')).toBeInTheDocument();
    expect(screen.queryByText('Billing Invoices')).not.toBeInTheDocument();
    expect(screen.queryByText('Clinical Encounters')).not.toBeInTheDocument();
  });
});

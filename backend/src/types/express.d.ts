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
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
    }
  }
}

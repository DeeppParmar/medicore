import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

globalThis.fetch = vi.fn(async () => ({
  ok: true,
  json: async () => ({ data: [] }),
})) as unknown as typeof fetch;

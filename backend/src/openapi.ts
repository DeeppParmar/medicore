export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'MediCore Hospital Operations API',
    version: '1.0.0',
    description:
      'REST API for synthetic patient care, appointments, encounters, prescriptions, lab orders/results, billing, consent, audit logs, and FHIR R4 exchange.',
  },
  servers: [{ url: '/api/v1', description: 'API v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Invalid request payload' },
            },
          },
          requestId: { type: 'string', example: 'a1b2c3d4-...' },
        },
      },
    },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/auth/login': {
      post: {
        summary: 'Authenticate user and issue JWT + refresh token',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', example: 'doctor@medicore.local' },
                  password: { type: 'string', example: 'MediCorePass123!' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Authenticated' },
          '401': { description: 'Invalid credentials' },
        },
      },
    },
    '/patients': {
      get: { summary: 'List patients (paginated, role-filtered)', responses: { '200': { description: 'Patient list' } } },
      post: { summary: 'Register synthetic patient', responses: { '201': { description: 'Patient created' } } },
    },
    '/patients/{id}': {
      get: {
        summary: 'Get patient by ID (IDOR protected)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'Patient record' }, '403': { description: 'Forbidden' } },
      },
    },
    '/providers': {
      get: { summary: 'List providers and weekly schedules', responses: { '200': { description: 'Providers' } } },
    },
    '/appointments': {
      get: { summary: 'List appointments', responses: { '200': { description: 'Appointments' } } },
      post: {
        summary: 'Book appointment with overlap lock & idempotency',
        responses: { '201': { description: 'Booked' }, '409': { description: 'Overlapping appointment conflict' } },
      },
    },
    '/encounters': {
      get: { summary: 'List clinical encounters (consent-checked)', responses: { '200': { description: 'Encounters' } } },
      post: { summary: 'Start clinical encounter', responses: { '201': { description: 'Created' } } },
    },
    '/prescriptions': {
      get: { summary: 'List prescriptions', responses: { '200': { description: 'Prescriptions' } } },
      post: { summary: 'Order prescription (doctor only)', responses: { '201': { description: 'Ordered' } } },
    },
    '/labs/orders': {
      get: { summary: 'List lab orders and results', responses: { '200': { description: 'Lab orders' } } },
      post: { summary: 'Create lab order', responses: { '201': { description: 'Created' } } },
    },
    '/labs/orders/{id}/result': {
      post: {
        summary: 'Record verified lab result (lab technician only, patient match enforced)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '201': { description: 'Result recorded' }, '409': { description: 'Patient mismatch' } },
      },
    },
    '/invoices': {
      get: { summary: 'List billing invoices', responses: { '200': { description: 'Invoices' } } },
      post: { summary: 'Create invoice (billing officer/admin)', responses: { '201': { description: 'Created' } } },
    },
    '/consents': {
      post: { summary: 'Grant or revoke patient consent', responses: { '201': { description: 'Consent updated' } } },
    },
    '/fhir/export/patient/{patientId}': {
      post: {
        summary: 'Export FHIR R4 Bundle for patient (requires fhir_exchange consent)',
        parameters: [{ name: 'patientId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: { '200': { description: 'FHIR Bundle' }, '403': { description: 'Consent required' } },
      },
    },
  },
};

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { checkDbHealth } from './db/client';
import { metrics } from './lib/logger';
import { errorHandler } from './middleware/errorHandler';
import { requestContext } from './middleware/requestContext';
import { openApiSpec } from './openapi';
import appointmentsRouter from './routes/appointments';
import auditRouter from './routes/audit';
import authRouter from './routes/auth';
import billingRouter from './routes/billing';
import consentsRouter from './routes/consents';
import encountersRouter from './routes/encounters';
import fhirRouter from './routes/fhir';
import labsRouter from './routes/labs';
import notificationsRouter from './routes/notifications';
import patientsRouter from './routes/patients';
import prescriptionsRouter from './routes/prescriptions';
import staffRouter from './routes/staff';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));
  app.use(requestContext);

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'medicore-backend' });
  });

  app.get('/ready', async (_req, res) => {
    const dbOk = await checkDbHealth();
    if (!dbOk) {
      res.status(503).json({ status: 'not_ready', db: false });
      return;
    }
    res.json({ status: 'ready', db: true });
  });

  app.get('/metrics', (_req, res) => {
    res.json({
      requestsTotal: metrics.requestsTotal,
      errorsTotal: metrics.errorsTotal,
      byStatus: Object.fromEntries(metrics.byStatus),
      startedAt: metrics.startedAt,
    });
  });

  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/patients', patientsRouter);
  app.use('/api/v1', staffRouter);
  app.use('/api/v1/appointments', appointmentsRouter);
  app.use('/api/v1/encounters', encountersRouter);
  app.use('/api/v1/prescriptions', prescriptionsRouter);
  app.use('/api/v1/labs', labsRouter);
  app.use('/api/v1/invoices', billingRouter);
  app.use('/api/v1/consents', consentsRouter);
  app.use('/api/v1/audit-logs', auditRouter);
  app.use('/api/v1/fhir', fhirRouter);
  app.use('/api/v1/notifications', notificationsRouter);

  app.use(errorHandler);
  return app;
}

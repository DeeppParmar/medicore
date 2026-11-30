export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev-only-access-secret-change-in-prod-32c',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-only-refresh-secret-change-in-prod-32c',
  jwtAccessTtl: process.env.JWT_ACCESS_TTL || '15m',
  jwtRefreshTtlDays: 7,
  pythonServiceUrl: process.env.PYTHON_SERVICE_URL || 'http://localhost:8000',
  fhirBaseUrl: process.env.FHIR_BASE_URL || 'http://localhost:4000/api/v1/fhir/mock',
  redisUrl: process.env.REDIS_URL || '',
};

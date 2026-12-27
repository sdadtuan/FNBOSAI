export function requireJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is required');
  }
  const env = process.env.NODE_ENV || 'development';
  if ((env === 'production' || env === 'staging') && secret === 'change-me-fnbosai-jwt-dev-only') {
    throw new Error('JWT_SECRET must be replaced in staging/production');
  }
  return secret;
}

export function isLocalOrTest() {
  const env = process.env.NODE_ENV || 'development';
  return env === 'development' || env === 'test';
}

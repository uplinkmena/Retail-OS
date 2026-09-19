const env = process.env;
function required(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required env var ${name}`);
  return v;
}
export const VERSION = '0.1.0';
export const config = {
  port: Number(env.PORT || 3000),
  publicUrl: env.PUBLIC_URL || 'http://localhost:3000',
  databaseUrl: required('DATABASE_URL'),
  redisUrl: env.REDIS_URL || 'redis://redis:6379',
  jwtSecret: required('JWT_SECRET'),
  mediaDir: env.MEDIA_DIR || '/data/media',
  /** First start only: creates the first platform owner (UPLINK staff who manage stores). */
  bootstrapPlatformEmail: env.BOOTSTRAP_PLATFORM_EMAIL || 'owner@uplink.local',
  bootstrapPlatformPassword: env.BOOTSTRAP_PLATFORM_PASSWORD || '',
  logLevel: env.LOG_LEVEL || 'info',
  staffCookie: 'ros_staff',
  platformCookie: 'ros_platform',
  get secureCookies() { return this.publicUrl.startsWith('https'); },
};

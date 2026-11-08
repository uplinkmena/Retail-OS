const env = process.env;
function required(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required env var ${name}`);
  return v;
}
export const VERSION = '0.42.0';
export const config = {
  port: Number(env.PORT || 3000),
  publicUrl: env.PUBLIC_URL || 'http://localhost:3000',
  databaseUrl: required('DATABASE_URL'),
  redisUrl: env.REDIS_URL || 'redis://redis:6379',
  jwtSecret: required('JWT_SECRET'),
  /** Encrypts secrets we must be able to use again (a store's UPLINK WA key). Falls back to JWT_SECRET. */
  secretKey: env.SECRET_KEY || required('JWT_SECRET'),
  /**
   * UPLINK WA: inside the docker network on the server; on a shop's own PC (the Windows program) its public address, because the PC
   * reaches it over the internet. A store may still be pointed at another address from the WhatsApp section.
   */
  waBaseUrl: env.WA_BASE_URL || (env.EDITION === 'desktop' ? 'https://otp.uplinko-tech.com' : 'http://uplink-otp:3000'),
  mediaDir: env.MEDIA_DIR || '/data/media',
  /** 'desktop' = the Windows program on the shop's own PC: backups on by default, to its own disk and flash drive. */
  edition: (env.EDITION === 'desktop' ? 'desktop' : 'server') as 'desktop' | 'server',
  backupDir: env.BACKUP_DIR || '/data/backups',
  /** The Windows program's installer for customers (/download), put there by a release; mounted read-only on the server. */
  downloadsDir: env.DOWNLOADS_DIR || '/data/downloads',
  /**
   * The Windows program asks UPLINKO Control here, once a day, whether a newer version is meant for it. Empty = never asks (the
   * server edition is updated by a person running deploy/update.sh). Every file is checked against the keys the program carries,
   * so this address decides what is offered, never what gets installed.
   */
  updateUrl: (env.UPDATE_URL ?? env.CONTROL_URL ?? (env.EDITION === 'desktop' ? 'https://control.uplinko-tech.com' : '')).trim().replace(/\/+$/, ''),
  /**
   * UPLINKO Control's public address, for the Windows program's one-time activation with a serial (src/platform/online-activation.ts).
   * Empty = no online activation (the server edition activates through its system credential instead).
   */
  controlUrl: (env.CONTROL_URL ?? (env.EDITION === 'desktop' ? 'https://control.uplinko-tech.com' : '')).trim().replace(/\/+$/, ''),
  /** Where updates wait on the PC: beside the backups, inside the folder only SYSTEM and administrators can open. */
  updatesDir: env.UPDATES_DIR || '',
  /** Shared with UPLINKO Control to sign trial provisioning; the deploy reads it from a root-only file. Never logged. */
  trialProvisionSecret: env.TRIAL_PROVISION_SECRET || '',
  /** A spare database a test restore may use when the app's own role may not create one of its own. */
  verifyDatabaseUrl: env.BACKUP_VERIFY_DATABASE_URL || env.TEST_DATABASE_URL || '',
  /** First start only: creates the first platform owner (UPLINK staff who manage stores). */
  bootstrapPlatformEmail: env.BOOTSTRAP_PLATFORM_EMAIL || 'owner@uplink.local',
  bootstrapPlatformPassword: env.BOOTSTRAP_PLATFORM_PASSWORD || '',
  logLevel: env.LOG_LEVEL || 'info',
  staffCookie: 'ros_staff',
  /** The customer ordering from their own phone; a different door from the staff one, and a different cookie. */
  shopCookie: 'ros_shop',
  platformCookie: 'ros_platform',
  mallCookie: 'ros_mall',
  get secureCookies() { return this.publicUrl.startsWith('https'); },
};

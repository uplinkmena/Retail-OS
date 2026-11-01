/**
 * The public keys an update has to be signed with before the Windows program will install it.
 *
 * The private half lives on web01 (/root/.uplinko-update-key, root 600, with a second copy on the Proxmox host): never in a repo,
 * never in an image or a running service, never sent anywhere. desktop/build.sh reads it once, in a throwaway container with no
 * network, to sign. A file signed anywhere else cannot be installed, whoever serves it — UPLINKO Control included.
 * To change keys: add the new one here, ship a release signed with the OLD key that carries both, then sign with the new one.
 */
export const UPDATE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'upd202611-69e5ca': '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA9Yb9x7dyBj3/MbAosy5IZY3PmCMhCAAvFyLFZYpGTaI=\n-----END PUBLIC KEY-----\n',
});

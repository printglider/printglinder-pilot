/**
 * What the admin knows at build time (D-070): the public URL of the API and which login it uses (D-137).
 * No secrets here: everything NEXT_PUBLIC_* ends up in the browser's JavaScript.
 * Next inlines these only when read as `process.env.NEXT_PUBLIC_…`, literally.
 */

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');

/** Login providers the admin can use. Clerk (D-111) joins this list before the first deployment. */
export const AUTH_PROVIDERS = ['fake'] as const;
export type AuthProviderName = (typeof AUTH_PROVIDERS)[number];

export function authProviderFrom(value: string | undefined): AuthProviderName {
  const name = value ?? 'fake';
  if ((AUTH_PROVIDERS as readonly string[]).includes(name)) return name as AuthProviderName;
  throw new Error(`NEXT_PUBLIC_ADMIN_AUTH_PROVIDER must be one of ${AUTH_PROVIDERS.join(', ')}; got "${name}"`);
}

export const AUTH_PROVIDER = authProviderFrom(process.env.NEXT_PUBLIC_ADMIN_AUTH_PROVIDER);

/** Development builds check every API answer against the contract and warn in the console (D-136). */
export const CHECK_CONTRACT = process.env.NODE_ENV === 'development';

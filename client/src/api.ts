import { healthSchema, publicConfigSchema, type Health, type PublicConfig } from '@anime-draft/shared';

export async function fetchConfig(): Promise<PublicConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error(`The server replied with status ${response.status}.`);
  return publicConfigSchema.parse(await response.json());
}

/** A 503 still carries a health report, because it means the database is down. */
export async function fetchHealth(): Promise<Health> {
  const response = await fetch('/api/health');
  return healthSchema.parse(await response.json());
}

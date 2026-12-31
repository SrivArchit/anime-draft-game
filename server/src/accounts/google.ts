// Checks the ID token that Google's button gives to the page.
//
// The token also holds the player's email, name and photo. Only the account ID is read.
// Google's library quotes the whole token in its error texts, so none of its errors may
// ever be logged or passed on.

import { OAuth2Client } from 'google-auth-library';
import { GoogleUnreachableError, type CheckGoogle } from './googleCheck.ts';

type Certificates = Awaited<ReturnType<OAuth2Client['getFederatedSignonCertsAsync']>>['certs'];

const issuers = ['https://accounts.google.com', 'accounts.google.com'];

/** Only tests pass their own certificates. The real ones come from Google, and the library keeps them for a while. */
export function createGoogleCheck(clientId: string, loadCertificates?: () => Promise<Certificates>): CheckGoogle {
  const client = new OAuth2Client(clientId);
  const load = loadCertificates ?? (async () => (await client.getFederatedSignonCertsAsync()).certs);
  return async (credential) => {
    let certificates: Certificates;
    try {
      certificates = await load();
    } catch {
      throw new GoogleUnreachableError('Google’s certificates could not be loaded.');
    }
    try {
      // Checks the signature, who the token is for, who made it, and its times.
      const ticket = await client.verifySignedJwtWithCertsAsync(credential, certificates, clientId, issuers);
      return ticket.getPayload()?.sub || null;
    } catch {
      return null;
    }
  };
}

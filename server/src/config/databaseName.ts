// The database's name, as MONGODB_URI has it. Everything else in that address is a secret, so
// nothing here may put another part of it in a message.

import { SetupError } from './env.ts';

/** The site's own database, in the same cluster as the one on this computer. */
export const liveDatabase = 'anime-draft-live';

const unclear = 'MONGODB_URI has no clear database name. It must be the part between the last / and the question mark.';

function split(uri: string) {
  const [, start = '', name = '', options = ''] = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/([^?]*))?(\?.*)?$/.exec(uri) ?? [];
  // A password with a / in it would end up here, so only a plain name is ever passed on.
  if (start === '' || !/^[\w-]{0,63}$/.test(name)) throw new SetupError(unclear);
  return { start, name: name || 'test', options }; // MongoDB's own default is "test"
}

export const readDatabaseName = (uri: string): string => split(uri).name;

/** The same cluster and the same user, with another database. */
export function withDatabase(uri: string, name: string): string {
  const { start, options } = split(uri);
  return `${start}/${name}${options}`;
}

// npm run accounts:recovery -- NAME
// npm run accounts:recovery -- NAME --live   on the site, instead of this computer's own database
//
// For a friend who lost both the password and the recovery code. Makes a new code and
// prints it once: only its hash is saved. Give it only to the person whose account it is,
// because whoever has it can take the account over.

import { formatRecoveryCode } from '@anime-draft/shared';
import { parseArgs } from 'node:util';
import { replaceRecoveryCode } from '../src/accounts/recoveryCode.ts';
import { SetupError } from '../src/config/env.ts';
import { errorText } from '../src/errorText.ts';
import { createMongoAccountStore } from '../src/persistence/accountStore.ts';
import { disconnectDatabase } from '../src/persistence/database.ts';
import { connectTo } from './chooseDatabase.ts';

try {
  const { values, positionals } = parseArgs({ options: { live: { type: 'boolean', default: false } }, allowPositionals: true });
  const name = positionals.join(' ').trim();
  if (!name) throw new SetupError('Say whose code it is: npm run accounts:recovery -- NAME');
  await connectTo(values.live);
  const result = await replaceRecoveryCode(createMongoAccountStore(), name);
  if (!result) throw new SetupError(`No account has the name ${name}.`);
  console.log(`\nNew recovery code for ${result.username}: ${formatRecoveryCode(result.code)}`);
  console.log('It works once, on "Forgot your password?". The code from before stops working.\n');
} catch (error) {
  console.error(error instanceof SetupError ? `\n${error.message}\n` : errorText(error));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

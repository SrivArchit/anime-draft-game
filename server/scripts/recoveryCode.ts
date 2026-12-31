// npm run accounts:recovery -- NAME
//
// For a friend who lost both the password and the recovery code. Makes a new code and
// prints it once: only its hash is saved. Give it only to the person whose account it is,
// because whoever has it can take the account over.

import { formatRecoveryCode } from '@anime-draft/shared';
import { replaceRecoveryCode } from '../src/accounts/recoveryCode.ts';
import { readMongoUri, SetupError } from '../src/config/env.ts';
import { errorText } from '../src/errorText.ts';
import { createMongoAccountStore } from '../src/persistence/accountStore.ts';
import { connectDatabase, disconnectDatabase } from '../src/persistence/database.ts';

const name = process.argv.slice(2).join(' ').trim();

try {
  if (!name) throw new SetupError('Say whose code it is: npm run accounts:recovery -- NAME');
  await connectDatabase(readMongoUri());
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

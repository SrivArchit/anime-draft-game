import mongoose from 'mongoose';
import { SetupError } from '../config/env.ts';
import { nameAndCode } from '../errorText.ts';

export async function connectDatabase(uri: string): Promise<void> {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  } catch (error) {
    throw new SetupError(
      [
        `Could not connect to MongoDB: ${error instanceof Error ? nameAndCode(error) : 'unknown error'}`,
        'The usual causes are:',
        '  - Atlas is blocking your network. Add your current IP address under Network Access.',
        '  - The username or password in MONGODB_URI is wrong.',
        '  - The password has characters such as @ or / that must be URL-encoded (@ becomes %40).',
      ].join('\n'),
    );
  }
}

export const isDatabaseConnected = () => mongoose.connection.readyState === mongoose.ConnectionStates.connected;

export const disconnectDatabase = () => mongoose.disconnect();

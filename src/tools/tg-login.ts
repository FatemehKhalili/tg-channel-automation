// One-time login of the Telegram user account for the user reader. Run it in a terminal yourself:
//   npm run tg:login
// It asks for the phone number, the login code Telegram sends, and the two-step password if the account
// has one. The password is not shown while typing. Only the session is saved, in secrets/tg-user.session
// (mode 600); nothing is printed or logged.
import 'dotenv/config';
import { mkdirSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { makeClient, sessionPath } from '../lib/telegram-user.js';

function ask(q: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
      out._writeToOutput = (s: string) => { if (s.startsWith(q)) out.output.write(q); };
    }
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

if (!process.env.TG_API_ID || !process.env.TG_API_HASH) {
  console.error('Put TG_API_ID and TG_API_HASH in .env first (from my.telegram.org, API development tools).');
  process.exit(1);
}
const path = sessionPath();
if (existsSync(path)) {
  console.error(`A session already exists at ${path}. Delete it first if you want to log in again.`);
  process.exit(1);
}
const client = makeClient('');
await client.start({
  phoneNumber: () => ask('Phone number (with country code, e.g. +98...): '),
  phoneCode: () => ask('Login code from Telegram: '),
  password: () => ask('Two-step password (hidden; Enter if none): ', true),
  onError: async (err) => { console.error(`Login failed: ${err.message}`); return true; },
});
const saved = client.session.save() as unknown as string;
mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
writeFileSync(path, saved, { mode: 0o600 });
chmodSync(path, 0o600);
await client.disconnect();
console.log(`Logged in. Session saved to ${path} (only you can read it). Do not share or commit this file.`);
process.exit(0);

// Creates a staff account, or updates an existing one's role and password.
// This is how the first manager gets in when sign-up is off (the production default).
//
//   npm run user:create -- --email boss@company.com --name "Pat Boss" --role manager
//   (production build: node dist/scripts/create-user.js --email ... )
//
// The password is asked for twice and not shown. For scripts, set USER_PASSWORD instead.
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { closePool, pool } from '../db/pool.js';

const roles = ['manager', 'associate', 'technician'] as const;

const argsSchema = z.object({
  email: z.string().trim().toLowerCase().email('--email must be an email address'),
  name: z.string().trim().min(1, '--name is required').max(100),
  role: z.enum(roles, { message: `--role must be one of ${roles.join(', ')}` }),
});

/** Reads a line without echoing it, for passwords. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const output = rl as unknown as { _writeToOutput: (s: string) => void };
    let asked = false;
    output._writeToOutput = (s) => {
      if (!asked) {
        process.stdout.write(s);
        asked = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function readPassword(): Promise<string> {
  if (process.env.USER_PASSWORD) return process.env.USER_PASSWORD;
  if (!process.stdin.isTTY) throw new Error('Set USER_PASSWORD when not running in a terminal');
  const first = await askHidden('Password (min 12 characters): ');
  const second = await askHidden('Repeat password: ');
  if (first !== second) throw new Error('Passwords did not match');
  return first;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string' } },
  });
  const args = argsSchema.safeParse(values);
  if (!args.success) {
    throw new Error(Object.values(args.error.flatten().fieldErrors).flat().join('\n'));
  }
  const password = await readPassword();
  if (password.length < 12) throw new Error('Use a password of at least 12 characters');

  const hash = await bcrypt.hash(password, 10);
  const { rows } = await pool.query<{ inserted: boolean }>(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4::user_role)
     ON CONFLICT ((lower(email))) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, role = EXCLUDED.role,
           updated_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [args.data.email, hash, args.data.name, args.data.role],
  );
  const verb = rows[0]?.inserted ? 'Created' : 'Updated';
  console.log(`${verb} ${args.data.role} ${args.data.email}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closePool());

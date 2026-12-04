#!/usr/bin/env node
/**
 * Dev-only password reset for the local JobPilot database.
 *
 * Prompts for the account email and a new password, then updates the stored
 * bcrypt hash with the same cost factor the backend uses (PASSWORD_COST = 11).
 * Run it from backend/ so @prisma/client and bcrypt resolve:
 *
 *   node scripts/dev-reset-password.cjs
 *
 * Local development only — production resets go through the admin endpoint.
 */

const { createInterface } = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

const PASSWORD_COST = 11;

async function main() {
  const rl = createInterface({ input: stdin, output: stdout });
  const email = (await rl.question('Account email: ')).trim().toLowerCase();
  const password = await rl.question('New password (min 8 chars, visible while typing): ');

  if (password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exitCode = 1;
    rl.close();
    return;
  }

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      console.error(`No account found for ${email}.`);
      process.exitCode = 1;
      return;
    }
    const passwordHash = await bcrypt.hash(password, PASSWORD_COST);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    console.log('Password updated. Run `node dist/cli.js login` from mcp/ again.');
  } finally {
    await prisma.$disconnect();
    rl.close();
  }
}

main().catch((error) => {
  console.error('Reset failed:', error.message);
  process.exitCode = 1;
});

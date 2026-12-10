#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';

const PROJECT_ID = 'lungna-smart-farm-2026-auth';
const DATABASE_URL = 'https://lungna-smart-farm-2026-auth-default-rtdb.asia-southeast1.firebasedatabase.app';
const ALLOWED_ROLES = new Set(['operator', 'viewer']);

function usage() {
  console.log(`Provision membership for an existing Firebase Authentication UID.

Usage:
  node provision-member.mjs --uid <existing-auth-uid> --role <operator|viewer>

This script never creates Auth users, changes passwords, or provisions admin/owner roles.
Project: ${PROJECT_ID}
Database: ${DATABASE_URL}
`);
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--help' || flag === '-h') return { help: true };
    if (!['--uid', '--role'].includes(flag)) throw new Error(`Unknown option: ${flag}`);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    const key = flag.slice(2);
    if (Object.hasOwn(options, key)) throw new Error(`Option supplied more than once: ${flag}`);
    options[key] = value;
    i += 1;
  }
  return options;
}

function assertInput(options) {
  if (!options.uid) throw new Error('Required: --uid <existing-auth-uid>');
  options.uid = options.uid.trim();
  if (!options.uid || options.uid.length > 128 || /[.#$\[\]/]/.test(options.uid)) {
    throw new Error('--uid must be a valid Firebase Auth UID usable as one Realtime Database key.');
  }
  if (!ALLOWED_ROLES.has(options.role)) {
    throw new Error('Required: --role must be operator or viewer.');
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }
  assertInput(options);
  if (!stdin.isTTY) throw new Error('Run this script in an interactive terminal to confirm the membership change.');

  const readline = createInterface({ input: stdin, output: stdout });
  let app;
  try {
    console.log(`\nTarget Firebase project: ${PROJECT_ID}`);
    console.log(`Realtime Database: ${DATABASE_URL}`);
    console.log(`Existing Auth UID: ${options.uid}`);
    console.log(`Membership to add: /members/${options.uid} (active=true, role=${options.role})`);
    const requiredConfirmation = `PROVISION ${options.role.toUpperCase()}`;
    const answer = await readline.question(`\nType "${requiredConfirmation}" to continue: `);
    if (answer !== requiredConfirmation) {
      console.log('Cancelled. No membership was changed.');
      return;
    }

    app = initializeApp({
      credential: applicationDefault(),
      projectId: PROJECT_ID,
      databaseURL: DATABASE_URL
    }, `member-provision-${Date.now()}`);

    const auth = getAuth(app);
    const database = getDatabase(app);
    await auth.getUser(options.uid);

    const memberRef = database.ref(`members/${options.uid}`);
    const result = await memberRef.transaction(current => (
      current === null ? { active: true, role: options.role } : undefined
    ), undefined, false);

    if (!result.committed) {
      throw new Error('A membership record already exists for this UID; refusing to overwrite it.');
    }

    console.log('\nMembership provisioning complete.');
    console.log(`UID: ${options.uid}`);
    console.log(`Membership path: /members/${options.uid}`);
    console.log(`Role: ${options.role}; active: true`);
  } finally {
    readline.close();
    if (app) await app.delete().catch(() => {});
  }
}

main().catch(error => {
  console.error(`Provisioning failed: ${error.message}`);
  process.exitCode = 1;
});

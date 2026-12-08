#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';

const PROJECT_ID = 'lungna-smart-farm';
const DATABASE_URL = 'https://lungna-smart-farm-default-rtdb.asia-southeast1.firebasedatabase.app';
const ALLOWED_ROLES = new Set(['owner', 'operator', 'viewer']);
const PASSWORD_ENV = 'FIREBASE_NEW_USER_PASSWORD';

function usage() {
  console.log(`Provision an Email/Password account and its RTDB membership.

Usage:
  FIREBASE_NEW_USER_PASSWORD=<securely-provided> node provision-member.mjs --email <email> --role <owner|operator|viewer> [--display-name <name>]

Password must be supplied through ${PASSWORD_ENV}; never pass it as a command-line argument.
Project: ${PROJECT_ID}
Database: ${DATABASE_URL}
`);
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--help' || flag === '-h') return { help: true };
    if (!['--email', '--role', '--display-name'].includes(flag)) {
      throw new Error(`Unknown option: ${flag}`);
    }
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    const key = flag.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (Object.hasOwn(options, key)) throw new Error(`Option supplied more than once: ${flag}`);
    options[key] = value;
    i += 1;
  }
  return options;
}

function assertInput(options, password) {
  if (!options.email) throw new Error('Required: --email <email>');
  options.email = options.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(options.email)) {
    throw new Error('Email does not look valid.');
  }
  if (!ALLOWED_ROLES.has(options.role)) {
    throw new Error('Required: --role must be owner, operator, or viewer.');
  }
  if (options.displayName !== undefined) {
    options.displayName = options.displayName.trim();
    if (!options.displayName) delete options.displayName;
    if (options.displayName?.length > 128) throw new Error('--display-name must be 128 characters or fewer.');
  }
  if (!password) throw new Error(`Set ${PASSWORD_ENV} in the current shell before running this script.`);
  if (password.length < 12) throw new Error(`${PASSWORD_ENV} must be at least 12 characters.`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    return;
  }

  const password = process.env[PASSWORD_ENV];
  delete process.env[PASSWORD_ENV];
  assertInput(options, password);
  if (!stdin.isTTY) throw new Error('Run this script in an interactive terminal so the creation confirmation can be entered.');

  const readline = createInterface({ input: stdin, output: stdout });
  let app;
  let userRecord;
  try {
    console.log(`\nTarget Firebase project: ${PROJECT_ID}`);
    console.log(`Realtime Database: ${DATABASE_URL}`);
    console.log(`New account: ${options.email}`);
    console.log(`Membership: /members/{uid} (active=true, role=${options.role})`);
    const requiredConfirmation = options.role === 'owner' ? 'CREATE OWNER' : 'CREATE';
    const answer = await readline.question(`\nType "${requiredConfirmation}" to continue: `);
    if (answer !== requiredConfirmation) {
      console.log('Cancelled. No account or membership was created.');
      return;
    }

    app = initializeApp({
      credential: applicationDefault(),
      projectId: PROJECT_ID,
      databaseURL: DATABASE_URL
    }, `member-provision-${Date.now()}`);

    const auth = getAuth(app);
    const database = getDatabase(app);
    const userProperties = {
      email: options.email,
      password,
      emailVerified: false,
      disabled: false
    };
    if (options.displayName) userProperties.displayName = options.displayName;

    userRecord = await auth.createUser(userProperties);
    const memberRef = database.ref(`members/${userRecord.uid}`);

    try {
      const existingMembership = await memberRef.get();
      if (existingMembership.exists()) {
        throw new Error('A membership record already exists for the new UID; refusing to overwrite it.');
      }
      await memberRef.set({ active: true, role: options.role });
    } catch (membershipError) {
      let rollbackError;
      try {
        await auth.deleteUser(userRecord.uid);
      } catch (error) {
        rollbackError = error;
      }
      if (rollbackError) {
        throw new Error(`Membership write failed and rollback of the new Auth account also failed. UID=${userRecord.uid}. Remove or repair this account manually in Firebase Console. Rollback error: ${rollbackError.message}. Membership error: ${membershipError.message}`);
      }
      throw new Error(`Membership write failed; the new Auth account was rolled back. ${membershipError.message}`);
    }

    console.log('\nProvisioning complete.');
    console.log(`UID: ${userRecord.uid}`);
    console.log(`Membership path: /members/${userRecord.uid}`);
    console.log(`Role: ${options.role}; active: true`);
    console.log('The account email is not verified. Use Firebase Console or an approved email-verification flow if verification is required.');
  } finally {
    delete process.env[PASSWORD_ENV];
    readline.close();
    if (app) await app.delete().catch(() => {});
  }
}

main().catch(error => {
  console.error(`Provisioning failed: ${error.message}`);
  process.exitCode = 1;
});

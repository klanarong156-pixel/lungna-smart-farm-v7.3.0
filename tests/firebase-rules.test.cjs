const assert = require('node:assert/strict');
const fs = require('node:fs');

const rules = JSON.parse(fs.readFileSync('database.rules.json', 'utf8')).rules;
const firebase = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));

assert.equal(rules['.read'], false, 'Realtime Database root reads must remain denied');
assert.equal(rules['.write'], false, 'Realtime Database root writes must remain denied');
assert.deepEqual(Object.keys(rules.members), ['$uid'], 'only per-user membership records are exposed');
assert.equal(rules.members.$uid['.read'], 'auth != null && auth.uid === $uid', 'member reads require the matching authenticated UID');
assert.equal(rules.members.$uid['.write'], false, 'clients cannot modify membership or role records');
assert.equal(firebase.database.rules, 'database.rules.json', 'Firebase deploy config must publish the tested rules file');
console.log('PASS Firebase rules contract: deny-by-default, self-only membership reads, client writes denied');

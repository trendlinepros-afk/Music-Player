'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { seedLookup, categoryFromTags, cleanArtistName } = require('../lib/categorizer');

test('cleans YouTube channel names', () => {
  assert.strictEqual(cleanArtistName('ACE BOOGIE - Topic'), 'ACE BOOGIE');
  assert.strictEqual(cleanArtistName('42 dugg Music'), '42 dugg');
  assert.strictEqual(cleanArtistName('4 Shooters Only™'), '4 Shooters Only');
  assert.strictEqual(cleanArtistName('Alabama Band'), 'Alabama');
});

test('built-in artists', () => {
  assert.strictEqual(seedLookup('21 Savage'), 'Rap');
  assert.strictEqual(seedLookup('Ari Lennox'), 'R&B');
  assert.strictEqual(seedLookup('Alabama Band'), 'Country');
  assert.strictEqual(seedLookup('Alan Walker'), 'Electronic');
  assert.strictEqual(seedLookup('Ariana Grande'), 'Pop');
  assert.strictEqual(seedLookup('ASAPROCKYUPTOWN'), 'Hip-Hop');
  assert.strictEqual(seedLookup('42 dugg Music'), 'Rap');
  assert.strictEqual(seedLookup('Some Unknown Person'), null);
});

test('tag mapping', () => {
  assert.strictEqual(categoryFromTags([{ name: 'hip hop', count: 3 }, { name: 'trap', count: 4 }]), 'Rap');
  assert.strictEqual(categoryFromTags([{ name: 'contemporary r&b', count: 5 }, { name: 'soul', count: 2 }]), 'R&B');
  assert.strictEqual(categoryFromTags([{ name: 'country', count: 2 }]), 'Country');
  assert.strictEqual(categoryFromTags([{ name: 'progressive house', count: 2 }]), 'Electronic');
  assert.strictEqual(categoryFromTags([]), null);
});

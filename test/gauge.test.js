const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { elapsedFraction, barIcons, formatNow, formatReset, tooltipSvg } = require('../gauge');
const manifest = require('../package.json');

const HOUR = 3600 * 1000;
const FIVE_HOURS = 5 * HOUR;
const WEEK = 7 * 24 * HOUR;
const NOW = new Date(2026, 11, 29, 11, 19).getTime();

const cells = (bar) => [...bar.matchAll(/\$\(claudebar-(\d)([nlr])\)/g)].map(([, fill, side]) => ({ fill: +fill, side }));
const totalFill = (bar) => cells(bar).reduce((sum, c) => sum + c.fill, 0);
const markers = (bar) => cells(bar).flatMap((c, i) => (c.side === 'n' ? [] : [`${i}${c.side}`]));

test('elapsedFraction : début, milieu, dépassé', () => {
  assert.equal(elapsedFraction(new Date(NOW + FIVE_HOURS), FIVE_HOURS, NOW), 0);
  assert.equal(elapsedFraction(new Date(NOW + FIVE_HOURS / 2).toISOString(), FIVE_HOURS, NOW), 0.5);
  assert.equal(elapsedFraction(new Date(NOW - HOUR), FIVE_HOURS, NOW), 1);
  assert.equal(elapsedFraction(new Date(NOW + 6 * HOUR), FIVE_HOURS, NOW), 0);
});

test('elapsedFraction : null si la date manque ou est invalide', () => {
  for (const value of [null, undefined, 'abc']) assert.equal(elapsedFraction(value, FIVE_HOURS, NOW), null);
});

test('barIcons : le remplissage suit le pourcentage, par pas de 2,5 %', () => {
  assert.equal(totalFill(barIcons(0, null, 10)), 0);
  assert.equal(totalFill(barIcons(53, null, 10)), 21);
  assert.equal(totalFill(barIcons(100, null, 10)), 40);
  assert.deepEqual(cells(barIcons(53, null, 10)).map((c) => c.fill), [4, 4, 4, 4, 4, 1, 0, 0, 0, 0]);
});

test('barIcons : un seul trait, bien placé, y compris aux extrémités', () => {
  assert.deepEqual(markers(barIcons(53, 0, 10)), ['0l']);
  assert.deepEqual(markers(barIcons(53, 79 / 300, 10)), ['2r']);
  assert.deepEqual(markers(barIcons(53, 0.5, 10)), ['5l']);
  assert.deepEqual(markers(barIcons(53, 1, 10)), ['9r']);
  assert.deepEqual(markers(barIcons(53, null, 10)), []);
});

test('formatNow : heures pour la session, jours pour la semaine', () => {
  assert.equal(formatNow(79 / 300, FIVE_HOURS), 'Maintenant : 1 h 19 min sur 5 h');
  assert.equal(formatNow(0.1, FIVE_HOURS), 'Maintenant : 30 min sur 5 h');
  assert.equal(formatNow(0, WEEK), 'Maintenant : jour 1 sur 7');
  assert.equal(formatNow(0.93, WEEK), 'Maintenant : jour 7 sur 7');
  assert.equal(formatNow(1, WEEK), 'Maintenant : jour 7 sur 7');
});

test('formatReset : heure seule le jour même, arrondie à la minute, sinon avec le jour', () => {
  assert.equal(formatReset(new Date(2026, 11, 29, 14, 59, 59, 900), NOW), 'Réinitialisation à 15:00');
  assert.equal(formatReset(new Date(2026, 11, 31, 23, 0), NOW), 'Réinitialisation jeu. à 23:00');
  assert.equal(formatReset(null, NOW), 'Réinitialisation inconnue');
});

test('tooltipSvg : une jauge sans donnée affiche -- et aucun trait', () => {
  const svg = tooltipSvg([{ title: 'Session', pct: null, fraction: null, reset: 'x', now: '' }], true);
  assert.match(svg, />--</);
  assert.doesNotMatch(svg, /Maintenant|NaN|undefined/);
});

test('package.json déclare chaque icône utilisable, et la police existe', () => {
  const used = new Set();
  for (let pct = 0; pct <= 100; pct++) {
    for (let t = 0; t <= 20; t++) {
      for (const [, id] of barIcons(pct, t === 20 ? null : t / 20, 10).matchAll(/\$\(([^)]+)\)/g)) used.add(id);
    }
  }
  assert.deepEqual([...used].sort(), Object.keys(manifest.contributes.icons).sort());
  for (const icon of Object.values(manifest.contributes.icons)) {
    assert.ok(fs.existsSync(path.join(__dirname, '..', icon.default.fontPath)));
  }
});

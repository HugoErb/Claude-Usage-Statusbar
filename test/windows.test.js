// Plusieurs fenêtres VS Code ouvertes en même temps, avec l'API de VS Code et le réseau simulés.
const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const MINUTE = 60 * 1000;
const realLoad = Module._load;
const realGet = https.get;
const realHomedir = os.homedir;
let home, windows, calls, respond;

function openWindow() {
  const items = [];
  const commands = {};
  const vscode = {
    ColorThemeKind: { Light: 1, Dark: 2, HighContrast: 3 },
    StatusBarAlignment: { Right: 2 },
    MarkdownString: class {
      constructor(value) {
        this.value = value;
      }
    },
    window: {
      activeColorTheme: { kind: 2 },
      onDidChangeActiveColorTheme: () => ({ dispose() {} }),
      createStatusBarItem() {
        const item = { show: () => (item.visible = true), hide: () => (item.visible = false), dispose() {} };
        items.push(item);
        return item;
      },
    },
    commands: { registerCommand: (name, fn) => ((commands[name] = fn), { dispose() {} }) },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
      onDidChangeConfiguration: () => ({ dispose() {} }),
    },
  };
  Module._load = (request, ...rest) => (request === 'vscode' ? vscode : realLoad(request, ...rest));
  const file = require.resolve('../extension');
  delete require.cache[file];
  const extension = require(file);
  Module._load = realLoad;

  const context = { subscriptions: [], globalStorageUri: { fsPath: path.join(home, 'storage') } };
  extension.activate(context);
  const win = { items, click: () => commands['claudeUsage.refresh'](), context };
  windows.push(win);
  return win;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const tooltip = (item) => item.tooltip.value ?? item.tooltip;

function usage(pct) {
  return {
    five_hour: { utilization: pct, resets_at: new Date(Date.now() + 3 * 60 * MINUTE).toISOString() },
    seven_day: { utilization: 63, resets_at: new Date(Date.now() + 48 * 60 * MINUTE).toISOString() },
  };
}

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-usage-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude', '.credentials.json'), '{"claudeAiOauth":{"accessToken":"faux"}}');
  os.homedir = () => home;
  windows = [];
  calls = 0;
  respond = () => ({ status: 200, body: usage(53) });
  https.get = (_url, _options, onResponse) => {
    calls++;
    const { status, body = {}, headers = {} } = respond();
    const res = Object.assign(new EventEmitter(), { statusCode: status, headers });
    setImmediate(() => {
      onResponse(res);
      res.emit('data', JSON.stringify(body));
      res.emit('end');
    });
    return new EventEmitter();
  };
});

afterEach(() => {
  for (const { context } of windows) context.subscriptions.forEach((s) => s.dispose());
  https.get = realGet;
  os.homedir = realHomedir;
  mock.timers.reset();
  fs.rmSync(home, { recursive: true, force: true });
});

test('plusieurs fenêtres ouvertes ensemble ne font qu’un seul appel', async () => {
  openWindow();
  openWindow();
  openWindow();
  await settle();
  assert.equal(calls, 1);

  const late = openWindow();
  await settle();
  assert.equal(calls, 1);
  assert.match(late.items[0].text, /53%$/);
});

test('après un 429, aucune fenêtre ne rappelle avant la fin de l’attente, même au clic', async () => {
  respond = () => ({ status: 429 });
  const win = openWindow();
  await settle();
  mock.timers.tick(MINUTE);
  await win.click();
  openWindow();
  await settle();
  assert.equal(calls, 1);
  assert.match(tooltip(win.items[0]), /trop de requêtes.*nouvel essai à \d\d:\d\d/i);

  respond = () => ({ status: 200, body: usage(20) });
  mock.timers.tick(5 * MINUTE);
  await win.click();
  assert.equal(calls, 2);
  assert.match(win.items[0].text, /^5h .*20%$/);
});

test('l’attente s’allonge à chaque 429 et respecte Retry-After', async () => {
  respond = () => ({ status: 429 });
  const win = openWindow();
  await settle();
  mock.timers.tick(5.1 * MINUTE);
  await win.click();
  assert.equal(calls, 2);
  mock.timers.tick(5.1 * MINUTE);
  await win.click();
  assert.equal(calls, 2, 'le deuxième refus impose 10 minutes');

  respond = () => ({ status: 429, headers: { 'retry-after': '7200' } });
  mock.timers.tick(5 * MINUTE);
  await win.click();
  assert.equal(calls, 3);
  mock.timers.tick(119 * MINUTE);
  await win.click();
  assert.equal(calls, 3);
});

test('une erreur garde les dernières jauges connues, en le signalant', async () => {
  const win = openWindow();
  await settle();
  respond = () => ({ status: 429 });
  mock.timers.tick(6 * MINUTE);
  await win.click();
  assert.equal(calls, 2);
  assert.match(win.items[0].text, /^\$\(warning\) 5h .*53%$/);
  assert.equal(win.items[1].visible, true);
  assert.match(tooltip(win.items[0]), /Données de \d\d:\d\d/);
});

test('une période terminée n’affiche plus son ancien pourcentage', async () => {
  const win = openWindow();
  await settle();
  respond = () => ({ status: 500 });
  mock.timers.tick(4 * 60 * MINUTE);
  await win.click();
  assert.match(win.items[0].text, /5h --$/);
  assert.match(win.items[1].text, /63%$/);
});

test('un token expiré est réessayé au clic', async () => {
  respond = () => ({ status: 401 });
  const win = openWindow();
  await settle();
  assert.match(tooltip(win.items[0]), /token expiré/);
  respond = () => ({ status: 200, body: usage(53) });
  mock.timers.tick(MINUTE);
  await win.click();
  assert.match(win.items[0].text, /^5h .*53%$/);
});

test('par défaut, un appel par minute pour toutes les fenêtres réunies', async () => {
  openWindow();
  await settle();
  mock.timers.tick(30 * 1000);
  openWindow();
  await settle();
  assert.equal(calls, 1);
  mock.timers.tick(30 * 1000);
  openWindow();
  await settle();
  assert.equal(calls, 2);
});

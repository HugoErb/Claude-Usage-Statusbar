// Affiche les limites Claude 5h et hebdo dans la barre d'état de VS Code.
// Les données viennent de l'endpoint OAuth d'usage d'Anthropic (non documenté),
// avec le token que Claude Code stocke dans ~/.claude/.credentials.json.
// Les pourcentages sont écrits dans ~/.claude/usage.json : les autres fenêtres et Claude Code les y lisent.
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { elapsedFraction, barIcons, formatNow, formatReset, tooltipSvg } = require('./gauge');
const { createSync } = require('./sync');

const CREDENTIALS_PATH = path.join(os.homedir(), '.claude', '.credentials.json');
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const USAGE_PATH = path.join(os.homedir(), '.claude', 'usage.json');

// Teintes claires : lisibles sur le fond bleu de la barre d'état.
const GREEN = '#B9F6CA';
const YELLOW = '#FFE57F';
const RED = '#FF9E9E';

// Un seul élément par jauge : VS Code impose un espace fixe entre deux éléments.
const gauges = [
  { key: 'five_hour', label: '5h', title: 'Session actuelle', durationMs: 5 * 60 * 60 * 1000 },
  { key: 'seven_day', label: 'Hebdo', title: 'Cette semaine', durationMs: 7 * 24 * 60 * 60 * 1000 },
];
// Relecture des données partagées et avancée du trait. N'appelle l'API que si c'est le moment.
const TICK_MS = 15 * 1000;
let timer;
let sync;
// Dernier résultat affiché, pour redessiner au changement de thème.
let last = null;

function activate(context) {
  sync = createSync({
    usagePath: USAGE_PATH,
    dir: context.globalStorageUri.fsPath,
    keys: gauges.map(({ key }) => key),
    fetchUsage: () => fetchUsage(readToken()), // relu à chaque fois : Claude Code renouvelle le token
  });

  // Priorité haute = plus à gauche dans le groupe de droite.
  let priority = 1000;
  for (const gauge of gauges) {
    const item = vscode.window.createStatusBarItem(
      `claudeUsage.${gauge.key}`,
      vscode.StatusBarAlignment.Right,
      priority--
    );
    item.name = `Claude Usage ${gauge.label}`;
    item.command = 'claudeUsage.refresh';
    item.text = `$(sync~spin) ${gauge.label}`;
    item.show();
    context.subscriptions.push(item);
    gauge.item = item;
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('claudeUsage.refresh', () => refresh({ manual: true })),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeUsage')) void refresh();
    }),
    // L'infobulle est une image : ses couleurs ne suivent pas le thème toutes seules.
    vscode.window.onDidChangeActiveColorTheme(() => {
      if (last) show(last);
    }),
    { dispose: () => clearInterval(timer) }
  );

  timer = setInterval(refresh, TICK_MS);
  void refresh();
}

function readToken() {
  const raw = fs.readFileSync(CREDENTIALS_PATH, 'utf8');
  const token = JSON.parse(raw)?.claudeAiOauth?.accessToken;
  if (!token) throw new Error('Token OAuth introuvable dans ' + CREDENTIALS_PATH);
  return token;
}

function fetchUsage(token) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      USAGE_URL,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'anthropic-beta': 'oauth-2025-04-20',
          Accept: 'application/json',
        },
        timeout: 15000,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          if (res.statusCode !== 200) {
            const error = new Error(`HTTP ${res.statusCode}`);
            error.statusCode = res.statusCode;
            error.retryAfter = res.headers['retry-after'];
            reject(error);
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('Réponse JSON invalide'));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Délai dépassé')));
    req.on('error', reject);
  });
}

function colorFor(pct) {
  if (pct >= 80) return RED;
  if (pct >= 50) return YELLOW;
  return GREEN;
}

function formatTime(time) {
  return new Date(time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

function describeError({ error, blockedUntil }) {
  if (error === 'HTTP 401') return 'token expiré, ouvre Claude Code pour le renouveler, puis clique ici';
  if (error === 'HTTP 429') return `trop de requêtes (HTTP 429), nouvel essai à ${formatTime(blockedUntil)}`;
  return error;
}

function percentOf(windowData) {
  const pct = windowData?.utilization;
  return typeof pct === 'number' ? Math.max(0, Math.min(100, pct)) : null;
}

function renderAll(usage, problem) {
  const rows = gauges.map(({ key, title, durationMs }) => {
    // Une période terminée repart de zéro : son ancien pourcentage ne vaut plus rien.
    const isOver = usage[key]?.resets_at && new Date(usage[key].resets_at) <= Date.now();
    const windowData = isOver ? null : usage[key];
    const pct = percentOf(windowData);
    const resetsAt = windowData?.resets_at;
    const fraction = elapsedFraction(resetsAt, durationMs);
    return {
      title,
      pct,
      fraction,
      reset: formatReset(resetsAt),
      now: fraction === null ? '' : formatNow(fraction, durationMs),
    };
  });
  const note = problem ? `Données de ${formatTime(usage.updated_at)} : ${problem}` : 'Cliquer pour rafraîchir';
  const tooltip = buildTooltip(rows, note);
  gauges.forEach((gauge, i) => render(gauge, rows[i], tooltip, problem && i === 0 ? '$(warning) ' : ''));
}

function buildTooltip(rows, note) {
  const { kind } = vscode.window.activeColorTheme;
  const isDark = kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast;
  const image = Buffer.from(tooltipSvg(rows, isDark)).toString('base64');
  const alt = rows
    .map(({ title, pct, reset, now }) => [`${title} : ${pct === null ? '--' : `${Math.round(pct)} %`}`, reset, now].filter(Boolean).join(', '))
    .join(' ; ');
  return new vscode.MarkdownString(`![${alt}](data:image/svg+xml;base64,${image})\n\n_${note}_`);
}

function render({ item, label }, { pct, fraction }, tooltip, prefix) {
  const width = vscode.workspace.getConfiguration('claudeUsage').get('barWidth', 10);
  const text = pct === null ? '--' : `${barIcons(pct, fraction, width)} ${Math.round(pct)}%`;
  // Rien à renvoyer à VS Code si rien n'a bougé : l'infobulle ouverte ne clignote pas.
  if (item.text !== `${prefix}${label} ${text}`) item.text = `${prefix}${label} ${text}`;
  item.color = pct === null ? undefined : colorFor(pct);
  if (item.tooltip?.value !== tooltip.value) item.tooltip = tooltip;
  item.show();
}

function renderError(message) {
  gauges[1].item.hide();
  const { item } = gauges[0];
  item.text = '$(warning) Claude';
  item.color = undefined;
  item.tooltip = `Claude Usage : ${message}`;
  item.show();
}

function show(result) {
  last = result;
  const problem = result.error && describeError(result);
  if (result.usage) renderAll(result.usage, problem);
  else if (problem) renderError(problem);
  // Sinon, une autre fenêtre fait le premier appel : l'icône de chargement reste affichée.
}

async function refresh({ manual = false } = {}) {
  const minutes = vscode.workspace.getConfiguration('claudeUsage').get('refreshMinutes', 1);
  try {
    // Marge d'un demi-tick : sans elle, l'appel attendrait souvent le tick suivant.
    const intervalMs = Math.max(1, minutes) * 60 * 1000 - TICK_MS / 2;
    show(await sync({ intervalMs, manual }));
  } catch (err) {
    renderError(err.message);
  }
}

function deactivate() {
  clearInterval(timer);
}

module.exports = { activate, deactivate };

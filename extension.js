// Affiche les limites Claude 5h et hebdo dans la barre d'état de VS Code.
// Les données viennent de l'endpoint OAuth d'usage d'Anthropic (non documenté),
// avec le token que Claude Code stocke dans ~/.claude/.credentials.json.
// Les pourcentages sont aussi écrits dans ~/.claude/usage.json, pour que Claude Code puisse les lire.
const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { elapsedFraction, barIcons, formatNow, formatReset, tooltipSvg } = require('./gauge');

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
let timer;
// Dernière réponse reçue, pour redessiner sans rappeler l'API. null après une erreur.
let lastUsage = null;

function activate(context) {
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
    vscode.commands.registerCommand('claudeUsage.refresh', refresh),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeUsage')) schedule();
    }),
    // L'infobulle est une image : ses couleurs ne suivent pas le thème toutes seules.
    vscode.window.onDidChangeActiveColorTheme(() => {
      if (lastUsage) renderAll(lastUsage);
    }),
    { dispose: () => clearInterval(timer) }
  );

  schedule();
}

function schedule() {
  clearInterval(timer);
  const minutes = vscode.workspace.getConfiguration('claudeUsage').get('refreshMinutes', 2);
  timer = setInterval(refresh, Math.max(1, minutes) * 60 * 1000);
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
            reject(new Error(`HTTP ${res.statusCode}`));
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

function percentOf(windowData) {
  const pct = windowData?.utilization;
  return typeof pct === 'number' ? Math.max(0, Math.min(100, pct)) : null;
}

function renderAll(usage) {
  const rows = gauges.map(({ key, title, durationMs }) => {
    const pct = percentOf(usage[key]);
    const resetsAt = usage[key]?.resets_at;
    const fraction = elapsedFraction(resetsAt, durationMs);
    return {
      title,
      pct,
      fraction,
      reset: formatReset(resetsAt),
      now: fraction === null ? '' : formatNow(fraction, durationMs),
    };
  });
  const tooltip = buildTooltip(rows);
  gauges.forEach((gauge, i) => render(gauge, rows[i], tooltip));
}

function buildTooltip(rows) {
  const { kind } = vscode.window.activeColorTheme;
  const isDark = kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast;
  const image = Buffer.from(tooltipSvg(rows, isDark)).toString('base64');
  const alt = rows
    .map(({ title, pct, reset, now }) => [`${title} : ${pct === null ? '--' : `${Math.round(pct)} %`}`, reset, now].filter(Boolean).join(', '))
    .join(' ; ');
  return new vscode.MarkdownString(`![${alt}](data:image/svg+xml;base64,${image})\n\n_Cliquer pour rafraîchir_`);
}

function render({ item, label }, { pct, fraction }, tooltip) {
  const width = vscode.workspace.getConfiguration('claudeUsage').get('barWidth', 10);
  item.text = pct === null ? `${label} --` : `${label} ${barIcons(pct, fraction, width)} ${Math.round(pct)}%`;
  item.color = pct === null ? undefined : colorFor(pct);
  item.tooltip = tooltip;
  item.show();
}

// Pourcentages et heures de reset seulement : jamais le token ni le reste de la réponse.
function saveUsage(usage) {
  const saved = { updated_at: new Date().toISOString() };
  for (const { key } of gauges) {
    const { utilization = null, resets_at = null } = usage[key] ?? {};
    saved[key] = { utilization, resets_at };
  }
  try {
    fs.writeFileSync(USAGE_PATH, JSON.stringify(saved, null, 2) + '\n');
  } catch (err) {
    // La barre d'état ne dépend pas de ce fichier : elle doit rester affichée.
    console.error(`Claude Usage : écriture de ${USAGE_PATH} impossible (${err.message})`);
  }
}

function renderError(message) {
  lastUsage = null;
  gauges[1].item.hide();
  const { item } = gauges[0];
  item.text = '$(warning) Claude';
  item.color = undefined;
  item.tooltip = `Claude Usage : ${message}\n\nCliquer pour réessayer.`;
  item.show();
}

async function refresh() {
  try {
    // Relu à chaque fois : Claude Code renouvelle le token dans ce fichier.
    const usage = await fetchUsage(readToken());
    lastUsage = usage;
    renderAll(usage);
    saveUsage(usage);
  } catch (err) {
    const msg = err.message === 'HTTP 401' ? 'token expiré, ouvre Claude Code pour le renouveler' : err.message;
    renderError(msg);
  }
}

function deactivate() {
  clearInterval(timer);
}

module.exports = { activate, deactivate };

// Partage des données entre toutes les fenêtres VS Code : l'API limite fortement les appels,
// donc une seule fenêtre appelle à la fois et les autres relisent son résultat sur le disque.
const fs = require('fs');
const path = require('path');

const MINUTE = 60 * 1000;
const MANUAL_DELAY = 30 * 1000; // entre deux clics
const FIRST_BACKOFF = 5 * MINUTE; // après un 429, puis doublé à chaque nouveau refus
const MAX_BACKOFF = 30 * MINUTE;
const LOCK_TIMEOUT = MINUTE; // une fenêtre fermée en plein appel laisse son verrou

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

// usagePath : pourcentages, lisibles par d'autres outils. dir : dossier commun à toutes les fenêtres.
function createSync({ usagePath, dir, keys, fetchUsage }) {
  const statePath = path.join(dir, 'sync.json');
  const lockPath = path.join(dir, 'sync.lock');
  // Copies en mémoire, si les fichiers sont illisibles ou impossibles à écrire.
  let state = { attempted_at: 0, blocked_until: 0, failures: 0, error: null };
  let usage = null;

  function load() {
    const savedState = readJson(statePath);
    if (savedState?.attempted_at >= state.attempted_at) state = savedState;
    const savedUsage = readJson(usagePath);
    if (savedUsage?.updated_at && !(savedUsage.updated_at < usage?.updated_at)) usage = savedUsage;
  }

  function isDue(delay) {
    const now = Date.now();
    // Valeur absolue : si l'horloge a reculé, on n'attend pas de la rattraper.
    return now >= state.blocked_until && Math.abs(now - state.attempted_at) >= delay;
  }

  function lock() {
    fs.mkdirSync(dir, { recursive: true });
    try {
      if (Date.now() - fs.statSync(lockPath).mtimeMs > LOCK_TIMEOUT) fs.rmSync(lockPath, { force: true });
    } catch {
      // Pas de verrou en place.
    }
    try {
      fs.closeSync(fs.openSync(lockPath, 'wx'));
      return true;
    } catch (err) {
      if (err.code === 'EEXIST') return false;
      throw err;
    }
  }

  function save(file, data) {
    try {
      fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    } catch (err) {
      console.error(`Claude Usage : écriture de ${file} impossible (${err.message})`);
    }
  }

  async function attempt() {
    const next = { attempted_at: Date.now(), blocked_until: 0, failures: 0, error: null };
    try {
      const response = await fetchUsage();
      // Pourcentages et heures de reset seulement : jamais le token ni le reste de la réponse.
      usage = { updated_at: new Date().toISOString() };
      for (const key of keys) {
        const { utilization = null, resets_at = null } = response[key] ?? {};
        usage[key] = { utilization, resets_at };
      }
      save(usagePath, usage);
    } catch (err) {
      next.error = err.message;
      if (err.statusCode === 429) {
        next.failures = state.failures + 1;
        const backoff = Math.min(MAX_BACKOFF, FIRST_BACKOFF * 2 ** (next.failures - 1));
        next.blocked_until = Date.now() + Math.max(backoff, (Number(err.retryAfter) || 0) * 1000);
      }
    }
    state = next;
    save(statePath, state);
  }

  // Appelle l'API si c'est le moment, sinon rend ce qu'une autre fenêtre a déjà obtenu.
  return async function sync({ intervalMs, manual = false }) {
    const delay = manual ? MANUAL_DELAY : intervalMs;
    load();
    if (isDue(delay) && lock()) {
      try {
        load(); // une autre fenêtre a pu finir juste avant la pose du verrou
        if (isDue(delay)) await attempt();
      } finally {
        fs.rmSync(lockPath, { force: true });
      }
    }
    return { usage, error: state.error, blockedUntil: state.blocked_until };
  };
}

module.exports = { createSync };

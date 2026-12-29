// Calculs et textes des jauges. Aucune dépendance à VS Code, pour rester testable.

const DAY_MS = 24 * 60 * 60 * 1000;

// Une case se remplit par quarts et peut porter le trait « maintenant » à gauche ou à droite.
// Les glyphes correspondants sont générés par tools/build_font.py.
const FILL_STEPS = 4;
const MARKER_STEPS = 2;

// Part de la fenêtre de temps déjà écoulée, de 0 à 1. null si la date de reset manque.
function elapsedFraction(resetsAt, durationMs, now = Date.now()) {
  const reset = resetsAt ? new Date(resetsAt).getTime() : NaN;
  if (Number.isNaN(reset)) return null;
  return Math.max(0, Math.min(1, 1 - (reset - now) / durationMs));
}

function barIcons(pct, fraction, width) {
  const filled = Math.round((pct / 100) * width * FILL_STEPS);
  const marker =
    fraction === null ? -1 : Math.min(width * MARKER_STEPS - 1, Math.floor(fraction * width * MARKER_STEPS));
  let icons = '';
  for (let cell = 0; cell < width; cell++) {
    const fill = Math.max(0, Math.min(FILL_STEPS, filled - cell * FILL_STEPS));
    const hasMarker = Math.floor(marker / MARKER_STEPS) === cell;
    const side = hasMarker ? 'lr'[marker % MARKER_STEPS] : 'n';
    icons += `$(claudebar-${fill}${side})`;
  }
  return icons;
}

function formatNow(fraction, durationMs) {
  if (durationMs >= DAY_MS) {
    const days = Math.round(durationMs / DAY_MS);
    return `Maintenant : jour ${Math.min(days, Math.floor(fraction * days) + 1)} sur ${days}`;
  }
  const minutes = Math.round((fraction * durationMs) / 60000);
  const h = Math.floor(minutes / 60);
  const elapsed = h > 0 ? `${h} h ${minutes % 60} min` : `${minutes} min`;
  return `Maintenant : ${elapsed} sur ${durationMs / 3600000} h`;
}

function formatReset(resetsAt, now = Date.now()) {
  const time = resetsAt ? new Date(resetsAt).getTime() : NaN;
  if (Number.isNaN(time)) return 'Réinitialisation inconnue';
  // L'API renvoie parfois 14:59:59,9 pour 15:00.
  const date = new Date(Math.round(time / 60000) * 60000);
  const hour = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date(now).toDateString()) return `Réinitialisation à ${hour}`;
  return `Réinitialisation ${date.toLocaleDateString('fr-FR', { weekday: 'short' })} à ${hour}`;
}

// L'infobulle de VS Code est limitée à 500 px, marges comprises.
const SVG_WIDTH = 470;
const ROW_HEIGHT = 56;
const BAR_X = 175;
const BAR_WIDTH = 240;

// rows : [{ title, pct, fraction, reset, now }]. pct et fraction valent null si la donnée manque.
function tooltipSvg(rows, isDark) {
  const color = isDark
    ? { text: '#E6E6E6', muted: '#9D9D9D', track: '#26384D', fill: '#2A7DE1', marker: '#FFFFFF', gap: '#202020' }
    : { text: '#1F1F1F', muted: '#616161', track: '#D5E3F5', fill: '#2A7DE1', marker: '#1F1F1F', gap: '#F8F8F8' };

  const body = rows.map(({ title, pct, fraction, reset, now }, i) => {
    const y = i * ROW_HEIGHT;
    const parts = [
      `<text x="0" y="${y + 17}" font-size="14" fill="${color.text}">${title}</text>`,
      `<text x="0" y="${y + 36}" font-size="12" fill="${color.muted}">${reset}</text>`,
      `<rect x="${BAR_X}" y="${y + 8}" width="${BAR_WIDTH}" height="8" rx="4" fill="${color.track}"/>`,
      `<text x="${SVG_WIDTH}" y="${y + 17}" font-size="13" text-anchor="end" fill="${color.muted}">${
        pct === null ? '--' : `${Math.round(pct)} %`
      }</text>`,
    ];
    if (pct > 0) {
      const fillWidth = (pct / 100) * BAR_WIDTH;
      const clip = `<clipPath id="c${i}"><rect x="${BAR_X}" y="${y + 8}" width="${BAR_WIDTH}" height="8" rx="4"/></clipPath>`;
      parts.push(
        clip,
        `<rect x="${BAR_X}" y="${y + 8}" width="${fillWidth}" height="8" rx="4" clip-path="url(#c${i})" fill="${color.fill}"/>`
      );
    }
    if (fraction !== null) {
      const x = BAR_X + fraction * BAR_WIDTH;
      // Centré sous le trait, sans dépasser de la barre. 6 px par caractère : estimation large à 12 px.
      const half = (now.length * 6) / 2;
      const center = Math.max(BAR_X + half, Math.min(BAR_X + BAR_WIDTH - half, x));
      parts.push(
        `<rect x="${x - 2}" y="${y + 3}" width="4" height="18" fill="${color.gap}"/>`,
        `<rect x="${x - 1}" y="${y + 3}" width="2" height="18" fill="${color.marker}"/>`,
        `<text x="${center}" y="${y + 36}" font-size="12" text-anchor="middle" fill="${color.muted}">${now}</text>`
      );
    }
    return parts.join('');
  });

  const height = rows.length * ROW_HEIGHT - 12;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${height}" ` +
    `viewBox="0 0 ${SVG_WIDTH} ${height}" font-family="'Segoe UI', system-ui, sans-serif">${body.join('')}</svg>`
  );
}

module.exports = { FILL_STEPS, elapsedFraction, barIcons, formatNow, formatReset, tooltipSvg };

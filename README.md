# Claude Usage Status Bar

Extension VS Code qui affiche dans la barre d'état tes limites d'usage Claude : la session de 5 heures et la semaine.

![Barre d'état et infobulle](docs/apercu.png)

- **La barre** montre la part de la limite déjà consommée : verte, puis jaune à partir de 50 % et rouge à partir de 80 %.
- **Le trait vertical** montre où tu en es dans la période. Si la barre le dépasse, tu consommes plus vite que le temps ne passe.
- **Au survol**, l'infobulle détaille les deux limites et leur heure de réinitialisation.
- **Un clic** rafraîchit les données.
- **Toutes les fenêtres** VS Code partagent les mêmes données. Si l'API refuse un appel (HTTP 429), l'extension garde les dernières valeurs, affiche un avertissement et attend avant de réessayer.

## Installation

Il faut VS Code 1.94 ou plus récent, et Claude Code connecté avec un abonnement Claude.

1. Télécharge le fichier `.vsix` de la [dernière release](https://github.com/HugoErb/claude-usage-statusbar/releases/latest).
2. Dans VS Code, ouvre la palette de commandes et lance « Extensions: Install from VSIX... ».
3. Choisis le fichier téléchargé.

## Réglages

| Réglage | Défaut | Rôle |
| --- | --- | --- |
| `claudeUsage.refreshMinutes` | 5 | Intervalle entre deux appels à l'API, en minutes, pour toutes les fenêtres réunies |
| `claudeUsage.barWidth` | 10 | Longueur de chaque barre, en segments de 8 pixels |

## Données et confidentialité

L'extension lit le jeton de connexion que Claude Code enregistre dans `~/.claude/.credentials.json`. Elle ne l'envoie qu'à `api.anthropic.com`, pour demander tes pourcentages d'usage, et ne l'enregistre nulle part.

Elle écrit les pourcentages et les heures de réinitialisation dans `~/.claude/usage.json`, pour que d'autres outils puissent les lire.

L'adresse interrogée n'est pas documentée par Anthropic : elle peut changer et rendre l'extension inopérante. Ce projet n'est pas affilié à Anthropic.

## Développement

```sh
npm test                    # tests
python tools/build_font.py  # régénère la police des barres (nécessite fontTools)
npx @vscode/vsce package    # crée le fichier .vsix
```

Pour publier une version, change `version` dans `package.json`, puis pousse un tag `vX.Y.Z` : GitHub Actions crée la release.

## Licence

[MIT](LICENSE)

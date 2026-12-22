# SmartQR AR

Application mobile **WebAR / PWA** qui affiche en réalité augmentée, à côté d'un QR code, une **vignette web cliquable** ainsi qu'une **liste de textes et de liens**, avec un **historique pliable** enregistré en local.

## Démo

👉 [Ouvrir SmartQR AR](https://grozours.github.io/smartqrcode/)

## Captures

| URL classique | JSON compacté (bas) | JSON compacté (haut) |
| :---: | :---: | :---: |
| ![Détection URL](docs/demo-url.png) | ![Détection JSON 1](docs/demo-json-1.png) | ![Détection JSON 2](docs/demo-json-2.png) |

## Fonctionnalités

- **Overlay AR ancré aux 4 coins du QR code** (suivi temps réel via `BarcodeDetector` natif sur Android Chrome, avec repli `jsQR` haute résolution pour iOS / Firefox).
- **Double format supporté** :
  - **JSON embarqué** (`title`, `url`, `thumbnail`, `description`, `items`) avec minification automatique dans le générateur de test.
  - **URL classique** (récupère automatiquement un JSON si l'URL finit par `.json`, sinon enrichit la vignette via OpenGraph / Microlink).
  - **Texte libre multi-lignes** (les URLs sont automatiquement rendues cliquables).
- **Historique pliable** (`localStorage`) accessible depuis la barre en bas de l'écran, avec accordéon dépliable sur chaque QR code scanné.
- **Mode test / générateur intégré** (bouton **Tester**) + import d'image QR depuis la galerie.
- **PWA installable** sur Android et iOS.

## Format JSON SmartQR

```json
{
  "title": "Café des Arts",
  "url": "https://example.com",
  "thumbnail": "https://example.com/photo.jpg",
  "description": "Menu du jour et informations pratiques",
  "items": [
    "Ouvert tous les jours : 8h00 – 20h00",
    { "label": "Consulter la carte", "url": "https://example.com/menu" },
    "https://example.com/contact"
  ]
}
```

## Lancer en local

```bash
npm install
npm run dev
```

Le serveur Vite démarre automatiquement en **HTTPS** (via `@vitejs/plugin-basic-ssl`) afin que la caméra fonctionne sur mobile sur le réseau local.

## Build de production

```bash
npm run build
```

## Déploiement GitHub Pages

1. Dans ton dépôt GitHub : **Settings** → **Pages** → **Build and deployment** → **Source : GitHub Actions**.
2. Pousse sur la branche `main` : le workflow [deploy.yml](.github/workflows/deploy.yml) compile et publie automatiquement `dist/` en **HTTPS**.

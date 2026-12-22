import jsQR from 'jsqr';
import './styles.css';
import { parseQrPayload, enrichPayload } from './lib/qrParser.js';
import {
  loadHistory,
  upsertHistoryItem,
  removeHistoryItem,
  clearHistory,
  formatRelativeTime,
} from './lib/historyStore.js';
import { ArOverlayRenderer } from './lib/arRenderer.js';
import { buildPayloadContentHtml, attachImageFallbacks } from './lib/cardTemplates.js';
import { setupSampleModal } from './lib/sampleModal.js';

const video = document.getElementById('camera-video');
const overlayCanvas = document.getElementById('ar-overlay-canvas');
const statusPill = document.getElementById('status-pill');
const cameraFallback = document.getElementById('camera-fallback');
const cameraFallbackMsg = document.getElementById('camera-fallback-msg');
const retryCameraBtn = document.getElementById('btn-retry-camera');
const idleReticle = document.getElementById('idle-reticle');

const arCard = document.getElementById('ar-card');
const arCardBadge = document.getElementById('ar-card-badge');
const arCardBody = document.getElementById('ar-card-body');
const pinCardBtn = document.getElementById('btn-pin-card');
const closeCardBtn = document.getElementById('btn-close-card');

const historyDrawer = document.getElementById('history-drawer');
const historyToggle = document.getElementById('history-toggle');
const historyCount = document.getElementById('history-count');
const historyList = document.getElementById('history-list');
const historyEmpty = document.getElementById('history-empty');
const clearHistoryBtn = document.getElementById('btn-clear-history');

const imageUpload = document.getElementById('image-upload');

const arRenderer = new ArOverlayRenderer(overlayCanvas, arCard);
const scanCanvas = document.createElement('canvas');
const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });

const HOLD_MS = 3200;
const enrichedCache = new Map();

// Utilise l'API native BarcodeDetector (beaucoup plus performante sur Android Chrome
// pour les QR codes denses et affichés sur écran) avec repli automatique sur jsQR.
let barcodeDetector = null;
let detectingFrame = false;

async function initBarcodeDetector() {
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) {
        barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      }
    } catch {
      barcodeDetector = null;
    }
  }
}

let stream = null;
let scanningActive = false;
let currentRaw = null;
let currentPayload = null;
let lastSeenAt = 0;
let isPinned = false;
let expandedHistoryId = null;

function setStatus(text) {
  statusPill.textContent = text;
}

function showArCard(payload, corners = null, { pinned = false } = {}) {
  currentRaw = payload.raw;
  currentPayload = payload;
  if (pinned) {
    isPinned = true;
    pinCardBtn.classList.add('active');
    arCard.classList.add('pinned');
  }

  arCardBadge.textContent = payload.sourceType || 'QR';
  arCardBody.innerHTML = buildPayloadContentHtml(payload);
  attachImageFallbacks(arCardBody);

  arCard.hidden = false;
  idleReticle.classList.add('hidden');

  if (corners && corners.length === 4) {
    const anchor = arRenderer.positionCardNearCorners(corners);
    arRenderer.drawPolygon(corners, anchor);
  } else {
    arRenderer.clear();
    arRenderer.centerCard();
  }
}

function hideArCard() {
  arCard.hidden = true;
  arCard.classList.remove('pinned');
  pinCardBtn.classList.remove('active');
  isPinned = false;
  currentRaw = null;
  currentPayload = null;
  arRenderer.clear();
  idleReticle.classList.remove('hidden');
}

async function handleDetectedRaw(rawText, corners = null, { forcePin = false } = {}) {
  const isNew = rawText !== currentRaw;
  lastSeenAt = performance.now();

  if (isNew || arCard.hidden) {
    const basePayload = enrichedCache.get(rawText) || parseQrPayload(rawText);
    showArCard(basePayload, corners, { pinned: forcePin });

    const { history } = upsertHistoryItem(basePayload);
    renderHistory(history);

    if (!enrichedCache.has(rawText) && basePayload.sourceType === 'URL') {
      const enriched = await enrichPayload(basePayload);
      enrichedCache.set(rawText, enriched);
      const { history: updatedHistory } = upsertHistoryItem(enriched);
      renderHistory(updatedHistory);

      if (currentRaw === rawText) {
        showArCard(enriched, corners, { pinned: isPinned });
      }
    }
  } else if (corners && !isPinned) {
    const anchor = arRenderer.positionCardNearCorners(corners);
    arRenderer.drawPolygon(corners, anchor);
  }
}

function renderHistory(history = loadHistory()) {
  historyCount.textContent = String(history.length);
  historyEmpty.hidden = history.length > 0;
  clearHistoryBtn.hidden = history.length === 0;

  historyList.innerHTML = '';

  for (const item of history) {
    const li = document.createElement('li');
    li.className = 'history-item';
    if (item.id === expandedHistoryId) {
      li.classList.add('open');
    }

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'history-item-head';
    head.setAttribute('aria-expanded', String(item.id === expandedHistoryId));

    const thumb = document.createElement('div');
    thumb.className = 'history-mini-thumb';
    if (item.thumbnail) {
      const img = document.createElement('img');
      img.src = item.thumbnail;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', () => {
        thumb.textContent = item.url ? '🌐' : '📄';
      });
      thumb.appendChild(img);
    } else {
      thumb.textContent = item.url ? '🌐' : '📄';
    }

    const meta = document.createElement('div');
    meta.className = 'history-item-meta';

    const title = document.createElement('div');
    title.className = 'history-item-title';
    title.textContent = item.title || 'Contenu QR';

    const sub = document.createElement('div');
    sub.className = 'history-item-sub';
    const countInfo = item.scanCount > 1 ? ` • ${item.scanCount}×` : '';
    sub.textContent = `${item.sourceType || 'QR'} • ${formatRelativeTime(item.lastScannedAt)}${countInfo}`;

    meta.append(title, sub);

    const chevron = document.createElement('span');
    chevron.className = 'history-item-chevron';
    chevron.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 9l6 6 6-6" />
      </svg>
    `;

    head.append(thumb, meta, chevron);

    const details = document.createElement('div');
    details.className = 'history-item-details';
    details.innerHTML = buildPayloadContentHtml(item);
    attachImageFallbacks(details);

    const actions = document.createElement('div');
    actions.className = 'history-item-actions';

    const reopenBtn = document.createElement('button');
    reopenBtn.type = 'button';
    reopenBtn.className = 'small-action-btn';
    reopenBtn.textContent = 'Afficher en AR';
    reopenBtn.addEventListener('click', () => {
      setHistoryExpanded(false);
      showArCard(item, null, { pinned: true });
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'small-action-btn danger';
    deleteBtn.textContent = 'Supprimer';
    deleteBtn.addEventListener('click', () => {
      if (expandedHistoryId === item.id) expandedHistoryId = null;
      const updated = removeHistoryItem(item.id);
      renderHistory(updated);
    });

    actions.append(reopenBtn, deleteBtn);
    details.appendChild(actions);

    head.addEventListener('click', () => {
      const willOpen = expandedHistoryId !== item.id;
      expandedHistoryId = willOpen ? item.id : null;
      historyList.querySelectorAll('.history-item').forEach((node) => {
        node.classList.remove('open');
        node.querySelector('.history-item-head')?.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        li.classList.add('open');
        head.setAttribute('aria-expanded', 'true');
      }
    });

    li.append(head, details);
    historyList.appendChild(li);
  }
}

function setHistoryExpanded(expanded) {
  historyDrawer.setAttribute('aria-expanded', String(expanded));
  if (expanded) {
    renderHistory(loadHistory());
  }
}

async function scanFrame() {
  if (!scanningActive) return;

  if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0 && !detectingFrame) {
    detectingFrame = true;
    try {
      let detectedData = null;
      let screenCorners = null;

      if (barcodeDetector) {
        const codes = await barcodeDetector.detect(video);
        if (codes && codes.length > 0 && codes[0].rawValue) {
          detectedData = codes[0].rawValue;
          const pts = codes[0].cornerPoints;
          if (pts && pts.length === 4) {
            screenCorners = pts.map((p) => arRenderer.mapVideoPointToScreen(p, video));
          }
        }
      } else {
        // Repli jsQR à haute résolution (jusqu'à 1280px) pour lire les QR codes JSON denses
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);

        if (scanCanvas.width !== width || scanCanvas.height !== height) {
          scanCanvas.width = width;
          scanCanvas.height = height;
        }

        scanCtx.drawImage(video, 0, 0, width, height);
        const imageData = scanCtx.getImageData(0, 0, width, height);
        const code = jsQR(imageData.data, width, height, { inversionAttempts: 'dontInvert' });

        if (code && code.data) {
          const inv = 1 / scale;
          detectedData = code.data;
          screenCorners = [
            code.location.topLeftCorner,
            code.location.topRightCorner,
            code.location.bottomRightCorner,
            code.location.bottomLeftCorner,
          ].map((p) => arRenderer.mapVideoPointToScreen({ x: p.x * inv, y: p.y * inv }, video));
        }
      }

      if (detectedData) {
        setStatus('QR code détecté');
        handleDetectedRaw(detectedData, screenCorners);
      } else if (!arCard.hidden && !isPinned && performance.now() - lastSeenAt > HOLD_MS) {
        setStatus('Scan en cours...');
        hideArCard();
      } else if (arCard.hidden) {
        arRenderer.clear();
      }
    } catch {
      // Ignore une erreur ponctuelle de frame et continue le scan
    } finally {
      detectingFrame = false;
    }
  }

  requestAnimationFrame(scanFrame);
}

async function startCamera() {
  if (!window.isSecureContext) {
    cameraFallback.hidden = false;
    cameraFallbackMsg.textContent =
      "Android bloque la caméra sur une connexion HTTP non sécurisée. Ouvrez l'application en HTTPS (ou via localhost / port forwarding USB).";
    setStatus('HTTPS requis');
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    cameraFallback.hidden = false;
    cameraFallbackMsg.textContent =
      "Votre navigateur ne permet pas d'accéder à la caméra. Vérifiez que vous utilisez Chrome ou Firefox à jour, ou testez avec une image / la démo.";
    setStatus('Caméra indisponible');
    return;
  }

  try {
    setStatus('Activation caméra...');
    cameraFallback.hidden = true;
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    setStatus('Scan en cours...');
    if (!scanningActive) {
      scanningActive = true;
      requestAnimationFrame(scanFrame);
    }
  } catch (err) {
    cameraFallback.hidden = false;
    if (err?.name === 'NotAllowedError') {
      cameraFallbackMsg.textContent =
        "Autorisation caméra refusée. Sur Android : icône à gauche de l'URL → Autorisations → Caméra → Autoriser.";
    } else if (err?.name === 'NotFoundError') {
      cameraFallbackMsg.textContent =
        "Aucune caméra détectée sur cet appareil. Vous pouvez importer une image ou lancer la démo.";
    } else {
      cameraFallbackMsg.textContent =
        `Impossible d'ouvrir la caméra (${err?.name || 'erreur'}). Vous pouvez importer une image ou lancer la démo.`;
    }
    setStatus('Mode sans caméra');
  }
}

function handleImageUpload(file) {
  if (!file) return;
  const img = new Image();
  const objectUrl = URL.createObjectURL(file);

  img.onload = () => {
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.round(img.width * scale);
    const height = Math.round(img.height * scale);

    scanCanvas.width = width;
    scanCanvas.height = height;
    scanCtx.drawImage(img, 0, 0, width, height);
    const imageData = scanCtx.getImageData(0, 0, width, height);
    const code = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
    URL.revokeObjectURL(objectUrl);

    if (code && code.data) {
      setStatus('QR détecté dans l’image');
      handleDetectedRaw(code.data, null, { forcePin: true });
    } else {
      setStatus('Aucun QR trouvé');
      window.alert('Aucun QR code détecté dans cette image.');
    }
  };

  img.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    window.alert("Impossible de lire l'image sélectionnée.");
  };

  img.src = objectUrl;
}

// Événements UI
pinCardBtn.addEventListener('click', () => {
  isPinned = !isPinned;
  pinCardBtn.classList.toggle('active', isPinned);
  arCard.classList.toggle('pinned', isPinned);
  if (isPinned) arRenderer.clear();
});

closeCardBtn.addEventListener('click', () => {
  hideArCard();
  setStatus(stream ? 'Scan en cours...' : 'Prêt');
});

historyToggle.addEventListener('click', () => {
  const expanded = historyDrawer.getAttribute('aria-expanded') === 'true';
  setHistoryExpanded(!expanded);
});

clearHistoryBtn.addEventListener('click', () => {
  if (window.confirm('Effacer tout l’historique des QR codes scannés ?')) {
    expandedHistoryId = null;
    renderHistory(clearHistory());
  }
});

retryCameraBtn.addEventListener('click', startCamera);

imageUpload.addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  handleImageUpload(file);
  imageUpload.value = '';
});

window.addEventListener('resize', () => {
  arRenderer.resize();
  if (!arCard.hidden && isPinned && currentPayload) {
    arRenderer.centerCard();
  }
});

// Modale de test / simulation AR
setupSampleModal({
  onSimulateScan: (rawText) => {
    setStatus('Simulation AR active');
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const size = Math.min(sw, sh) * 0.28;
    const cx = Math.max(size / 2 + 24, sw * 0.28);
    const cy = sh * 0.42;
    const fakeCorners = [
      { x: cx - size / 2, y: cy - size / 2 },
      { x: cx + size / 2, y: cy - size / 2 },
      { x: cx + size / 2, y: cy + size / 2 },
      { x: cx - size / 2, y: cy + size / 2 },
    ];
    handleDetectedRaw(rawText, fakeCorners, { forcePin: true });
  },
});

// Initialisation
renderHistory(loadHistory());
initBarcodeDetector().finally(startCamera);

if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

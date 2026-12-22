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

const arRowOverlays = document.getElementById('ar-row-overlays');

const arMultiPanel = document.getElementById('ar-multi-panel');
const arMultiCount = document.getElementById('ar-multi-count');
const arMultiGrid = document.getElementById('ar-multi-grid');
const newRowBtn = document.getElementById('btn-new-row');
const pinMultiBtn = document.getElementById('btn-pin-multi');
const closeMultiBtn = document.getElementById('btn-close-multi');
const rowModeBtn = document.getElementById('btn-row-mode');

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
let isMultiPinned = false;
let rowMode = false;
let expandedHistoryId = null;
let activeDetections = new Map(); // raw -> { raw, payload, corners, lastSeenAt }
let inlineVignetteNodes = new Map(); // raw -> HTMLElement
let lastMultiRenderKey = '';

function setStatus(text) {
  statusPill.textContent = text;
}

function hideInlineRowOverlays() {
  arRowOverlays.hidden = true;
  if (inlineVignetteNodes.size > 0) {
    arRowOverlays.innerHTML = '';
    inlineVignetteNodes.clear();
  }
}

function hideMultiPanel() {
  arMultiPanel.hidden = true;
  arMultiPanel.classList.remove('pinned');
  pinMultiBtn.classList.remove('active');
  isMultiPinned = false;
  lastMultiRenderKey = '';
}

function showArCard(payload, corners = null, { pinned = false } = {}) {
  hideMultiPanel();
  hideInlineRowOverlays();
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
  hideMultiPanel();
  hideInlineRowOverlays();
  activeDetections.clear();
  arRenderer.clear();
  idleReticle.classList.remove('hidden');
}

function buildMultiCardElement(entry, indexNumber) {
  const card = document.createElement('article');
  card.className = 'ar-multi-card';

  const head = document.createElement('div');
  head.className = 'ar-multi-card-head';

  const idxBadge = document.createElement('span');
  idxBadge.className = 'ar-index-badge';
  idxBadge.textContent = String(indexNumber);

  const typeBadge = document.createElement('span');
  typeBadge.className = 'source-badge';
  typeBadge.textContent = entry.payload.sourceType || 'QR';

  head.append(idxBadge, typeBadge);

  const content = document.createElement('div');
  content.innerHTML = buildPayloadContentHtml(entry.payload, { compact: true });
  attachImageFallbacks(content);

  card.append(head, content);
  return card;
}

function getEntryMetrics(entry) {
  if (!entry.corners || entry.corners.length !== 4) {
    return { cx: Number.POSITIVE_INFINITY, cy: Number.POSITIVE_INFINITY, h: 0 };
  }
  const cx = entry.corners.reduce((sum, p) => sum + p.x, 0) / 4;
  const cy = entry.corners.reduce((sum, p) => sum + p.y, 0) / 4;
  const ys = entry.corners.map((p) => p.y);
  const h = Math.max(...ys) - Math.min(...ys);
  return { cx, cy, h };
}

/**
 * Trie les QR codes dans l'ordre de lecture :
 * rangée du haut → rangée du bas, et à l'intérieur de chaque rangée de gauche → droite.
 */
function sortEntriesReadingOrder(entries) {
  const hasRows = entries.some((e) => Boolean(e.payload.row));
  if (hasRows) {
    return [...entries].sort((a, b) => {
      const rowA = a.payload.row || '';
      const rowB = b.payload.row || '';
      if (rowA !== rowB) {
        if (!rowA) return 1;
        if (!rowB) return -1;
        return rowA.localeCompare(rowB, 'fr', { numeric: true });
      }
      const ma = getEntryMetrics(a);
      const mb = getEntryMetrics(b);
      if (Number.isFinite(ma.cx) && Number.isFinite(mb.cx) && Math.abs(ma.cx - mb.cx) > 10) {
        return ma.cx - mb.cx;
      }
      return a.raw.localeCompare(b.raw, 'fr', { numeric: true });
    });
  }

  // Sans métadonnée de rangée, regroupe automatiquement par hauteur (cy) tolérant une légère inclinaison
  const withMetrics = entries.map((entry) => ({ entry, ...getEntryMetrics(entry) }));
  const finiteHeights = withMetrics.filter((m) => m.h > 0).map((m) => m.h);
  const avgH = finiteHeights.length
    ? finiteHeights.reduce((sum, h) => sum + h, 0) / finiteHeights.length
    : 60;
  const rowTolerance = Math.max(24, avgH * 0.65);

  withMetrics.sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const item of withMetrics) {
    const existingRow = rows.find((r) => Math.abs(r.avgY - item.cy) <= rowTolerance);
    if (existingRow) {
      existingRow.items.push(item);
      existingRow.avgY =
        existingRow.items.reduce((sum, i) => sum + i.cy, 0) / existingRow.items.length;
    } else {
      rows.push({ avgY: item.cy, items: [item] });
    }
  }

  rows.sort((a, b) => a.avgY - b.avgY);
  const ordered = [];
  for (const row of rows) {
    row.items.sort((a, b) => {
      if (Number.isFinite(a.cx) && Number.isFinite(b.cx) && Math.abs(a.cx - b.cx) > 10) {
        return a.cx - b.cx;
      }
      return a.entry.raw.localeCompare(b.entry.raw, 'fr', { numeric: true });
    });
    for (const item of row.items) ordered.push(item.entry);
  }
  return ordered;
}

function getQrBox(corners) {
  if (!corners || corners.length !== 4) return null;
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const width = Math.max(
    Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y),
    Math.hypot(corners[2].x - corners[3].x, corners[2].y - corners[3].y),
    maxX - minX
  );
  return { minX, maxX, minY, maxY, width, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/**
 * Regroupe les QR codes détectés par rangée physique (ou métadonnée row)
 * et ne retourne QUE la rangée la plus proche du centre vertical de l'objectif,
 * triée de gauche à droite.
 */
function pickClosestRowToCenter(entries) {
  const withCorners = entries.filter((e) => e.corners && e.corners.length === 4);
  if (withCorners.length === 0) return sortEntriesReadingOrder(entries);

  const screenCenterY = window.innerHeight / 2;
  const withMetrics = withCorners.map((entry) => ({ entry, box: getQrBox(entry.corners) }));

  // Regroupe par proximité verticale (tolérant une légère inclinaison du téléphone)
  const avgH =
    withMetrics.reduce((sum, m) => sum + m.box.height, 0) / Math.max(1, withMetrics.length);
  const rowTolerance = Math.max(24, avgH * 0.65);

  const sortedByY = [...withMetrics].sort((a, b) => a.box.cy - b.box.cy);
  const rows = [];
  for (const item of sortedByY) {
    const existing = rows.find((r) => Math.abs(r.avgY - item.box.cy) <= rowTolerance);
    if (existing) {
      existing.items.push(item);
      existing.avgY =
        existing.items.reduce((sum, i) => sum + i.box.cy, 0) / existing.items.length;
    } else {
      rows.push({ avgY: item.box.cy, items: [item] });
    }
  }

  // Sélectionne la seule rangée la plus proche du centre de l'objectif
  rows.sort((a, b) => Math.abs(a.avgY - screenCenterY) - Math.abs(b.avgY - screenCenterY));
  const closest = rows[0];

  // Trie de gauche à droite à l'intérieur de la rangée active
  closest.items.sort((a, b) => a.box.cx - b.box.cx);
  return closest.items.map((item) => item.entry);
}

function buildInlineVignetteElement(entry, indexNumber) {
  const el = document.createElement('div');
  el.className = 'ar-inline-vignette';
  el.dataset.raw = entry.raw;
  el.dataset.title = entry.payload.title || '';

  const head = document.createElement('div');
  head.className = 'ar-inline-head';

  const idx = document.createElement('span');
  idx.className = 'ar-inline-index';
  idx.textContent = String(indexNumber);

  const type = document.createElement('span');
  type.className = 'ar-inline-type';
  type.textContent = entry.payload.sourceType || 'QR';

  head.append(idx, type);
  el.appendChild(head);

  const titleText = entry.payload.title || entry.payload.domain || 'QR';
  if (entry.payload.url) {
    const link = document.createElement('a');
    link.className = 'ar-inline-title';
    link.href = entry.payload.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = titleText;
    el.appendChild(link);
  } else {
    const title = document.createElement('div');
    title.className = 'ar-inline-title';
    title.textContent = titleText;
    el.appendChild(title);
  }

  const extraItems = Array.isArray(entry.payload.items)
    ? entry.payload.items.filter((it) => it.url !== entry.payload.url).slice(0, 3)
    : [];

  if (extraItems.length > 0) {
    const ul = document.createElement('ul');
    ul.className = 'ar-inline-list';
    for (const item of extraItems) {
      const li = document.createElement('li');
      li.className = 'ar-inline-item';
      if (item.url) {
        const a = document.createElement('a');
        a.href = item.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = item.label;
        li.appendChild(a);
      } else {
        li.textContent = item.label;
      }
      ul.appendChild(li);
    }
    el.appendChild(ul);
  }

  return el;
}

/**
 * Affiche en RA une vignette alignée SOUS chaque QR code de la rangée active.
 * Chaque vignette a exactement la largeur de son QR code (jamais plus large).
 */
function renderInlineRowVignettes(rowEntries) {
  hideMultiPanel();
  arCard.hidden = true;
  arCard.classList.remove('pinned');
  pinCardBtn.classList.remove('active');
  isPinned = false;
  currentRaw = null;
  currentPayload = null;

  idleReticle.classList.add('hidden');
  arRowOverlays.hidden = false;

  const activeRaws = new Set(rowEntries.map((e) => e.raw));
  for (const [raw, node] of inlineVignetteNodes.entries()) {
    if (!activeRaws.has(raw)) {
      node.remove();
      inlineVignetteNodes.delete(raw);
    }
  }

  const sh = window.innerHeight;
  const topSafe = 66;
  const bottomSafe = 86;
  const gap = 8;
  const polygonItems = [];

  rowEntries.forEach((entry, idx) => {
    const indexNumber = idx + 1;
    let el = inlineVignetteNodes.get(entry.raw);
    if (!el || el.dataset.title !== (entry.payload.title || '')) {
      const nextEl = buildInlineVignetteElement(entry, indexNumber);
      if (el) {
        el.replaceWith(nextEl);
      } else {
        arRowOverlays.appendChild(nextEl);
      }
      el = nextEl;
      inlineVignetteNodes.set(entry.raw, el);
    } else {
      const idxNode = el.querySelector('.ar-inline-index');
      if (idxNode) idxNode.textContent = String(indexNumber);
    }

    const box = getQrBox(entry.corners);
    if (!box) return;

    // Largeur strictement égale à celle du QR code (jamais plus large)
    const width = Math.max(28, Math.floor(box.maxX - box.minX));
    el.style.width = `${width}px`;

    const cardH = el.offsetHeight || 58;
    let y = Math.round(box.maxY + gap);
    if (y + cardH > sh - bottomSafe && box.minY - cardH - gap >= topSafe) {
      y = Math.round(box.minY - cardH - gap);
    }
    const x = Math.round(box.minX);
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;

    polygonItems.push({
      corners: entry.corners,
      index: indexNumber,
      cardAnchor: {
        x: x + width / 2,
        y: y >= box.maxY ? y : y + cardH,
      },
    });
  });

  arRenderer.drawPolygons(polygonItems);
}

function renderMultiGrid(entries) {
  hideInlineRowOverlays();
  arCard.hidden = true;
  arCard.classList.remove('pinned');
  pinCardBtn.classList.remove('active');
  isPinned = false;
  currentRaw = null;
  currentPayload = null;

  const sortedEntries = sortEntriesReadingOrder(entries);

  idleReticle.classList.add('hidden');
  arMultiPanel.hidden = false;
  arMultiCount.textContent = rowMode
    ? `${sortedEntries.length} QR codes • Rangée`
    : `${sortedEntries.length} QR codes`;

  const hasRows = sortedEntries.some((e) => Boolean(e.payload.row));

  // Évite de reconstruire le DOM à chaque frame si la liste et son contenu n'ont pas changé
  const renderKey = sortedEntries
    .map((e) => `${e.raw}|${e.payload.title}|${e.payload.row || ''}`)
    .join(';;');

  if (renderKey !== lastMultiRenderKey) {
    lastMultiRenderKey = renderKey;
    arMultiGrid.innerHTML = '';
    arMultiGrid.classList.toggle('grouped', hasRows);

    if (hasRows) {
      const groups = new Map();
      sortedEntries.forEach((entry, idx) => {
        const groupName = entry.payload.row || 'Autres';
        if (!groups.has(groupName)) groups.set(groupName, []);
        groups.get(groupName).push({ entry, indexNumber: idx + 1 });
      });

      const sortedKeys = Array.from(groups.keys()).sort((a, b) => {
        if (a === 'Autres') return 1;
        if (b === 'Autres') return -1;
        return a.localeCompare(b, 'fr', { numeric: true });
      });

      for (const groupName of sortedKeys) {
        const section = document.createElement('div');
        section.className = 'ar-row-section';

        const heading = document.createElement('h3');
        heading.className = 'ar-row-title';
        const list = groups.get(groupName);
        heading.textContent = `${groupName} (${list.length})`;

        const grid = document.createElement('div');
        grid.className = 'ar-row-grid';
        for (const item of list) {
          grid.appendChild(buildMultiCardElement(item.entry, item.indexNumber));
        }

        section.append(heading, grid);
        arMultiGrid.appendChild(section);
      }
    } else {
      sortedEntries.forEach((entry, idx) => {
        arMultiGrid.appendChild(buildMultiCardElement(entry, idx + 1));
      });
    }
  }

  const polygonItems = sortedEntries
    .map((entry, idx) => ({ corners: entry.corners, index: idx + 1 }))
    .filter((item) => item.corners && item.corners.length === 4);

  if (!isMultiPinned) {
    arRenderer.drawPolygons(polygonItems);
  }
}

function recordAndEnrich(rawText, onEnriched) {
  const cached = enrichedCache.get(rawText);
  const basePayload = cached || parseQrPayload(rawText);

  if (!activeDetections.has(rawText)) {
    const { history } = upsertHistoryItem(basePayload);
    renderHistory(history);
  }

  if (!cached && basePayload.sourceType === 'URL') {
    enrichedCache.set(rawText, basePayload);
    enrichPayload(basePayload).then((enriched) => {
      enrichedCache.set(rawText, enriched);
      const { history: updatedHistory } = upsertHistoryItem(enriched);
      renderHistory(updatedHistory);
      if (onEnriched) onEnriched(enriched);
    });
  }

  return basePayload;
}

function handleDetections(detections) {
  const now = performance.now();
  lastSeenAt = now;

  // Si la grille ou la carte est épinglée, on ne modifie pas l'affichage automatiquement
  if (isPinned || isMultiPinned) {
    return;
  }

  for (const det of detections) {
    if (!det?.raw) continue;
    const isAlreadyActive = activeDetections.has(det.raw);
    const payload = isAlreadyActive
      ? activeDetections.get(det.raw).payload
      : recordAndEnrich(det.raw, (enriched) => {
          const existing = activeDetections.get(det.raw);
          if (existing) {
            existing.payload = enriched;
          }
          const entriesNow = Array.from(activeDetections.values());
          if (rowMode) {
            if (entriesNow.length === 1 && currentRaw === det.raw) {
              showArCard(enriched, existing?.corners || det.corners, { pinned: isPinned });
            } else if (entriesNow.length >= 2) {
              renderMultiGrid(entriesNow);
            }
          } else {
            const closestRow = pickClosestRowToCenter(entriesNow);
            if (closestRow.length === 1 && currentRaw === det.raw) {
              showArCard(enriched, existing?.corners || det.corners, { pinned: isPinned });
            } else if (closestRow.length >= 2) {
              renderInlineRowVignettes(closestRow);
            }
          }
        });

    activeDetections.set(det.raw, {
      raw: det.raw,
      payload: enrichedCache.get(det.raw) || payload,
      corners: det.corners || null,
      lastSeenAt: now,
    });
  }

  // Retire les QR codes qui ne sont plus visibles depuis HOLD_MS (sauf en Mode Rangée)
  if (!rowMode) {
    for (const [raw, entry] of activeDetections.entries()) {
      if (now - entry.lastSeenAt > HOLD_MS) {
        activeDetections.delete(raw);
      }
    }
  }

  const entries = Array.from(activeDetections.values());
  if (entries.length === 0) {
    setStatus('Scan en cours...');
    hideArCard();
    return;
  }

  if (rowMode) {
    if (entries.length === 1) {
      const [only] = entries;
      setStatus('QR code détecté');
      if (only.raw !== currentRaw || arCard.hidden) {
        showArCard(only.payload, only.corners, { pinned: false });
      } else if (only.corners) {
        const anchor = arRenderer.positionCardNearCorners(only.corners);
        arRenderer.drawPolygon(only.corners, anchor);
      }
    } else {
      setStatus(`${entries.length} QR codes • Rangée`);
      renderMultiGrid(entries);
    }
    return;
  }

  // Mode RA normal : si plusieurs rangées sont détectées, n'affiche QUE la rangée
  // la plus proche du centre de l'objectif, avec 1 vignette sous chaque QR code
  // de largeur strictement inférieure ou égale à celle de son QR code.
  const activeRow = pickClosestRowToCenter(entries);
  if (activeRow.length === 1) {
    const [only] = activeRow;
    setStatus('QR code détecté');
    if (only.raw !== currentRaw || arCard.hidden) {
      showArCard(only.payload, only.corners, { pinned: false });
    } else if (only.corners) {
      const anchor = arRenderer.positionCardNearCorners(only.corners);
      arRenderer.drawPolygon(only.corners, anchor);
    }
  } else {
    const allHaveCorners = activeRow.every((e) => e.corners && e.corners.length === 4);
    setStatus(`${activeRow.length} QR codes sur la rangée`);
    if (allHaveCorners) {
      renderInlineRowVignettes(activeRow);
    } else {
      renderMultiGrid(activeRow);
    }
  }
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
      const found = [];

      if (barcodeDetector) {
        const codes = await barcodeDetector.detect(video);
        const seen = new Set();
        for (const code of codes || []) {
          if (!code?.rawValue || seen.has(code.rawValue)) continue;
          seen.add(code.rawValue);
          const pts = code.cornerPoints;
          const corners =
            pts && pts.length === 4
              ? pts.map((p) => arRenderer.mapVideoPointToScreen(p, video))
              : null;
          found.push({ raw: code.rawValue, corners });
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
          const corners = [
            code.location.topLeftCorner,
            code.location.topRightCorner,
            code.location.bottomRightCorner,
            code.location.bottomLeftCorner,
          ].map((p) => arRenderer.mapVideoPointToScreen({ x: p.x * inv, y: p.y * inv }, video));
          found.push({ raw: code.data, corners });
        }
      }

      if (found.length > 0) {
        handleDetections(found);
      } else if (!isPinned && !isMultiPinned && !rowMode) {
        const now = performance.now();
        for (const [raw, entry] of activeDetections.entries()) {
          if (now - entry.lastSeenAt > HOLD_MS) {
            activeDetections.delete(raw);
          }
        }

        const remaining = Array.from(activeDetections.values());
        if (remaining.length === 0) {
          if (!arCard.hidden || !arMultiPanel.hidden) {
            setStatus('Scan en cours...');
            hideArCard();
          } else {
            arRenderer.clear();
          }
        } else if (remaining.length === 1) {
          const [only] = remaining;
          if (only.raw !== currentRaw || arCard.hidden) {
            showArCard(only.payload, only.corners, { pinned: false });
          }
        }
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
        width: { ideal: 1920 },
        height: { ideal: 1080 },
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

rowModeBtn.addEventListener('click', () => {
  rowMode = !rowMode;
  rowModeBtn.classList.toggle('active', rowMode);
  rowModeBtn.setAttribute('aria-pressed', String(rowMode));
  setStatus(rowMode ? 'Mode rangée actif' : stream ? 'Scan en cours...' : 'Prêt');
  if (!arMultiPanel.hidden) {
    const entries = Array.from(activeDetections.values());
    arMultiCount.textContent = rowMode
      ? `${entries.length} QR codes • Rangée`
      : `${entries.length} QR codes`;
  }
});

newRowBtn.addEventListener('click', () => {
  activeDetections.clear();
  hideArCard();
  setStatus(rowMode ? 'Nouvelle rangée prête' : stream ? 'Scan en cours...' : 'Prêt');
});

pinMultiBtn.addEventListener('click', () => {
  isMultiPinned = !isMultiPinned;
  pinMultiBtn.classList.toggle('active', isMultiPinned);
  arMultiPanel.classList.toggle('pinned', isMultiPinned);
  if (isMultiPinned) arRenderer.clear();
});

closeMultiBtn.addEventListener('click', () => {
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

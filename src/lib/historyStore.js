const STORAGE_KEY = 'smartqr_ar_history_v1';
const MAX_ITEMS = 50;

export function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(items) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch {
    // Stockage plein ou indisponible
  }
}

export function upsertHistoryItem(payload) {
  const history = loadHistory();
  const now = Date.now();
  const existingIndex = history.findIndex((item) => item.raw === payload.raw);

  if (existingIndex !== -1) {
    const existing = history[existingIndex];
    const updated = {
      ...existing,
      ...payload,
      id: existing.id,
      lastScannedAt: now,
      scanCount: (existing.scanCount || 1) + 1,
    };
    history.splice(existingIndex, 1);
    history.unshift(updated);
    saveHistory(history);
    return { history, item: updated };
  }

  const created = {
    ...payload,
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    lastScannedAt: now,
    scanCount: 1,
  };
  history.unshift(created);
  const trimmed = history.slice(0, MAX_ITEMS);
  saveHistory(trimmed);
  return { history: trimmed, item: created };
}

export function removeHistoryItem(id) {
  const history = loadHistory().filter((item) => item.id !== id);
  saveHistory(history);
  return history;
}

export function clearHistory() {
  saveHistory([]);
  return [];
}

export function formatRelativeTime(timestamp) {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "À l'instant";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Il y a ${diffHours} h`;
  const date = new Date(timestamp);
  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

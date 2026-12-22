const URL_REGEX = /^https?:\/\/[^\s]+$/i;

export function isValidUrl(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!URL_REGEX.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function normalizeItem(entry) {
  if (typeof entry === 'string') {
    const text = entry.trim();
    if (!text) return null;
    if (isValidUrl(text)) {
      return {
        label: getDomain(text) || text,
        url: text,
      };
    }
    return { label: text, url: null };
  }

  if (entry && typeof entry === 'object') {
    const rawUrl = entry.url || entry.href || entry.link || null;
    const validUrl = rawUrl && isValidUrl(String(rawUrl)) ? String(rawUrl).trim() : null;
    const label = String(entry.label || entry.text || entry.title || validUrl || '').trim();
    if (!label && !validUrl) return null;
    return {
      label: label || getDomain(validUrl) || validUrl,
      url: validUrl,
    };
  }

  return null;
}

function extractRowFromUrl(url) {
  try {
    const parsed = new URL(url);
    const param = parsed.searchParams.get('row') || parsed.searchParams.get('r');
    if (!param) return '';
    const cleaned = param.trim();
    return /^\d+$/.test(cleaned) ? `Rangée ${cleaned}` : cleaned;
  } catch {
    return '';
  }
}

function normalizeRow(value, fallbackUrl = null) {
  if (value !== undefined && value !== null && String(value).trim() !== '') {
    const cleaned = String(value).trim();
    return /^\d+$/.test(cleaned) ? `Rangée ${cleaned}` : cleaned;
  }
  return fallbackUrl ? extractRowFromUrl(fallbackUrl) : '';
}

function normalizePayloadObject(obj, raw, sourceType = 'JSON') {
  const urlCandidate = obj.url || obj.link || obj.href || null;
  const url = urlCandidate && isValidUrl(String(urlCandidate)) ? String(urlCandidate).trim() : null;
  const domain = url ? getDomain(url) : '';
  const thumbnailCandidate = obj.thumbnail || obj.image || obj.img || null;
  const thumbnail =
    thumbnailCandidate && isValidUrl(String(thumbnailCandidate))
      ? String(thumbnailCandidate).trim()
      : null;

  const rawItems = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.links)
      ? obj.links
      : Array.isArray(obj.texts)
        ? obj.texts
        : [];

  const items = rawItems.map(normalizeItem).filter(Boolean);
  const row = normalizeRow(obj.row ?? obj.rangee ?? obj.group, url);

  return {
    raw,
    sourceType,
    title: String(obj.title || obj.name || domain || 'Contenu SmartQR').trim(),
    description: String(obj.description || obj.subtitle || '').trim(),
    url,
    domain,
    thumbnail,
    row,
    items,
  };
}

export function parseQrPayload(rawText) {
  const raw = String(rawText || '').trim();

  // 1. Format JSON embarqué directement dans le QR code
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return normalizePayloadObject(parsed, raw, 'JSON');
      }
    } catch {
      // Fallback vers le traitement texte/URL
    }
  }

  // 2. Format URL classique
  if (isValidUrl(raw)) {
    const domain = getDomain(raw);
    return {
      raw,
      sourceType: 'URL',
      title: domain || 'Lien web',
      description: raw,
      url: raw,
      domain,
      thumbnail: null,
      row: extractRowFromUrl(raw),
      items: [
        {
          label: 'Ouvrir le lien web',
          url: raw,
        },
      ],
    };
  }

  // 3. Texte libre (multi-lignes supporté, les lignes contenant une URL deviennent cliquables)
  const lines = raw
    .split(/\r?\n/)
    .map((line) => normalizeItem(line))
    .filter(Boolean);

  return {
    raw,
    sourceType: 'Texte',
    title: lines[0]?.label?.slice(0, 60) || 'Texte QR',
    description: '',
    url: lines.find((item) => item.url)?.url || null,
    domain: '',
    thumbnail: null,
    items: lines.length > 0 ? lines : [{ label: raw, url: null }],
  };
}

/**
 * Enrichit une URL classique :
 * - si elle renvoie un JSON SmartQR, on charge sa vignette et sa liste de textes/liens ;
 * - sinon on tente une récupération légère d'aperçu OpenGraph (Microlink) avec repli silencieux.
 */
export async function enrichPayload(payload) {
  if (!payload.url || payload.sourceType !== 'URL') {
    return payload;
  }

  // Tentative de récupération JSON si l'URL pointe vers une API / fiche JSON
  if (payload.url.toLowerCase().endsWith('.json')) {
    try {
      const res = await fetch(payload.url, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object') {
          return normalizePayloadObject(data, payload.raw, 'URL JSON');
        }
      }
    } catch {
      // On garde la fiche URL standard si CORS ou hors-ligne
    }
  }

  // Tentative de vignette OpenGraph via API publique Microlink (timeout court)
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3500);
  try {
    const endpoint = `https://api.microlink.io/?url=${encodeURIComponent(payload.url)}`;
    const res = await fetch(endpoint, { signal: controller.signal });
    if (!res.ok) return payload;
    const json = await res.json();
    const meta = json?.data;
    if (!meta) return payload;

    return {
      ...payload,
      title: meta.title || payload.title,
      description: meta.description || payload.description,
      thumbnail: meta.image?.url || meta.logo?.url || payload.thumbnail,
    };
  } catch {
    return payload;
  } finally {
    clearTimeout(timeoutId);
  }
}

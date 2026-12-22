function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const EXTERNAL_ICON = `
  <svg class="ext-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </svg>
`;

/**
 * Construit le HTML de la vignette du lien web et de la liste des textes / liens.
 */
export function buildPayloadContentHtml(payload, { compact = false } = {}) {
  const parts = [];

  if (payload.url || payload.thumbnail || payload.title) {
    const hasThumbnail = Boolean(payload.thumbnail);
    const mediaHtml =
      !compact || hasThumbnail
        ? `<div class="thumb-media${hasThumbnail ? '' : ' thumb-media--empty'}">${
            hasThumbnail
              ? `<img src="${escapeHtml(payload.thumbnail)}" alt="${escapeHtml(payload.title)}" loading="lazy" />`
              : `<span class="thumb-media-fallback">${payload.url ? '🌐' : '📄'}</span>`
          }</div>`
        : '';

    const domainHtml =
      payload.domain && !(compact && payload.title === payload.domain)
        ? `<div class="thumb-domain">${escapeHtml(payload.domain)}</div>`
        : '';

    const descText =
      compact && payload.description && payload.description === payload.url
        ? ''
        : payload.description;
    const descHtml = descText
      ? `<p class="thumb-desc">${escapeHtml(descText)}</p>`
      : '';

    const inner = `
      ${mediaHtml}
      <div class="thumb-info">
        ${domainHtml}
        <h3 class="thumb-title">${escapeHtml(payload.title || 'Contenu QR')}</h3>
        ${descHtml}
      </div>
    `;

    if (payload.url) {
      parts.push(
        `<a class="thumb-card" href="${escapeHtml(payload.url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
      );
    } else {
      parts.push(`<div class="thumb-card">${inner}</div>`);
    }
  }

  if (Array.isArray(payload.items) && payload.items.length > 0) {
    const itemsHtml = payload.items
      .map((item) => {
        if (item.url) {
          return `
            <li>
              <a class="ar-item-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
                <span>${escapeHtml(item.label)}</span>
                ${EXTERNAL_ICON}
              </a>
            </li>
          `;
        }
        return `<li class="ar-item-text"><span>${escapeHtml(item.label)}</span></li>`;
      })
      .join('');
    parts.push(`<ul class="ar-items">${itemsHtml}</ul>`);
  }

  return parts.join('');
}

export function attachImageFallbacks(container) {
  container.querySelectorAll('.thumb-media img').forEach((img) => {
    img.addEventListener('error', () => {
      const parent = img.parentElement;
      if (parent) {
        parent.classList.add('thumb-media--empty');
        parent.innerHTML = '<span class="thumb-media-fallback">🌐</span>';
      }
    });
  });
}

import QRCode from 'qrcode';

export const SAMPLES = {
  cafe: JSON.stringify(
    {
      title: 'Café des Arts',
      url: 'https://developer.mozilla.org/fr/',
      thumbnail: 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?auto=format&fit=crop&w=640&q=80',
      description: 'Menu du jour et informations pratiques',
      items: [
        'Ouvert tous les jours : 8h00 – 20h00',
        'Wi-Fi invité : SmartCafe2026',
        { label: 'Consulter la carte en ligne', url: 'https://developer.mozilla.org/fr/docs/Web' },
        { label: 'Réserver une table', url: 'https://www.openstreetmap.org/' },
      ],
    },
    null,
    2
  ),
  museum: JSON.stringify(
    {
      title: 'Salle des Lanternes',
      url: 'https://fr.wikipedia.org/wiki/R%C3%A9alit%C3%A9_augment%C3%A9e',
      thumbnail: 'https://images.unsplash.com/photo-1565060169194-19fabf63012c?auto=format&fit=crop&w=640&q=80',
      description: 'Exposition permanente – Niveau 2',
      items: [
        'Œuvre datée de 1924, restaurée en 2023',
        'Audio-guide disponible sur le canal 4',
        { label: 'Fiche complète Wikipédia', url: 'https://fr.wikipedia.org/wiki/Code_QR' },
      ],
    },
    null,
    2
  ),
  url: 'https://developer.mozilla.org/fr/docs/Web/API/MediaDevices/getUserMedia',
};

export function setupSampleModal({ onSimulateScan }) {
  const modal = document.getElementById('test-modal');
  const openBtn = document.getElementById('btn-test-modal');
  const openFallbackBtn = document.getElementById('btn-open-demo-fallback');
  const closeBtn = document.getElementById('btn-close-modal');
  const canvas = document.getElementById('generated-qr-canvas');
  const textarea = document.getElementById('custom-payload');
  const statusEl = document.getElementById('payload-status');
  const simulateBtn = document.getElementById('btn-simulate-scan');

  async function renderQr(text) {
    const value = text.trim();
    if (!value) {
      statusEl.textContent = 'Saisissez un JSON ou une URL.';
      return;
    }

    // Minifie le JSON uniquement pour le QR code afin de réduire sa densité
    // (les espaces/sauts de ligne restent visibles dans la zone de texte).
    let encodedValue = value;
    if (value.startsWith('{') && value.endsWith('}')) {
      try {
        encodedValue = JSON.stringify(JSON.parse(value));
      } catch {
        // JSON en cours d'édition : on encode tel quel
      }
    }

    const ecl = encodedValue.length > 220 ? 'L' : 'M';
    try {
      await QRCode.toCanvas(canvas, encodedValue, {
        width: 240,
        margin: 2,
        errorCorrectionLevel: ecl,
      });
      const saved =
        encodedValue.length < value.length
          ? ` (compacté : ${encodedValue.length} car., EC=${ecl})`
          : ` (${encodedValue.length} caractères)`;
      statusEl.textContent = `QR code prêt${saved}.`;
    } catch {
      statusEl.textContent = 'Contenu trop long pour un QR code standard.';
    }
  }

  function openModal() {
    modal.hidden = false;
    if (!textarea.value.trim()) {
      textarea.value = SAMPLES.cafe;
    }
    renderQr(textarea.value);
  }

  function closeModal() {
    modal.hidden = true;
  }

  openBtn?.addEventListener('click', openModal);
  openFallbackBtn?.addEventListener('click', openModal);
  closeBtn?.addEventListener('click', closeModal);
  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeModal();
  });

  document.querySelectorAll('.sample-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const key = chip.getAttribute('data-sample');
      if (SAMPLES[key]) {
        textarea.value = SAMPLES[key];
        renderQr(textarea.value);
      }
    });
  });

  textarea.addEventListener('input', () => {
    renderQr(textarea.value);
  });

  simulateBtn.addEventListener('click', () => {
    const value = textarea.value.trim();
    if (!value) return;
    closeModal();
    onSimulateScan(value);
  });
}

/**
 * Gère le tracé du polygone AR autour du QR code détecté
 * et le placement fluide (LERP) de la carte AR juste à côté du QR code.
 */
export class ArOverlayRenderer {
  constructor(canvas, cardEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cardEl = cardEl;
    this.currentX = 24;
    this.currentY = 90;
    this.initialized = false;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  clear() {
    this.resize();
    this.ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }

  /**
   * Convertit les coordonnées issues de la vidéo (object-fit: cover)
   * vers les coordonnées réelles en pixels dans la fenêtre.
   */
  mapVideoPointToScreen(point, video) {
    const vw = video.videoWidth || 1;
    const vh = video.videoHeight || 1;
    const sw = window.innerWidth;
    const sh = window.innerHeight;

    const scale = Math.max(sw / vw, sh / vh);
    const renderedW = vw * scale;
    const renderedH = vh * scale;
    const offsetX = (renderedW - sw) / 2;
    const offsetY = (renderedH - sh) / 2;

    return {
      x: point.x * scale - offsetX,
      y: point.y * scale - offsetY,
    };
  }

  drawPolygon(corners, cardAnchor = null) {
    this.drawPolygons([{ corners, cardAnchor, index: null }]);
  }

  /**
   * Dessine simultanément les polygones AR autour d'un ou plusieurs QR codes,
   * avec pastille numérotée optionnelle pour relier chaque QR code à sa carte.
   */
  drawPolygons(items) {
    this.resize();
    const ctx = this.ctx;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    if (!Array.isArray(items) || items.length === 0) return;

    for (const item of items) {
      const { corners, cardAnchor = null, index = null } = item || {};
      if (!corners || corners.length !== 4) continue;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#38bdf8';
      ctx.shadowColor = 'rgba(56, 189, 248, 0.8)';
      ctx.shadowBlur = 14;
      ctx.stroke();

      if (cardAnchor) {
        const centerX = corners.reduce((sum, p) => sum + p.x, 0) / 4;
        const centerY = corners.reduce((sum, p) => sum + p.y, 0) / 4;
        ctx.setLineDash([6, 5]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.85)';
        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.lineTo(cardAnchor.x, cardAnchor.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.fillStyle = '#e0f2fe';
      for (const corner of corners) {
        ctx.beginPath();
        ctx.arc(corner.x, corner.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }

      if (index !== null && index !== undefined) {
        const centerX = corners.reduce((sum, p) => sum + p.x, 0) / 4;
        const centerY = corners.reduce((sum, p) => sum + p.y, 0) / 4;
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(centerX, centerY, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#06101f';
        ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(index), centerX, centerY + 0.5);
      }

      ctx.restore();
    }
  }

  /**
   * Positionne la carte AR à côté du QR code en évitant de sortir de l'écran.
   */
  positionCardNearCorners(corners) {
    if (!corners || corners.length !== 4) return null;

    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const margin = 14;
    const gap = 16;
    const topSafe = 74;
    const bottomSafe = 92;

    const minX = Math.min(...corners.map((p) => p.x));
    const maxX = Math.max(...corners.map((p) => p.x));
    const minY = Math.min(...corners.map((p) => p.y));
    const maxY = Math.max(...corners.map((p) => p.y));

    // Adapte la largeur de la carte AR à celle du QR code détecté (avec lissage LERP)
    const qrWidth = Math.max(
      Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y),
      Math.hypot(corners[2].x - corners[3].x, corners[2].y - corners[3].y),
      maxX - minX
    );
    const targetW = Math.max(72, Math.min(sw - margin * 2, qrWidth));
    const smooth = this.initialized ? 0.24 : 1;
    this.currentW = this.initialized && this.currentW ? this.currentW + (targetW - this.currentW) * smooth : targetW;
    const cardW = Math.round(this.currentW);
    this.cardEl.style.width = `${cardW}px`;

    const cardRect = this.cardEl.getBoundingClientRect();
    const cardH = Math.min(cardRect.height || 220, sh * 0.62);

    let targetX;
    let targetY;

    // Priorité : alignée juste en dessous ou au-dessus (même largeur que le QR code), sinon à droite/gauche
    if (sh - bottomSafe - maxY - gap >= cardH) {
      targetX = minX;
      targetY = maxY + gap;
    } else if (minY - topSafe - gap >= cardH) {
      targetX = minX;
      targetY = minY - gap - cardH;
    } else if (sw - maxX - gap - margin >= cardW) {
      targetX = maxX + gap;
      targetY = minY;
    } else if (minX - gap - margin >= cardW) {
      targetX = minX - gap - cardW;
      targetY = minY;
    } else {
      targetX = minX;
      targetY = maxY + gap;
    }

    targetX = Math.max(margin, Math.min(sw - cardW - margin, targetX));
    targetY = Math.max(topSafe, Math.min(sh - cardH - bottomSafe, targetY));

    this.currentX += (targetX - this.currentX) * smooth;
    this.currentY += (targetY - this.currentY) * smooth;
    this.initialized = true;

    this.cardEl.style.transform = `translate3d(${Math.round(this.currentX)}px, ${Math.round(this.currentY)}px, 0)`;

    return {
      x: this.currentX + cardW / 2,
      y: this.currentY >= maxY ? this.currentY : this.currentY + cardH,
    };
  }

  centerCard() {
    this.cardEl.style.width = '';
    this.currentW = null;
    const sw = window.innerWidth;
    const sh = window.innerHeight;
    const cardW = this.cardEl.getBoundingClientRect().width || Math.min(sw * 0.86, 310);
    const cardH = Math.min(this.cardEl.getBoundingClientRect().height || 260, sh * 0.62);
    const x = Math.max(14, Math.round((sw - cardW) / 2));
    const y = Math.max(82, Math.round((sh - cardH) / 2) - 18);
    this.currentX = x;
    this.currentY = y;
    this.initialized = true;
    this.cardEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }
}

/** Capture the actual body view and current reading, not just a text card. */
export class Screenshot {
  static async svgImage(svg) {
    const clone = svg.cloneNode(true);
    const originals = [svg, ...svg.querySelectorAll('*')];
    const copies = [clone, ...clone.querySelectorAll('*')];
    const properties = ['fill', 'stroke', 'fill-opacity', 'stroke-opacity', 'stroke-width',
      'opacity', 'filter', 'transform', 'transform-origin', 'stop-color', 'stop-opacity',
      'font-family', 'font-size', 'font-weight', 'visibility'];
    originals.forEach((element, i) => {
      const style = getComputedStyle(element);
      for (const property of properties) {
        const value = style.getPropertyValue(property).replace(/url\(["']?[^)"']*#([^"')]+)["']?\)/g, 'url(#$1)');
        copies[i].style.setProperty(property, value);
      }
      copies[i].style.animation = 'none';
      copies[i].style.transition = 'none';
    });
    const rect = svg.getBoundingClientRect();
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('width', rect.width); clone.setAttribute('height', rect.height);
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
      return image;
    } finally { URL.revokeObjectURL(url); }
  }

  static async drawBody(ctx, bodyRenderer, appRect) {
    if (bodyRenderer?.mode === '3d' && bodyRenderer.three) {
      // Render and copy in the same task; no persistent GPU drawing buffer needed.
      const source = bodyRenderer.three.captureCanvas();
      const r = source.getBoundingClientRect();
      ctx.drawImage(source, r.left - appRect.left, r.top - appRect.top, r.width, r.height);
    } else if (bodyRenderer?.svgElement) {
      const source = bodyRenderer.svgElement;
      const r = source.getBoundingClientRect();
      const image = await this.svgImage(source);
      ctx.drawImage(image, r.left - appRect.left, r.top - appRect.top, r.width, r.height);
    }
  }

  static async createCanvas(bodyRenderer) {
    const container = document.getElementById('app');
    if (!container) throw new Error('No visualization to capture');
    const rect = container.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(rect.width * scale); canvas.height = Math.round(rect.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#08080c';
    ctx.fillRect(0, 0, rect.width, rect.height);
    await this.drawBody(ctx, bodyRenderer, rect);

    for (const overlay of document.querySelectorAll('#bodyContainer canvas:not(.body-3d-canvas), #bodyContainer > svg')) {
      const r = overlay.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(overlay).display === 'none') continue;
      const source = overlay.tagName.toLowerCase() === 'svg' ? await this.svgImage(overlay) : overlay;
      ctx.drawImage(source, r.left - rect.left, r.top - rect.top, r.width, r.height);
    }
    for (const selector of ['#appTitle', '#freqNote', '.freq-value', '#freqRegion', '#sessionTimer']) {
      const element = document.querySelector(selector);
      if (!element || !element.textContent.trim()) continue;
      const style = getComputedStyle(element);
      const parent = getComputedStyle(element.parentElement);
      if (style.visibility === 'hidden' || style.display === 'none' || parent.visibility === 'hidden') continue;
      const r = element.getBoundingClientRect();
      ctx.fillStyle = style.color;
      ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(element.textContent.replace(/\s+/g, ' ').trim(), r.left - rect.left + r.width / 2, r.top - rect.top + r.height / 2);
    }
    ctx.fillStyle = getComputedStyle(document.body).color;
    ctx.globalAlpha = .45; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('sonolux.app · Sound into light', rect.width / 2, rect.height - 16);
    ctx.globalAlpha = 1;
    return canvas;
  }

  static async capture(bodyRenderer = window.resonanceApp?.bodyRenderer) {
    try {
      const canvas = await this.createCanvas(bodyRenderer);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Image export failed');
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = 'sonolux-' + Date.now() + '.png'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return true;
    } catch (error) { console.error('Screenshot failed:', error); return false; }
  }

  static async share() {
    if (!navigator.share) return this.capture();
    try { await navigator.share({ title: 'Sonolux', text: 'Sound into light', url: window.location.href }); }
    catch (error) { if (error?.name !== 'AbortError') return this.capture(); }
  }
}

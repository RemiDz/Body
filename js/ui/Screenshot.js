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

  static async drawBody(ctx, bodyRenderer, appRect, pixelRatio = 0) {
    if (bodyRenderer?.mode === '3d' && bodyRenderer.three) {
      // Render and copy in the same task; no persistent GPU drawing buffer needed.
      const source = bodyRenderer.three.captureCanvas(pixelRatio);
      const r = source.getBoundingClientRect();
      ctx.drawImage(source, r.left - appRect.left, r.top - appRect.top, r.width, r.height);
    } else if (bodyRenderer?.svgElement) {
      const source = bodyRenderer.svgElement;
      const r = source.getBoundingClientRect();
      const image = await this.svgImage(source);
      ctx.drawImage(image, r.left - appRect.left, r.top - appRect.top, r.width, r.height);
    }
  }

  static stageScale(stage, width, height, landscape, mode) {
    // The 2D labels extend to both edges of the SVG. Only the unlabelled
    // 3D view can bleed into the side margins of a portrait export.
    const widthFraction = landscape ? .58 : mode === '3d' ? 1.24 : .96;
    return Math.min(width * widthFraction / stage.width,
      height * (landscape ? .92 : .69) / stage.height);
  }

  static drawLake(ctx, image, width, height, landscape, light, base) {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (!image?.complete || !image.naturalWidth) return;

    // Use the responsive source already decoded by the page. Anchor the
    // waterline as the image is cropped to cover the exported composition.
    const cover = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * cover, h = image.naturalHeight * cover;
    const horizon = image.naturalWidth > image.naturalHeight ? .74 : .68;
    ctx.save();
    ctx.globalAlpha = light ? .24 : .74;
    ctx.drawImage(image, (width - w) / 2, (height - h) * horizon, w, h);
    ctx.globalAlpha = 1;
    // The exported title and pitch sit on the left in landscape, below the
    // body in portrait. Keep the sky and mountains visible around the body.
    const shade = landscape ? ctx.createLinearGradient(0, 0, width, 0)
      : ctx.createLinearGradient(0, height, 0, 0);
    shade.addColorStop(0, base);
    shade.addColorStop(landscape ? .4 : .16, base + '9c');
    shade.addColorStop(landscape ? .65 : .35, base + '00');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  static async createCanvas(bodyRenderer) {
    const app = document.getElementById('app');
    const stage = document.getElementById('bodyContainer')?.getBoundingClientRect();
    if (!app || !stage?.width || !stage.height) throw new Error('No visualization to capture');
    const { width, height } = app.getBoundingClientRect();
    const scale = Math.min(3, Math.max(2, window.devicePixelRatio || 1),
      Math.sqrt(8_000_000 / (width * height)), 4096 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // Freeze the reading and artwork before decoding any SVG. A note can
    // change or end while the browser is still composing the image.
    const theme = getComputedStyle(document.body);
    const token = name => theme.getPropertyValue('--' + name).trim();
    const text = selector => document.querySelector(selector)?.textContent.trim() || '';
    const display = document.getElementById('frequencyDisplay');
    const active = display?.classList.contains('has-pitch');
    const frequency = active ? text('.freq-number') + ' Hz' : '';
    const pitch = active ? text('#freqNote') + '  ·  ' + text('#freqRegion') : '';
    const timer = document.getElementById('sessionTimer');
    const duration = timer?.getAttribute('aria-hidden') === 'false' ? timer.textContent : '';
    const accent = active ? getComputedStyle(display.querySelector('.freq-number')).color : token('accent');
    const landscape = width / height > 1.2;
    const unit = Math.min(width, height);
    const cx = width * (landscape ? .68 : .5), cy = height * (landscape ? .5 : .44);
    const fit = this.stageScale(stage, width, height, landscape, bodyRenderer?.mode);

    // Use the live palette and body orientation, excluding the controls,
    // microphone status and any private filename from the shared image.
    this.drawLake(ctx, document.getElementById('lakeImage'), width, height, landscape,
      document.body.classList.contains('light-theme'), token('bg-deep'));

    ctx.save();
    ctx.translate(cx - stage.width * fit / 2, cy - stage.height * fit / 2);
    ctx.scale(fit, fit);
    ctx.beginPath();
    ctx.rect(0, 0, stage.width, stage.height);
    ctx.clip();
    const body = this.drawBody(ctx, bodyRenderer, stage, fit * scale);
    const layers = [];
    for (const overlay of document.querySelectorAll('#bodyContainer > canvas, #bodyContainer > svg')) {
      const r = overlay.getBoundingClientRect();
      const style = getComputedStyle(overlay);
      if (!r.width || !r.height || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
      const svg = overlay.tagName.toLowerCase() === 'svg';
      const source = svg ? this.svgImage(overlay)
        : typeof createImageBitmap === 'function' ? createImageBitmap(overlay) : overlay;
      // The serialized SVG already includes its computed opacity.
      layers.push({ source, r, depth: Number(style.zIndex) || 0, alpha: svg ? 1 : Number(style.opacity) });
    }
    const particles = [];
    for (const element of document.querySelectorAll('#particlesContainer .particle')) {
      const r = element.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const style = getComputedStyle(element);
      particles.push({ r, alpha: Number(style.opacity), color: style.backgroundColor });
    }
    layers.sort((a, b) => a.depth - b.depth);
    const [, ...images] = await Promise.all([body, ...layers.map(layer => layer.source)]);
    layers.forEach(({ r, alpha }, i) => {
      ctx.globalAlpha = alpha;
      ctx.drawImage(images[i], r.left - stage.left, r.top - stage.top, r.width, r.height);
      images[i].close?.();
    });
    for (const { r, alpha, color } of particles) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = ctx.shadowColor = color;
      ctx.shadowBlur = r.width * 2;
      ctx.beginPath();
      ctx.arc(r.left - stage.left + r.width / 2, r.top - stage.top + r.height / 2, r.width / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const labelX = width * (landscape ? .24 : .5);
    const labelWidth = width * (landscape ? .38 : .9);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = (value, fraction, size, color, font = 'font-body') => {
      ctx.fillStyle = color;
      ctx.font = `${size * unit}px ${token(font)}`;
      ctx.fillText(value, labelX, height * fraction, labelWidth);
    };
    label(text('#appTitle'), landscape ? .32 : .055, .061, token('text-bright'), 'font-display');
    label(frequency || 'Sound into light', landscape ? .48 : .835, .072, accent, 'font-display');
    if (pitch) label(pitch, landscape ? .57 : .9, .034, token('text-bright'));
    label('sonolux.app' + (duration ? '   ·   ' + duration : ''), landscape ? .7 : .962, .027, token('text-dim'));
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

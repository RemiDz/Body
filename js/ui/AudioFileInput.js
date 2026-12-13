/** Own the selected local file and release its object URL when it is replaced or closed. */
export class AudioFileInput {
  constructor() {
    this.audioElement = null;
    this.isPlaying = false;
    this.onFileReady = null;
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'audio/*';
    this.fileInput.style.display = 'none';
    this._change = event => this.handleFile(event);
    this.fileInput.addEventListener('change', this._change);
    document.body.appendChild(this.fileInput);
  }

  open() { this.fileInput?.click(); }

  handleFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    this.fileInput.value = '';
    this.playFile(file);
  }

  playFile(file) {
    this.stop();
    this.audioElement = new Audio(URL.createObjectURL(file));
    this.audioElement.preload = 'metadata';
    this.audioElement.loop = false;
    return this.onFileReady?.(this.audioElement, file.name);
  }

  release(audio = this.audioElement) {
    if (!audio || audio !== this.audioElement) return;
    this.audioElement = null;
    this.isPlaying = false;
    const url = audio.src;
    audio.pause();
    audio.removeAttribute?.('src');
    audio.load?.();
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  stop() { this.release(); }

  destroy() {
    this.stop();
    this.fileInput.removeEventListener('change', this._change);
    this.fileInput.remove();
    this.onFileReady = null;
  }
}

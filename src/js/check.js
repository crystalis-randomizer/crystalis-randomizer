import {buildCheckPermalink, readWatermark} from './watermark';

window.global = window;
const upload = document.getElementById('pick-file');
const dropzone = document.getElementById('dropzone');
const results = document.getElementById('results');
const copyBtn = document.getElementById('copy-query');

let lastQuery = '';

function handleFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.addEventListener('loadend', () => {
    const bytes = new Uint8Array(/** @type {!ArrayBuffer} */ (reader.result));
    const wm = readWatermark(bytes);
    document.getElementById('filename').textContent = file.name;
    document.getElementById('hash').textContent = wm.version;
    document.getElementById('seed').textContent = wm.seed;
    const badge = document.getElementById('format-badge');
    if (wm.format === 'v2') {
      const label = wm.name ? `${wm.name} [${wm.cfgHash}]` : `[${wm.cfgHash}]`;
      document.getElementById('flags').textContent = `${label} ${wm.cfg}`;
      if (badge) {
        badge.textContent = 'v2 config';
        badge.className = 'badge v2';
      }
    } else {
      document.getElementById('flags').textContent = wm.flags;
      if (badge) {
        badge.textContent = 'v1 legacy';
        badge.className = 'badge v1';
      }
    }
    document.getElementById('checksum').textContent = wm.crc;
    const {query, permalink, rerollLink} = buildCheckPermalink(wm);
    lastQuery = query;
    document.getElementById('query').textContent = query;
    const link = document.getElementById('permalink');
    link.href = permalink;
    link.textContent = permalink;
    const reroll = document.getElementById('reroll');
    if (reroll) {
      reroll.href = rerollLink;
      reroll.textContent = rerollLink;
    }
    const openPermalink = document.getElementById('open-permalink');
    if (openPermalink) openPermalink.href = permalink;
    const openReroll = document.getElementById('open-reroll');
    if (openReroll) openReroll.href = rerollLink;
    if (results) results.classList.add('visible');
  });
  reader.readAsArrayBuffer(file);
}

upload.addEventListener('change', () => {
  handleFile(upload.files[0]);
});

if (dropzone) {
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });
}

if (copyBtn) {
  copyBtn.addEventListener('click', async () => {
    if (!lastQuery) return;
    try {
      await navigator.clipboard.writeText(lastQuery);
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = 'Copy Query'; }, 1500);
    } catch {
      // Clipboard API unavailable
    }
  });
}

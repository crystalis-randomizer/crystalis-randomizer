import {buildCheckPermalink, readWatermark} from './watermark';

window.global = window;
const upload = document.getElementById('pick-file');

upload.addEventListener('change', () => {
  const file = upload.files[0];
  const reader = new FileReader();
  reader.addEventListener('loadend', () => {
    const bytes = new Uint8Array(/** @type {!ArrayBuffer} */ (reader.result));
    const wm = readWatermark(bytes);
    document.getElementById('filename').textContent = file.name;
    document.getElementById('hash').textContent = wm.version;
    document.getElementById('seed').textContent = wm.seed;
    if (wm.format === 'v2') {
      const label = wm.name ? `${wm.name} [${wm.cfgHash}]` : `[${wm.cfgHash}]`;
      document.getElementById('flags').textContent = `${label} ${wm.cfg}`;
    } else {
      document.getElementById('flags').textContent = wm.flags;
    }
    document.getElementById('checksum').textContent = wm.crc;
    const {query, permalink, rerollLink} = buildCheckPermalink(wm);
    document.getElementById('query').textContent = query;
    const link = document.getElementById('permalink');
    link.href = permalink;
    link.textContent = permalink;
    const reroll = document.getElementById('reroll');
    if (reroll) {
      reroll.href = rerollLink;
      reroll.textContent = rerollLink;
    }
  });
  reader.readAsArrayBuffer(file);
});

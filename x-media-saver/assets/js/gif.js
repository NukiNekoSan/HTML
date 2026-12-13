'use strict';

// GIF89a / 256色パレット。9ビットの範囲内でLZW辞書をリセットする。
function gifHeader(w, h) {
  const bytes = new Uint8Array(13 + 768 + 19);
  const view = new DataView(bytes.buffer);
  bytes.set([71, 73, 70, 56, 57, 97]);
  view.setUint16(6, w, true);
  view.setUint16(8, h, true);
  bytes.set([0xf7, 0, 0], 10);
  for (let i = 0; i < 256; i++) {
    bytes[13 + i * 3] = Math.round((i >>> 5) * 255 / 7);
    bytes[14 + i * 3] = Math.round(((i >>> 2) & 7) * 255 / 7);
    bytes[15 + i * 3] = (i & 3) * 85;
  }
  bytes.set([0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0], 781);
  return bytes;
}

// TypedArrayでメモリ使用量を抑え、連続する色をLZWで圧縮する。
function gifFrame(rgba, w, h, delay) {
  const pixels = w * h;
  if (!pixels || rgba.length !== pixels * 4) throw Error('フレームのサイズが不正です。');
  const compressed = new Uint8Array(Math.ceil((pixels + Math.ceil(pixels / 200) + 3) * 9 / 8));
  let used = 0, bits = 0, bitCount = 0;
  function write(value) {
    bits |= value << bitCount;
    bitCount += 9;
    while (bitCount >= 8) {
      compressed[used++] = bits & 255;
      bits >>>= 8;
      bitCount -= 8;
    }
  }
  function color(i) {
    const p = i * 4;
    return (rgba[p] & 224) | ((rgba[p + 1] & 224) >>> 3) | (rgba[p + 2] >>> 6);
  }
  const dictionary = new Map();
  let next = 258;
  write(256);
  let prefix = color(0);
  for (let i = 1; i < pixels; i++) {
    const suffix = color(i);
    const key = (prefix << 8) | suffix;
    const known = dictionary.get(key);
    if (known !== undefined) {
      prefix = known;
      continue;
    }
    write(prefix);
    if (next < 458) {
      dictionary.set(key, next++);
    } else {
      // デコーダーも9ビットのままであることを保証する。
      write(256);
      dictionary.clear();
      next = 258;
    }
    prefix = suffix;
  }
  write(prefix);
  write(257);
  if (bitCount) compressed[used++] = bits & 255;
  const result = new Uint8Array(19 + used + Math.ceil(used / 255) + 1);
  const d = Math.max(1, Math.min(65535, Math.round(delay)));
  result.set([0x21, 0xf9, 4, 4, d & 255, d >>> 8, 0, 0,
    0x2c, 0, 0, 0, 0, w & 255, w >>> 8, h & 255, h >>> 8, 0, 8]);
  let pos = 19;
  for (let i = 0; i < used; i += 255) {
    const n = Math.min(255, used - i);
    result[pos++] = n;
    result.set(compressed.subarray(i, i + n), pos);
    pos += n;
  }
  result[pos] = 0;
  return result;
}

// 画像ブロック、カラーテーブル、サブブロック、終端を検査する。
// LZWの内容そのものの完全な検証ではないため、ブラウザーのデコードも併用する。
async function validateGif(blob, expectedFrames) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let p = 0, frames = 0;
  const invalid = () => { throw Error('GIFデータが不完全または破損しています。'); };
  const need = n => { if (p + n > b.length) invalid(); };
  const skip = n => { need(n); p += n; };
  const byte = () => { need(1); return b[p++]; };
  const word = () => { const lo = byte(); return lo | (byte() << 8); };
  const blocks = () => {
    let size = 0;
    for (;;) {
      const n = byte();
      if (!n) return size;
      skip(n);
      size += n;
    }
  };
  need(13);
  if (!/^GIF8[79]a$/.test(String.fromCharCode(...b.subarray(0, 6)))) invalid();
  p = 6;
  const w = word(), h = word(), packed = byte();
  if (!w || !h) invalid();
  skip(2);
  const globalPalette = Boolean(packed & 128);
  if (globalPalette) skip(3 * (2 << (packed & 7)));
  while (p < b.length) {
    const tag = byte();
    if (tag === 0x3b) {
      if (!frames || (expectedFrames != null && (frames !== expectedFrames || p !== b.length))) invalid();
      return frames;
    }
    if (tag === 0x21) {
      byte();
      blocks();
      continue;
    }
    if (tag !== 0x2c) invalid();
    const x = word(), y = word(), fw = word(), fh = word(), flags = byte();
    if (!fw || !fh || x + fw > w || y + fh > h) invalid();
    if (flags & 128) skip(3 * (2 << (flags & 7)));
    else if (!globalPalette) invalid();
    const minCodeSize = byte();
    if (minCodeSize < 2 || minCodeSize > 8 || !blocks()) invalid();
    frames++;
  }
  invalid();
}

// 保存前にブラウザーで少なくとも最初のフレームを読めることを確認する。
async function checkGifPreview(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await waitEvent(img, 'load', () => { img.src = url; }, 30000);
    if (!img.naturalWidth || !img.naturalHeight) throw Error('GIFを表示できません。');
  } finally {
    img.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function waitEvent(target, event, action, timeout = 20000) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      target.removeEventListener(event, done);
      target.removeEventListener('error', fail);
    };
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(Error('メディアの読み込みに失敗しました。')); };
    target.addEventListener(event, done, { once: true });
    target.addEventListener('error', fail, { once: true });
    timer = setTimeout(() => {
      cleanup(); reject(Error('メディアの読み込みがタイムアウトしました。'));
    }, timeout);
    try { action(); } catch (e) { cleanup(); reject(e); }
  });
}

async function convertGif(url, maxSize, fps, progress = () => {}) {
  if (!Number.isFinite(maxSize) || maxSize < 1 || maxSize > 480 ||
      !Number.isFinite(fps) || fps < 1 || fps > 10) throw Error('GIF設定が不正です。');
  const video = el('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  if (!url.startsWith('blob:')) video.crossOrigin = 'anonymous';
  Object.assign(video.style, {
    position: 'fixed', left: '-10000px', width: '1px', height: '1px'
  });
  document.body.append(video);
  try {
    await waitEvent(video, 'loadeddata', () => { video.src = url; video.load(); });
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth || !video.videoHeight) {
      throw Error('動画の情報を取得できません。');
    }
    const scale = Math.min(1, maxSize / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = el('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('Canvasを利用できません。');
    const duration = Math.min(15, video.duration);
    const frames = Math.max(1, Math.ceil(duration * fps));
    const parts = [gifHeader(w, h)];
    for (let i = 0; i < frames; i++) {
      const t = Math.min(i / fps, Math.max(0, video.duration - 0.001));
      if (video.seeking || Math.abs(video.currentTime - t) > 0.001) {
        await waitEvent(video, 'seeked', () => { video.currentTime = t; });
      }
      if (video.readyState < 2) await waitEvent(video, 'loadeddata', () => {});
      ctx.drawImage(video, 0, 0, w, h);
      // 累積時刻の丸めでフレーム間隔の誤差を小さくする。
      const delay = Math.max(1, Math.round(Math.min((i + 1) / fps, duration) * 100) - Math.round(i / fps * 100));
      parts.push(gifFrame(ctx.getImageData(0, 0, w, h).data, w, h, delay));
      progress((i + 1) / frames);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    parts.push(Uint8Array.of(0x3b));
    const blob = new Blob(parts, { type: 'image/gif' });
    parts.length = 0;
    await validateGif(blob, frames);
    await checkGifPreview(blob);
    return blob;
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

'use strict';

// GIF89a: 256色の固定パレットと9ビットLZWコードを使う簡易エンコーダ。
// 辞書が9ビットを超える前にクリアするため、実装は単純だが容量は大きめ。
function gifHeader(w, h) {
  const out = [71, 73, 70, 56, 57, 97, w & 255, w >> 8, h & 255, h >> 8, 0xf7, 0, 0];

  for (let i = 0; i < 256; i++) {
    out.push(
      Math.round((i >> 5) * 255 / 7),
      Math.round(((i >> 2) & 7) * 255 / 7),
      Math.round((i & 3) * 255 / 3)
    );
  }

  out.push(0x21, 0xff, 11, ...Array.from('NETSCAPE2.0', c => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  return Uint8Array.from(out);
}

function gifFrame(rgba, w, h, delay) {
  const bytes = [];
  let bits = 0;
  let count = 0;

  function code(c) {
    bits |= c << count;
    count += 9;

    while (count >= 8) {
      bytes.push(bits & 255);
      bits >>>= 8;
      count -= 8;
    }
  }

  code(256);

  for (let p = 0, i = 0; p < rgba.length; p += 4, i++) {
    if (i && i % 200 === 0) code(256);
    code((rgba[p] & 224) | ((rgba[p + 1] & 224) >> 3) | (rgba[p + 2] >> 6));
  }

  code(257);
  if (count) bytes.push(bits & 255);

  const out = [
    0x21, 0xf9, 4, 4, delay & 255, delay >> 8, 0, 0,
    0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 8
  ];

  for (let p = 0; p < bytes.length; p += 255) {
    const chunk = bytes.slice(p, p + 255);
    out.push(chunk.length, ...chunk);
  }

  out.push(0);
  return Uint8Array.from(out);
}

function waitEvent(target, event, action, timeout = 20000) {
  return new Promise((resolve, reject) => {
    let timer;

    const clean = () => {
      clearTimeout(timer);
      target.removeEventListener(event, ok);
      target.removeEventListener('error', fail);
    };

    const ok = () => {
      clean();
      resolve();
    };

    const fail = () => {
      clean();
      reject(Error('動画の読み込みに失敗しました。'));
    };

    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', fail, { once: true });
    timer = setTimeout(fail, timeout);

    try {
      action();
    } catch (e) {
      clean();
      reject(e);
    }
  });
}

async function convertGif(url, maxSize, fps, progress) {
  const video = el('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  if (!url.startsWith('blob:')) video.crossOrigin = 'anonymous';

  // iOSでもデコードを開始しやすいよう、画面外に一時配置する。
  Object.assign(video.style, {
    position: 'fixed',
    left: '-10000px',
    width: '1px',
    height: '1px'
  });
  document.body.append(video);

  try {
    await waitEvent(video, 'loadeddata', () => {
      video.src = url;
      video.load();
    });

    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) {
      throw Error('動画の長さを取得できません。');
    }

    const scale = Math.min(1, maxSize / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = el('canvas');
    canvas.width = w;
    canvas.height = h;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('Canvasが利用できません。');

    const duration = Math.min(15, video.duration);
    const frames = Math.max(1, Math.ceil(duration * fps));
    const parts = [gifHeader(w, h)];

    for (let i = 0; i < frames; i++) {
      const t = Math.min(i / fps, Math.max(0, video.duration - .001));

      if (Math.abs(video.currentTime - t) > .001) {
        await waitEvent(video, 'seeked', () => video.currentTime = t);
      }

      ctx.drawImage(video, 0, 0, w, h);
      const delay = Math.max(1, Math.round(Math.min(1 / fps, duration - i / fps) * 100));
      parts.push(gifFrame(ctx.getImageData(0, 0, w, h).data, w, h, delay));
      progress((i + 1) / frames);
      await new Promise(r => setTimeout(r, 0));
    }

    parts.push(Uint8Array.of(0x3b));
    return new Blob(parts, { type: 'image/gif' });
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
  }
}

'use strict';

function saveBlob(blob, name) {
  if (!(blob instanceof Blob) || !blob.size) throw Error('保存するファイルが空です。');
  const url = URL.createObjectURL(blob);
  const a = el('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  try {
    a.click();
  } finally {
    a.remove();
    // ダウンロード処理中にBlob URLが失効しないように余裕を持たせる。
    setTimeout(() => URL.revokeObjectURL(url), 300000);
  }
}

async function getBlob(url, expected) {
  const response = await timedFetch(url);
  if (!response.ok || response.type === 'opaque') {
    throw Error('メディアを取得できませんでした（HTTP ' + response.status + '）。');
  }
  let rangeTotal = null;
  // Rangeレスポンスが全体を含まない場合は保存しない。
  if (response.status === 206) {
    const range = response.headers.get('content-range')?.match(/^bytes 0-(\d+)\/(\d+)$/i);
    if (!range || Number(range[1]) + 1 !== Number(range[2])) {
      throw Error('ファイルの一部しか取得できませんでした。');
    }
    rangeTotal = Number(range[2]);
  }
  const max = 150 * 1024 * 1024;
  const lengthHeader = response.headers.get('content-length');
  const size = lengthHeader === null ? null : Number(lengthHeader);
  if (size > max) throw Error('150MBを超えるファイルです。');
  const reader = response.body?.getReader();
  if (!reader) throw Error('このブラウザーでは直接保存を利用できません。');
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        throw Error('150MBを超えるファイルです。');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!total || (rangeTotal !== null && total !== rangeTotal)) {
    throw Error('ファイルが空、または取得が途中で終了しました。');
  }
  // HTTP圧縮ではContent-Lengthが展開前の長さの場合がある。
  const encoding = response.headers.get('content-encoding');
  if (size !== null && Number.isFinite(size) && size >= 0 &&
      (!encoding || encoding === 'identity') && response.type !== 'cors' && total !== size) {
    throw Error('ダウンロードが途中で終了しました。');
  }
  const blob = new Blob(chunks, { type: expected === 'gif' ? 'image/gif' : 'video/mp4' });
  chunks.length = 0;
  if (expected === 'gif') {
    await validateGif(blob);
    await checkGifPreview(blob);
  } else {
    await validateMp4(blob);
    await checkMp4Preview(blob);
  }
  return blob;
}

// MP4のトップレベルボックスを検査。大きな動画全体の複製は避ける。
async function validateMp4(blob) {
  let pos = 0;
  const types = new Set();
  const invalid = () => { throw Error('MP4の構造が不完全です。元の動画を再取得してください。'); };
  while (pos < blob.size) {
    if (blob.size - pos < 8) invalid();
    const view = new DataView(await blob.slice(pos, pos + 16).arrayBuffer());
    let size = view.getUint32(0), headerSize = 8;
    const type = String.fromCharCode(...new Uint8Array(view.buffer, 4, 4));
    if (size === 1) {
      if (view.byteLength < 16) invalid();
      const big = view.getBigUint64(8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
      size = Number(big); headerSize = 16;
    } else if (size === 0) {
      size = blob.size - pos;
    }
    if (size < headerSize || size > blob.size - pos) invalid();
    if (type === 'ftyp' && size < headerSize + 8) invalid();
    if ((type === 'moov' || type === 'mdat') && size === headerSize) invalid();
    types.add(type);
    pos += size;
  }
  if (!types.has('ftyp') || !types.has('moov') || !types.has('mdat')) invalid();
}

// ブラウザーが実際に動画の最初のフレームをデコードできるか確認。
async function checkMp4Preview(blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await waitEvent(video, 'loadeddata', () => { video.src = url; video.load(); }, 30000);
    if (!video.videoWidth || !video.videoHeight) throw Error('映像情報を読み込めません。');
  } catch (error) {
    throw Error('MP4を再生できません。データの破損、またはブラウザー非対応の形式です。');
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
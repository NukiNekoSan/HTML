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
  // Rangeレスポンスが全体を含まない場合は保存しない。
  if (response.status === 206) {
    const range = response.headers.get('content-range')?.match(/^bytes 0-(\d+)\/(\d+)$/i);
    if (!range || Number(range[1]) + 1 !== Number(range[2])) {
      throw Error('ファイルの一部しか取得できませんでした。');
    }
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
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (String.fromCharCode(...header).slice(4, 8) !== 'ftyp') {
      throw Error('取得したデータはMP4ではありません。');
    }
  }
  return blob;
}

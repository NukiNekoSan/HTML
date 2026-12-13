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

// ヘッダー取得だけでなく、本文の受信完了までタイムアウトを有効にする。
async function getBlob(url, expected, report = () => {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);
  const max = 150 * 1024 * 1024;
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store'
    });
    if (![200, 206].includes(response.status) || response.type === 'opaque') {
      throw Error('メディアを取得できませんでした（HTTP ' + response.status + '）。');
    }
    const contentType = response.headers.get('content-type') || '';
    if (/^(text\/|application\/(?:json|xml|problem\+json))/i.test(contentType)) {
      throw Error('動画ではなくエラー文書が返されました。');
    }
    let rangeTotal = null;
    if (response.status === 206) {
      const range = response.headers.get('content-range')?.match(/^bytes 0-(\d+)\/(\d+)$/i);
      if (!range || Number(range[1]) + 1 !== Number(range[2])) {
        throw Error('ファイルの一部しか取得できませんでした。');
      }
      rangeTotal = Number(range[2]);
    }
    const length = response.headers.get('content-length');
    const size = length === null ? null : Number(length);
    if (size > max || rangeTotal > max) throw Error('150MBを超えるファイルです。');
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
        report(`取得中… ${(total / 1048576).toFixed(2)} MB`);
      }
    } finally {
      reader.releaseLock();
    }
    if (!total || (rangeTotal !== null && total !== rangeTotal)) {
      throw Error('ファイルが空、または取得が途中で終了しました。');
    }
    const encoding = response.headers.get('content-encoding');
    // CORSではContent-Encodingが非公開の場合があるため、圧縮の有無を断定しない。
    if (size !== null && Number.isFinite(size) && size >= 0 &&
        (encoding === 'identity' || (!encoding && (response.type !== 'cors' || expected === 'mp4'))) && total !== size) {
      throw Error('ダウンロードが途中で終了しました。');
    }
    const blob = new Blob(chunks, { type: expected === 'gif' ? 'image/gif' : 'video/mp4' });
    report('ファイルの整合性を確認中…');
    if (expected === 'gif') {
      await validateGif(blob);
      await checkGifPreview(blob);
    } else {
      await validateMp4(blob);
      await checkMp4Preview(blob);
    }
    return blob;
  } catch (e) {
    if (e.name === 'AbortError') throw Error('受信がタイムアウトしました。再取得してください。');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ISO BMFFのボックス境界と、通常MP4のサンプルが参照する実データを検査する。
// XのGIFもMP4で配信されるため、再エンコードせず元バイト列を保存する。
async function validateMp4(blob) {
  const invalid = () => { throw Error('MP4の構造または映像データが不完全です。再取得してください。'); };
  async function boxes(start, end) {
    const result = [];
    while (start < end) {
      if (end - start < 8 || result.length > 100000) invalid();
      const view = new DataView(await blob.slice(start, Math.min(start + 16, end)).arrayBuffer());
      let size = view.getUint32(0), header = 8;
      const type = String.fromCharCode(...new Uint8Array(view.buffer, 4, 4));
      if (size === 1) {
        if (view.byteLength < 16) invalid();
        const big = view.getBigUint64(8);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
        size = Number(big); header = 16;
      } else if (size === 0) size = end - start;
      if (type === 'uuid') header += 16;
      if (size < header || size > end - start) invalid();
      result.push({type, start: start + header, end: start + size});
      start += size;
    }
    return result;
  }
  const top = await boxes(0, blob.size);
  const ftyp = top.find(b => b.type === 'ftyp');
  const moov = top.find(b => b.type === 'moov');
  const data = top.filter(b => b.type === 'mdat' && b.end > b.start);
  if (!ftyp || ftyp.end - ftyp.start < 8 || !moov || !data.length) invalid();
  const inside = (start, end) => data.some(b => start >= b.start && end <= b.end);
  const find = (list, type) => list.find(b => b.type === type);
  const children = b => b ? boxes(b.start, b.end) : invalid();
  const read = async b => {
    if (!b || b.end - b.start > 32 * 1024 * 1024) invalid();
    return new DataView(await blob.slice(b.start, b.end).arrayBuffer());
  };
  const u32 = (v, p) => { if (p + 4 > v.byteLength) invalid(); return v.getUint32(p); };
  const movie = await children(moov);
  const tracks = movie.filter(b => b.type === 'trak');
  if (!tracks.length) invalid();
  // fragmented MP4はここではボックス境界と再生検査を使用する。
  if (top.some(b => b.type === 'moof')) return;
  let totalSamples = 0;
  for (const track of tracks) {
    const mdia = await children(find(await children(track), 'mdia'));
    const minf = await children(find(mdia, 'minf'));
    const table = await children(find(minf, 'stbl'));
    const offsets = find(table, 'stco') || find(table, 'co64');
    const stsc = await read(find(table, 'stsc'));
    const sizes = find(table, 'stsz') || find(table, 'stz2');
    const sz = await read(sizes);
    const off = await read(offsets);
    const count = u32(off, 4), entries = u32(stsc, 4), samples = u32(sz, 8);
    const stride = offsets.type === 'co64' ? 8 : 4;
    if (count > 2000000 || samples > 10000000 || entries > count ||
        8 + count * stride > off.byteLength || 8 + entries * 12 > stsc.byteLength) invalid();
    const fixed = sizes.type === 'stsz' ? u32(sz, 4) : 0;
    const bits = sizes.type === 'stz2' ? (u32(sz, 4) & 255) : 32;
    if (![4, 8, 16, 32].includes(bits) || (sizes.type === 'stz2' && bits === 32) ||
        (!fixed && 12 + Math.ceil(samples * bits / 8) > sz.byteLength)) invalid();
    if (!samples && !count) continue;
    if (!entries || !count || u32(stsc, 8) !== 1) invalid();
    for (let j = 0; j < entries; j++) {
      const first = u32(stsc, 8 + j * 12);
      if (first < 1 || first > count || !u32(stsc, 12 + j * 12) ||
          (j && first <= u32(stsc, 8 + (j-1)*12))) invalid();
    }
    let sample = 0, entry = 0;
    for (let i = 0; i < count; i++) {
      while (entry + 1 < entries && u32(stsc, 8 + (entry + 1) * 12) <= i + 1) entry++;
      const n = u32(stsc, 12 + entry * 12);
      if (sample + n > samples) invalid();
      let bytes = fixed * n;
      if (!fixed) for (let j = 0; j < n; j++) {
        const k = sample + j;
        bytes += bits === 32 ? u32(sz, 12 + k * 4) : bits === 16 ? sz.getUint16(12 + k * 2) :
          bits === 8 ? sz.getUint8(12 + k) : (sz.getUint8(12 + (k >> 1)) >> (k % 2 ? 0 : 4)) & 15;
      }
      const p = 8 + i * stride;
      const start = stride === 8 ? Number(off.getBigUint64(p)) : u32(off, p);
      if (!Number.isSafeInteger(start) || !inside(start, start + bytes)) invalid();
      sample += n;
    }
    if (sample !== samples) invalid();
    totalSamples += samples;
  }
  if (!totalSamples) invalid();
}

// ブラウザーが実際に動画の最初のフレームをデコードできるか確認。
async function checkMp4Preview(blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  Object.assign(video.style, {position: 'fixed', left: '-10000px', width: '1px', height: '1px'});
  document.body.append(video);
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
    video.remove();
  }
}

// ZIP (無圧縮、UTF-8、CRC-32)。MP4の中身を変更せずに別の保存経路を提供する。
const crcTable = Uint32Array.from({length: 256}, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
async function packMedia(blob, name) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const filename = new TextEncoder().encode(name.replace(/[\\/\x00-\x1f]/g, '_'));
  if (!data.length || data.length > 150 * 1024 * 1024 || filename.length > 65535) throw Error('ZIPに格納できないサイズです。');
  const crc = crc32(data);
  const local = new Uint8Array(30 + filename.length);
  const central = new Uint8Array(46 + filename.length);
  const end = new Uint8Array(22);
  const l = new DataView(local.buffer), c = new DataView(central.buffer), e = new DataView(end.buffer);
  const w16 = (v, p, n) => v.setUint16(p, n, true);
  const w32 = (v, p, n) => v.setUint32(p, n, true);
  w32(l, 0, 0x04034b50); w16(l, 4, 20); w16(l, 6, 0x800);
  w16(l, 12, 0x21); w32(l, 14, crc); w32(l, 18, data.length); w32(l, 22, data.length);
  w16(l, 26, filename.length); local.set(filename, 30);
  w32(c, 0, 0x02014b50); w16(c, 4, 20); w16(c, 6, 20); w16(c, 8, 0x800);
  w16(c, 14, 0x21); w32(c, 16, crc); w32(c, 20, data.length); w32(c, 24, data.length);
  w16(c, 28, filename.length); central.set(filename, 46);
  w32(e, 0, 0x06054b50); w16(e, 8, 1); w16(e, 10, 1);
  w32(e, 12, central.length); w32(e, 16, local.length + data.length);
  return new Blob([local, data, central, end], {type: 'application/zip'});
}

// OSのファイル選択機能を使える場合、Blob URLを介さず保存する。
async function writeMediaFile(prepared) {
  const ext = prepared.name.endsWith('.gif') ? 'gif' : 'mp4';
  const handle = await window.showSaveFilePicker({
    suggestedName: prepared.name,
    types: [{description: ext.toUpperCase(), accept: {[prepared.blob.type]: ['.' + ext]}}]
  });
  const writer = await handle.createWritable();
  try { await writer.write(prepared.blob); await writer.close(); }
  catch (error) { try { await writer.abort(); } catch {} throw error; }
  const saved = await handle.getFile();
  if (saved.size !== prepared.blob.size || await blobCRC(saved) !== prepared.crc) {
    throw Error('保存後のファイルが元データと一致しません。');
  }
}
async function blobCRC(blob) {
  return crc32(new Uint8Array(await blob.arrayBuffer()));
}

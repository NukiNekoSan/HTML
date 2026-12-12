'use strict';

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a');

  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function getBlob(url, expected) {
  const response = await timedFetch(url);
  const size = Number(response.headers.get('content-length'));
  const max = 150 * 1024 * 1024;

  if (size > max) {
    throw Error('150MBを超えるファイルです。直接開いて保存してください。');
  }

  const reader = response.body?.getReader();
  if (!reader) throw Error('このブラウザでは直接保存を利用できません。');

  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    total += value.length;

    if (total > max) {
      await reader.cancel();
      throw Error('150MBを超えるファイルです。');
    }

    chunks.push(value);
  }

  const blob = new Blob(chunks, {
    type: expected === 'gif' ? 'image/gif' : 'video/mp4'
  });
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const ascii = String.fromCharCode(...header);

  if (expected === 'gif' ? !/^GIF8[79]a/.test(ascii) : ascii.slice(4, 8) !== 'ftyp') {
    throw Error('取得したデータは指定形式のファイルではありません。');
  }

  return blob;
}

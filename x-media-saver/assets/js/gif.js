'use strict';

// 元解像度のGIF89a。各フレームに独自のカラーテーブルを持たせる。
function gifHeader(w, h) {
  const bytes = new Uint8Array(13 + 19);
  const view = new DataView(bytes.buffer);
  bytes.set([71, 73, 70, 56, 57, 97]);
  view.setUint16(6, w, true);
  view.setUint16(8, h, true);
  bytes.set([0x70, 0, 0], 10);
  bytes.set([0x21, 0xff, 11, ...new TextEncoder().encode('NETSCAPE2.0'), 3, 1, 0, 0, 0], 13);
  return bytes;
}

// 重み付きmedian cut。色を5bitのヒストグラムにまとめ、頻度に応じて分割する。
function gifPalette(rgba) {
  const count = new Uint32Array(32768);
  const sums = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)];
  const key = (p) => ((rgba[p] >>> 3) << 10) | ((rgba[p+1] >>> 3) << 5) | (rgba[p+2] >>> 3);
  for (let p = 0; p < rgba.length; p += 4) {
    const k = key(p); count[k]++;
    for (let c = 0; c < 3; c++) sums[c][k] += rgba[p+c];
  }
  const occupied = [];
  for (let k = 0; k < count.length; k++) if (count[k]) occupied.push(k);
  const component = (k, c) => (k >>> (10 - c*5)) & 31;
  function box(keys) {
    const min = [31,31,31], max = [0,0,0];
    let weight = 0;
    for (const k of keys) {
      weight += count[k];
      for (let c=0;c<3;c++) {
        const v=component(k,c); min[c]=Math.min(min[c],v); max[c]=Math.max(max[c],v);
      }
    }
    const ranges = max.map((v,c)=>v-min[c]);
    let axis=0;
    for (let c=1;c<3;c++) if (ranges[c]>ranges[axis]) axis=c;
    return {keys, weight, axis, score: keys.length>1 ? weight*ranges[axis]**2 : 0};
  }
  const boxes=[box(occupied)];
  while(boxes.length<256) {
    let best=0;
    for(let i=1;i<boxes.length;i++) if(boxes[i].score>boxes[best].score) best=i;
    const b=boxes[best]; if(!b.score) break;
    b.keys.sort((a,z)=>component(a,b.axis)-component(z,b.axis));
    let n=0, weight=0;
    while(n<b.keys.length-1 && weight<b.weight/2) weight+=count[b.keys[n++]];
    n=Math.max(1,n);
    boxes.splice(best,1,box(b.keys.slice(0,n)),box(b.keys.slice(n)));
  }
  const palette=new Uint8Array(768), mapping=new Uint8Array(32768);
  boxes.forEach((b,i)=>{
    const total=[0,0,0];
    for(const k of b.keys) for(let c=0;c<3;c++) total[c]+=sums[c][k];
    for(let c=0;c<3;c++) palette[i*3+c]=Math.round(total[c]/b.weight);
  });
  // 各色の最も近いパレット色を求める（画素単位ではなく色ビン単位）。
  for(const k of occupied) {
    const r=sums[0][k]/count[k],g=sums[1][k]/count[k],b=sums[2][k]/count[k];
    let best=0, distance=Infinity;
    for(let i=0;i<boxes.length;i++) {
      const dr=r-palette[i*3],dg=g-palette[i*3+1],db=b-palette[i*3+2];
      const d=dr*dr+dg*dg+db*db;
      if(d<distance) {distance=d;best=i;if(!d) break;}
    }
    mapping[k]=best;
  }
  const indices=new Uint8Array(rgba.length/4);
  for(let i=0;i<indices.length;i++) indices[i]=mapping[key(i*4)];
  return {palette,indices};
}

// GIF標準の9～12bit LZW。辞書満杯時にクリアし、データ量を抑える。
function gifFrame(rgba, w, h, delay) {
  const pixels=w*h;
  if (!pixels || rgba.length!==pixels*4) throw Error('フレームのサイズが不正です。');
  const {palette,indices}=gifPalette(rgba);
  const compressed=new Uint8Array(Math.ceil((pixels+Math.ceil(pixels/3800)+4)*12/8));
  let used=0,bits=0,bitCount=0,width=9,next=258;
  const dictionary=new Map();
  function write(value) {
    bits|=value<<bitCount; bitCount+=width;
    while(bitCount>=8) {compressed[used++]=bits&255;bits>>>=8;bitCount-=8;}
    if(width<12 && next===(1<<width)) width++;
  }
  write(256);
  let prefix=indices[0];
  for(let i=1;i<pixels;i++) {
    const suffix=indices[i],key=(prefix<<8)|suffix,known=dictionary.get(key);
    if(known!==undefined) {prefix=known;continue;}
    write(prefix);
    if(next<4096) dictionary.set(key,next++);
    else {write(256);dictionary.clear();next=258;width=9;}
    prefix=suffix;
  }
  write(prefix);write(257);
  if(bitCount) compressed[used++]=bits&255;
  const result=new Uint8Array(19+768+used+Math.ceil(used/255)+1);
  const d=Math.max(1,Math.min(65535,Math.round(delay)));
  result.set([0x21,0xf9,4,4,d&255,d>>>8,0,0,0x2c,0,0,0,0,w&255,w>>>8,h&255,h>>>8,0x87]);
  result.set(palette,18);result[786]=8;
  let pos=787;
  for(let i=0;i<used;i+=255) {
    const n=Math.min(255,used-i);result[pos++]=n;result.set(compressed.subarray(i,i+n),pos);pos+=n;
  }
  result[pos]=0;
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
  // 旧UIとの互換性のため引数は残す。変換は元解像度・30fps固定。
  fps = 30;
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
    const w = video.videoWidth, h = video.videoHeight;
    if (w > 65535 || h > 65535 || w * h > 16777216) throw Error('元解像度が大きすぎて安全にGIFへ変換できません。MP4保存をご利用ください。');
    const canvas = el('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw Error('Canvasを利用できません。');
    const duration = video.duration;
    const frames = Math.max(1, Math.ceil(duration * fps));
    const parts = [gifHeader(w, h)];
    let bytes = parts[0].length;
    for (let i = 0; i < frames; i++) {
      const t = Math.min(i / fps, Math.max(0, video.duration - 0.001));
      if (video.seeking || Math.abs(video.currentTime - t) > 0.001) {
        await waitEvent(video, 'seeked', () => { video.currentTime = t; });
      }
      if (video.readyState < 2) await waitEvent(video, 'loadeddata', () => {});
      ctx.drawImage(video, 0, 0, w, h);
      // 累積時刻の丸めでフレーム間隔の誤差を小さくする。
      const delay = Math.max(1, Math.round(Math.min((i + 1) / fps, duration) * 100) - Math.round(i / fps * 100));
      const frame = gifFrame(ctx.getImageData(0, 0, w, h).data, w, h, delay);
      bytes += frame.length;
      if (bytes > 128 * 1024 * 1024) throw Error('GIFが128MBを超えました。破損防止のため変換を中止しました。MP4保存をご利用ください。');
      parts.push(frame);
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
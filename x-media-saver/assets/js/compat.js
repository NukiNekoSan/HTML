'use strict';

// Xの通常MP4向け互換性補正。映像サンプルとファイル内オフセットは変更しない。
// 対象外の構造は無理に書き換えず元データを返す。
async function normalizeXMp4(blob) {
  await validateMp4(blob);
  // 補正対象のブランドだけ全体を読み込む。大きいファイルは元データを維持する。
  const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (head.length < 12 || String.fromCharCode(...head.slice(4, 8)) !== 'ftyp' ||
      !['iso5','iso6'].includes(String.fromCharCode(...head.slice(8, 12))) ||
      (platform.ios && blob.size > 32 * 1048576)) return blob;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const v = new DataView(bytes.buffer);
  const str = (p,n=4) => String.fromCharCode(...bytes.subarray(p,p+n));
  const write = (p,s) => { for(let i=0;i<s.length;i++) bytes[p+i]=s.charCodeAt(i); };
  const u = p => v.getUint32(p);
  function boxes(a,z) {
    const out=[];
    while(a<z) {
      if(z-a<8) throw Error('box');
      let n=u(a); if(n===0) n=z-a;
      if(n<8 || n>z-a) throw Error('unsupported box');
      out.push({type:str(a+4),p:a+8,z:a+n}); a+=n;
    }
    return out;
  }
  const children = b => boxes(b.p,b.z);
  const one = (list,type) => { const a=list.filter(b=>b.type===type); if(a.length!==1) throw Error('unsupported '+type); return a[0]; };
  const scale = (p,f,signed=false) => {
    const n=(signed?v.getInt32(p):u(p))*f;
    if(!Number.isSafeInteger(n)||n>(signed?2147483647:4294967295)||n<(signed?-2147483648:0)) throw Error('duration overflow');
    if(signed)v.setInt32(p,n);else v.setUint32(p,n);
  };
  try {
    const top=boxes(0,bytes.length), ft=one(top,'ftyp');
    if(!['iso5','iso6'].includes(str(ft.p)) || ft.z-ft.p<16 || top.some(b=>b.type==='moof')) return blob;
    const moov=children(one(top,'moov'));
    if(moov.some(b=>b.type==='mvex')) return blob;
    const tr=children(one(moov,'trak')); // 対象は単一AVC映像トラックのみ
    const mdia=children(one(tr,'mdia'));
    const h=one(mdia,'hdlr'); if(h.z-h.p<12||str(h.p+8)!=='vide') return blob;
    const stbl=children(one(children(one(mdia,'minf')),'stbl'));
    const sd=one(stbl,'stsd'); if(sd.z-sd.p<16||u(sd.p+4)!==1||str(sd.p+12)!=='avc1') return blob;
    const mv=one(moov,'mvhd'), tk=one(tr,'tkhd'), md=one(mdia,'mdhd');
    for(const [b,n] of [[mv,20],[tk,24],[md,20]]) if(b.z-b.p<n||bytes[b.p]!==0) return blob;
    const movieScale=u(mv.p+12), mediaScale=u(md.p+12);
    if(!movieScale||!mediaScale) return blob;
    const mf=movieScale<1000?Math.ceil(1000/movieScale):1;
    const vf=mediaScale<10000?Math.ceil(10000/mediaScale):1;
    scale(mv.p+12,mf); scale(mv.p+16,mf); scale(tk.p+20,mf);
    scale(md.p+12,vf); scale(md.p+16,vf);
    for(const b of stbl.filter(b=>['stts','ctts'].includes(b.type))) {
      if(b.z-b.p<8||bytes[b.p]> (b.type==='ctts'?1:0)) throw Error('time table');
      const n=u(b.p+4); if(8+n*8!==b.z-b.p) throw Error('time table length');
      for(let i=0;i<n;i++) scale(b.p+12+i*8,vf,b.type==='ctts'&&bytes[b.p]===1);
      // FullBoxの予約フラグは0。バージョン（符号の扱い）は維持する。
      bytes.fill(0,b.p+1,b.p+4);
    }
    for(const ed of tr.filter(b=>b.type==='edts')) {
      const e=one(children(ed),'elst'); if(e.z-e.p<8||bytes[e.p]!==0) throw Error('edit version');
      const n=u(e.p+4); if(8+n*12!==e.z-e.p) throw Error('edit table');
      for(let i=0;i<n;i++) { const p=e.p+8+i*12; scale(p,mf); if(v.getInt32(p+4)!==-1) scale(p+4,vf,true); }
    }
    write(ft.p,'mp42'); write(ft.p+8,'isom'); write(ft.p+12,'mp41');
    const result=new Blob([bytes],{type:'video/mp4'});
    await validateMp4(result);
    return result;
  } catch(e) { console.warn('MP4互換補正対象外:',e.message); return blob; }
}

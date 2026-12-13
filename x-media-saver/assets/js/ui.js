'use strict';

function renderMedia(parent, media, name, local = false) {
  const card = el('section', '', 'panel');
  const originalGif = media.type === 'filegif';
  card.append(el('h2', originalGif || media.type === 'gif' ? 'GIF' : '動画'));

  const select = el('select');
  select.setAttribute('aria-label', '画質');

  media.variants.forEach((v, i) => {
    const option = el('option', v.width && v.height
      ? `${v.width} × ${v.height}`
      : i === 0 ? '元の画質' : `画質 ${i + 1}`);
    option.value = String(i);
    select.append(option);
  });

  if (!local) card.append(select);
  const current = () => media.variants[Number(select.value || 0)].url;
  const preview = el(originalGif ? 'img' : 'video');

  if (!originalGif) {
    preview.controls = true;
    preview.playsInline = true;
    preview.preload = 'metadata';
  } else {
    preview.alt = 'GIFプレビュー';
  }

  preview.src = current();
  card.append(preview);

  const actions = el('div', '', 'row');
  const info = el('p', '', 'status muted');
  info.setAttribute('role', 'status');

  const save = el('button', originalGif ? 'GIFを保存' : 'MP4を保存');
  const direct = openLink(current(), '直接開く');

  if (!local) {
    // 直接URLはブラウザー自身の動画保存を使う（Blob URLを経由しない）。
    direct.textContent = originalGif ? '元のGIFを開く' : '元MP4を直接開く（標準保存）';
    actions.append(direct, save);
    const hint = el('p', originalGif ? '直接開いた画像を長押しして保存できます。' :
      'MP4が破損する場合は、Chromeなどの通常ブラウザーで「元MP4を直接開く」を選び、動画メニューのダウンロードから保存してください。', 'muted');
    card.append(hint);
    let prepared = null;
    const zip = el('button', 'ZIPで保存（中身はMP4）', 'secondary');
    const share = el('button', '共有・別の方法で保存', 'secondary');
    const picker = el('button', '保存先を選んで保存', 'secondary');
    const verify = el('input');
    verify.type = 'file';
    verify.accept = originalGif ? '.gif,image/gif' : '.mp4,video/mp4';
    const verifyLabel = el('label', '保存したファイルを選択して照合');
    verifyLabel.append(verify);
    actions.append(zip, share, picker);
    function resetPrepared() {
      prepared = null;
      save.textContent = originalGif ? 'GIFを保存' : 'MP4を取得・検査';
      zip.hidden = share.hidden = picker.hidden = verifyLabel.hidden = true;
      verify.value = '';
      zip.disabled = false;
    }
    resetPrepared();
    select.addEventListener('change', () => { resetPrepared(); info.textContent = ''; });
    save.onclick = async () => {
      const ext = originalGif ? 'gif' : 'mp4';
      const source = current();
      if (prepared && prepared.source === source) {
        try {
          saveBlob(prepared.blob, prepared.name);
          info.textContent = '保存を開始しました。下のファイル照合で、端末に保存されたデータを確認できます。';
        } catch (e) { info.textContent = '保存できませんでした: ' + e.message; }
        return;
      }
      save.disabled = select.disabled = true;
      info.textContent = '取得中…';
      try {
        const original = await getBlob(source, ext, message => info.textContent = message);
        let blob = original;
        if (!originalGif) {
          info.textContent = 'MP4の互換性を補正中…';
          const normalized = await normalizeXMp4(original);
          if (normalized !== original) {
            try { await checkMp4Preview(normalized); blob = normalized; }
            catch (e) { console.warn('補正後の再生検査失敗:', e); }
          }
        }
        const filename = `${name}${blob !== original ? "_compat" : ""}.${ext}`;
        const crc = await blobCRC(blob);
        // ZIPも事前生成し、次のタップから同期的に保存を開始する。
        let archive = null;
        if (!originalGif) {
          info.textContent = '破損対策用ZIPを準備中…';
          try { archive = await packMedia(blob, filename); } catch (e) { console.warn('ZIP:', e); }
        }
        prepared = { blob, source, name: filename, crc, archive };
        save.textContent = `${ext.toUpperCase()}を端末に保存`;
        zip.hidden = !archive;
        picker.hidden = typeof window.showSaveFilePicker !== 'function';
        verifyLabel.hidden = false;
        try {
          const file = new File([blob], filename, { type: blob.type });
          share.hidden = !(navigator.share && navigator.canShare?.({ files: [file] }));
        } catch { share.hidden = true; }
        info.textContent = `${blob !== original ? "互換性補正・" : ""}検査完了（${blob.size.toLocaleString()} バイト、CRC32 ${crc.toString(16).padStart(8, '0')}）。${archive ? '通常保存で破損する場合はZIPで保存し、解凍してください。' : '保存ボタンを押してください。'}`;
      } catch (e) {
        resetPrepared();
        info.textContent = '取得・検査に失敗しました: ' + e.message + '\n「元ファイルを直接開く」からブラウザー標準の保存をお試しください。';
      } finally { save.disabled = select.disabled = false; }
    };
    zip.onclick = () => {
      if (!prepared?.archive) return;
      try {
        saveBlob(prepared.archive, prepared.name.replace(/\.mp4$/i, '.zip'));
        info.textContent = 'ZIPの保存を開始しました。ファイルアプリで解凍し、中のMP4を開いてください。';
      } catch (e) { info.textContent = 'ZIPを保存できませんでした: ' + e.message; }
    };
    picker.onclick = async () => {
      if (!prepared) return;
      try { await writeMediaFile(prepared); info.textContent = '保存後のサイズとCRC32が一致しました。'; }
      catch (e) { if (e.name !== 'AbortError') info.textContent = '保存先を選ぶ方法は利用できません: ' + e.message; }
    };
    share.onclick = async () => {
      if (!prepared) return;
      try { await navigator.share({ files: [new File([prepared.blob], prepared.name, { type: prepared.blob.type })] }); }
      catch (e) { if (e.name !== 'AbortError') info.textContent = '共有できませんでした: ' + e.message; }
    };
    verify.onchange = async () => {
      const file = verify.files[0], expected = prepared;
      if (!file || !expected) return;
      try {
        const same = file.size === expected.blob.size && await blobCRC(file) === expected.crc;
        if (prepared !== expected) return;
        info.textContent = same ? '保存ファイルのサイズとCRC32が保存前データと一致しました。' :
          `保存ファイルが保存前データと異なります（保存: ${file.size} バイト / 元: ${expected.blob.size} バイト）。直接保存またはZIPをお試しください。`;
      } catch (e) { info.textContent = '照合できませんでした: ' + e.message; }
    };
    card.append(actions, verifyLabel);
  }

  select.onchange = () => {
    preview.src = current();
    direct.href = current();
  };

  if (local) card.append(actions);
  // MP4用の画質選択にかかわらずGIFは最上位の素材で変換する。
  if (!originalGif) addConverter(card, () => media.variants[0].url, name, info);
  card.append(info);
  parent.append(card);
}

function addConverter(card, highestQuality, name, info) {
  const button = el('button', '高画質GIFを作成（50fps）');
  button.style.width = '100%';
  const progress = el('progress');
  progress.hidden = true;
  progress.max = 1;
  const actions = el('div', '', 'row');
  const save = el('button', 'GIFを端末に保存');
  const zip = el('button', 'ZIPで保存（中身はGIF）', 'secondary');
  actions.hidden = true;
  actions.append(save, zip);
  let prepared = null;

  card.append(
    el('h3', 'GIF変換（固定設定）'),
    el('p', '最高取得画質・元解像度・50fps固定・各フレーム最大256色・全編・音声なし。元映像が50fps未満の場合は同じ画像を繰り返します。128MBを超える場合は変換を中止します。', 'muted'),
    button, progress, actions
  );

  button.onclick = async () => {
    prepared = null;
    actions.hidden = true;
    button.disabled = true;
    progress.hidden = false;
    progress.value = 0;
    info.textContent = '最高取得画質の素材からGIFに変換中…';
    try {
      const gif = await convertGif(highestQuality(), p => {
        progress.value = p;
        info.textContent = `GIF変換中… ${Math.round(p * 100)}%`;
      });
      prepared = gif;
      actions.hidden = false;
      info.textContent = `GIF作成・検査完了（${(gif.size / 1048576).toFixed(2)} MB）。保存ボタンを押してください。`;
    } catch (e) {
      info.textContent = 'GIF変換に失敗しました。必要に応じて元動画を端末に保存し、端末内の動画から変換してください。\n' + e.message;
    } finally {
      button.disabled = false;
      progress.hidden = true;
    }
  };
  save.onclick = () => {
    if (!prepared) return;
    try { saveBlob(prepared, `${name}.gif`); info.textContent = 'GIFの保存を開始しました。'; }
    catch (e) { info.textContent = 'GIF保存に失敗しました: ' + e.message; }
  };
  // ZIPの生成と保存は別タップに分け、ブラウザーのユーザー操作制限に対応する。
  let archive = null, archivedGif = null;
  zip.onclick = async () => {
    const gif = prepared;
    if (!gif) return;
    if (archive && archivedGif === gif) {
      try { saveBlob(archive, `${name}_gif.zip`); info.textContent = 'ZIP保存を開始しました。解凍してGIFを開いてください。'; }
      catch (e) { info.textContent = 'ZIP保存に失敗しました: ' + e.message; }
      return;
    }
    zip.disabled = button.disabled = true;
    try {
      archive = await packMedia(gif, `${name}.gif`);
      archivedGif = gif;
      zip.textContent = '準備完了：ZIPを端末に保存';
      info.textContent = 'ZIPの準備完了。もう一度ZIPボタンを押してください。';
    } catch (e) { info.textContent = 'ZIP作成に失敗しました: ' + e.message; }
    finally { zip.disabled = button.disabled = false; }
  };
  button.addEventListener('click', () => {
    archive = archivedGif = null;
    zip.textContent = 'ZIPで保存（中身はGIF）';
  });
}

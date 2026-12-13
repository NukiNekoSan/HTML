'use strict';

// 投稿のGIFも動画として扱い、MP4だけを保存する。
function renderMedia(parent, media, name) {
  const card = el('section', '', 'panel');
  card.append(el('h2', media.type === 'gif' ? 'GIF（MP4保存）' : '動画'));
  const select = el('select');
  select.setAttribute('aria-label', '画質');
  media.variants.forEach((v, i) => {
    const option = el('option', v.width && v.height
      ? `${v.width} × ${v.height}${i === 0 ? '（最高取得画質）' : ''}`
      : i === 0 ? '最高取得画質' : `画質 ${i + 1}`);
    option.value = String(i);
    select.append(option);
  });
  card.append(select);
  const current = () => media.variants[Number(select.value || 0)].url;
  const preview = el('video');
  preview.controls = true;
  preview.playsInline = true;
  preview.setAttribute('playsinline', '');
  preview.setAttribute('webkit-playsinline', '');
  preview.preload = 'metadata';
  preview.src = current();
  card.append(preview);

  const actions = el('div', '', 'row');
  const info = el('p', '', 'status muted');
  info.setAttribute('role', 'status');
  info.setAttribute('aria-live', 'polite');
  const save = el('button', 'MP4を取得・検査');
  const direct = openLink(current(), '元MP4を直接開く');
  const share = el('button', platform.ios ? '共有・写真に保存' : 'MP4を共有');
  const picker = el('button', '保存先を選んで保存', 'secondary');
  const verify = el('input');
  verify.type = 'file';
  verify.accept = '.mp4,video/mp4';
  const verifyLabel = el('label', '保存したMP4を選択して照合');
  verifyLabel.append(verify);
  actions.append(save, share, picker, direct);
  card.append(el('p', `取得上限：${platform.maxBytes / 1048576}MB。直接開く方法は補正・整合性検査を経由しません。`, 'muted'), actions, verifyLabel, info);
  let prepared = null, previewUrl = null, disposed = false;
  const releasePreview = () => {
    preview.pause(); preview.removeAttribute('src'); preview.load();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  };
  card.dispose = () => { disposed = true; prepared = null; releasePreview(); };
  function resetPrepared() {
    prepared = null;
    releasePreview();
    save.textContent = 'MP4を取得・検査';
    share.hidden = picker.hidden = verifyLabel.hidden = true;
    verify.value = '';
  }
  resetPrepared();
  preview.src = current();
  select.onchange = () => {
    resetPrepared();
    info.textContent = '';
    preview.src = direct.href = current();
  };
  // 取得と共有は必ず別のユーザー操作にする（iOSの操作権限を保持）。
  save.onclick = async () => {
    const source = current();
    if (prepared && prepared.source === source) {
      try {
        saveBlob(prepared.blob, prepared.name);
        info.textContent = platform.ios ? 'ダウンロードを開始しました。Safariのダウンロード一覧、またはファイルアプリを確認してください。写真へ保存するには共有ボタンを使用します。' : 'ダウンロードを開始しました。保存後はファイル照合で確認できます。';
      } catch (e) { info.textContent = '保存できませんでした: ' + e.message; }
      return;
    }
    save.disabled = select.disabled = true;
    info.textContent = '取得中…';
    releasePreview();
    try {
      const original = await getBlob(source, message => info.textContent = message);
      if (disposed) return;
      info.textContent = 'MP4の互換性を補正中…';
      const normalized = await normalizeXMp4(original);
      let blob = normalized;
      let playback = false;
      // iOSではユーザー操作前のフレーム読み込みが止まることがあるため、
      // 構造検査後は表示中のプレーヤーから手動確認できるようにする。
      if (!platform.ios) {
        try { await checkMp4Preview(blob); playback = true; }
        catch (error) {
          if (blob === original) throw error;
          blob = original;
          await checkMp4Preview(blob); playback = true;
        }
      }
      const filename = `${name}${blob !== original ? '_compat' : ''}.mp4`;
      const crc = await blobCRC(blob);
      if (disposed) return;
      const file = new File([blob], filename, { type: 'video/mp4' });
      prepared = { blob, source, name: filename, crc, file };
      previewUrl = URL.createObjectURL(blob);
      preview.src = previewUrl;
      save.textContent = platform.ios ? 'ファイルにMP4保存' : 'MP4を端末に保存';
      picker.hidden = typeof window.showSaveFilePicker !== 'function';
      verifyLabel.hidden = false;
      share.hidden = !canShareFile(file);
      info.textContent = `${blob !== original ? '互換性補正・' : ''}構造検査完了（${(blob.size/1048576).toFixed(2)} MB、CRC32 ${crc.toString(16).padStart(8, '0')}）。${playback ? '先頭フレーム再生確認済み。' : '上の再生ボタンで動画を確認してください。'}${platform.ios && !share.hidden ? '「共有・写真に保存」または「ファイルにMP4保存」を押してください。' : '保存ボタンを押してください。'}`;
    } catch (e) {
      if (disposed) return;
      resetPrepared(); preview.src = source;
      info.textContent = '取得・検査に失敗しました: ' + e.message + '\n「元MP4を直接開く」から標準の保存をお試しください。';
    } finally { save.disabled = select.disabled = false; }
  };
  preview.addEventListener('error', () => {
    if (prepared) info.textContent = '検査済みMP4をこのブラウザーで再生できません。元MP4の直接保存もお試しください。';
  });
  picker.onclick = async () => {
    if (!prepared) return;
    try { await writeMediaFile(prepared); info.textContent = '保存後のサイズとCRC32が一致しました。'; }
    catch (e) { if (e.name !== 'AbortError') info.textContent = '保存先を選ぶ方法は利用できません: ' + e.message; }
  };
  share.onclick = async () => {
    if (!prepared) return;
    try {
      await navigator.share({ files: [prepared.file] });
      info.textContent = '共有操作が終了しました。選択した保存先を確認してください。';
    } catch (e) {
      if (e.name !== 'AbortError') info.textContent = '共有できませんでした。ファイルにMP4保存、または元MP4を直接開く方法をお試しください。';
    }
  };
  verify.onchange = async () => {
    const file = verify.files[0], expected = prepared;
    if (!file || !expected) return;
    try {
      const same = file.size === expected.blob.size && await blobCRC(file) === expected.crc;
      if (prepared !== expected) return;
      info.textContent = same ? '保存ファイルのサイズとCRC32が保存前データと一致しました。' : '保存ファイルが元データと異なります。別の保存方法をお試しください。';
    } catch (e) { info.textContent = '照合できませんでした: ' + e.message; }
  };
  parent.append(card);
}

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
      : i === 0 ? '元の画質' : `画質 ${i + 1}`);
    option.value = String(i);
    select.append(option);
  });
  card.append(select);
  const current = () => media.variants[Number(select.value || 0)].url;
  const preview = el('video');
  preview.controls = true;
  preview.playsInline = true;
  preview.preload = 'metadata';
  preview.src = current();
  card.append(preview);

  const actions = el('div', '', 'row');
  const info = el('p', '', 'status muted');
  info.setAttribute('role', 'status');
  const save = el('button', 'MP4を取得・検査');
  const direct = openLink(current(), '元MP4を直接開く（標準保存）');
  const share = el('button', 'MP4を共有', 'secondary');
  const picker = el('button', '保存先を選んで保存', 'secondary');
  const verify = el('input');
  verify.type = 'file';
  verify.accept = '.mp4,video/mp4';
  const verifyLabel = el('label', '保存したMP4を選択して照合');
  verifyLabel.append(verify);
  actions.append(save, direct, share, picker);
  card.append(el('p', '互換性補正を試みたMP4を保存できます。通常保存できない場合は、元MP4を直接開き、ブラウザーの動画メニューから保存してください。直接保存では補正されません。', 'muted'), actions, verifyLabel, info);

  let prepared = null;
  function resetPrepared() {
    prepared = null;
    save.textContent = 'MP4を取得・検査';
    share.hidden = picker.hidden = verifyLabel.hidden = true;
    verify.value = '';
  }
  resetPrepared();
  select.onchange = () => {
    resetPrepared();
    info.textContent = '';
    preview.src = direct.href = current();
  };
  // 取得・検査と実際の保存を別タップにし、ユーザー操作制限に対応する。
  save.onclick = async () => {
    const source = current();
    if (prepared && prepared.source === source) {
      try {
        saveBlob(prepared.blob, prepared.name);
        info.textContent = 'MP4の保存を開始しました。保存後は下のファイル照合で確認できます。';
      } catch (e) { info.textContent = '保存できませんでした: ' + e.message; }
      return;
    }
    save.disabled = select.disabled = true;
    info.textContent = '取得中…';
    try {
      const original = await getBlob(source, message => info.textContent = message);
      let blob = original;
      info.textContent = 'MP4の互換性を補正中…';
      const normalized = await normalizeXMp4(original);
      if (normalized !== original) {
        try { await checkMp4Preview(normalized); blob = normalized; }
        catch (e) { console.warn('補正後の再生検査失敗:', e); }
      }
      const filename = `${name}${blob !== original ? '_compat' : ''}.mp4`;
      const crc = await blobCRC(blob);
      prepared = { blob, source, name: filename, crc };
      save.textContent = 'MP4を端末に保存';
      picker.hidden = typeof window.showSaveFilePicker !== 'function';
      verifyLabel.hidden = false;
      try {
        const file = new File([blob], filename, { type: 'video/mp4' });
        share.hidden = !(navigator.share && navigator.canShare?.({ files: [file] }));
      } catch { share.hidden = true; }
      info.textContent = `${blob !== original ? '互換性補正・' : ''}検査完了（${blob.size.toLocaleString()} バイト、CRC32 ${crc.toString(16).padStart(8, '0')}）。保存ボタンを押してください。`;
    } catch (e) {
      resetPrepared();
      info.textContent = '取得・検査に失敗しました: ' + e.message + '\n「元MP4を直接開く」からブラウザー標準の保存をお試しください。';
    } finally { save.disabled = select.disabled = false; }
  };
  picker.onclick = async () => {
    if (!prepared) return;
    try { await writeMediaFile(prepared); info.textContent = '保存後のサイズとCRC32が一致しました。'; }
    catch (e) { if (e.name !== 'AbortError') info.textContent = '保存先を選ぶ方法は利用できません: ' + e.message; }
  };
  share.onclick = async () => {
    if (!prepared) return;
    try { await navigator.share({ files: [new File([prepared.blob], prepared.name, { type: 'video/mp4' })] }); }
    catch (e) { if (e.name !== 'AbortError') info.textContent = '共有できませんでした: ' + e.message; }
  };
  verify.onchange = async () => {
    const file = verify.files[0], expected = prepared;
    if (!file || !expected) return;
    try {
      const same = file.size === expected.blob.size && await blobCRC(file) === expected.crc;
      if (prepared !== expected) return;
      info.textContent = same ? '保存ファイルのサイズとCRC32が保存前データと一致しました。' :
        `保存ファイルが保存前データと異なります（保存: ${file.size} バイト / 元: ${expected.blob.size} バイト）。別のMP4保存方法をお試しください。`;
    } catch (e) { info.textContent = '照合できませんでした: ' + e.message; }
  };
  parent.append(card);
}

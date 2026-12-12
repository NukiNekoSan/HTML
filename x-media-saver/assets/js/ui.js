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
    actions.append(save, direct);

    save.onclick = async () => {
      save.disabled = true;
      info.textContent = '取得中…';
      const ext = originalGif ? 'gif' : 'mp4';

      try {
        saveBlob(await getBlob(current(), ext), `${name}.${ext}`);
        info.textContent = '保存処理を開始しました。';
      } catch {
        info.textContent = '直接保存が制限されています。「直接開く」からプレーヤーのメニュー、または長押しで保存してください。';
      } finally {
        save.disabled = false;
      }
    };
  }

  select.onchange = () => {
    preview.src = current();
    direct.href = current();
  };

  card.append(actions);
  if (!originalGif) addConverter(card, current, name, info);
  card.append(info);
  parent.append(card);
}

function addConverter(card, current, name, info) {
  const label = el('label', 'GIF変換設定（音声なし）');
  const row = el('div', '', 'row');
  const width = el('select');
  width.setAttribute('aria-label', 'GIF最大辺');

  [240, 320, 480].forEach(n => {
    const o = el('option', `${n}px`);
    o.value = n;
    width.append(o);
  });
  width.value = '320';

  const fps = el('select');
  fps.setAttribute('aria-label', 'フレームレート');

  [5, 8, 10].forEach(n => {
    const o = el('option', `${n} fps`);
    o.value = n;
    fps.append(o);
  });
  fps.value = '8';

  row.append(width, fps);

  const button = el('button', 'GIFに変換して保存');
  button.style.width = '100%';

  const progress = el('progress');
  progress.hidden = true;
  progress.max = 1;
  progress.value = 0;

  card.append(
    label,
    row,
    el('p', '最大15秒。長い動画は先頭15秒を変換します。', 'muted'),
    button,
    progress
  );

  button.onclick = async () => {
    button.disabled = true;
    progress.hidden = false;
    progress.value = 0;
    info.textContent = 'GIFに変換中…';

    try {
      const gif = await convertGif(
        current(),
        Number(width.value),
        Number(fps.value),
        p => progress.value = p
      );

      saveBlob(gif, `${name}.gif`);
      info.textContent = 'GIFの保存処理を開始しました。';
    } catch (e) {
      info.textContent = 'GIF変換に失敗しました。動画を直接開いて保存し、端末内の動画から変換してください。\n' + e.message;
    } finally {
      button.disabled = false;
      progress.hidden = true;
    }
  };
}

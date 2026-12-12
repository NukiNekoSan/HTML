'use strict';

$('paste').onclick = async () => {
  try {
    $('url').value = await navigator.clipboard.readText();
  } catch {
    status('入力欄を長押しして貼り付けてください。');
    $('url').focus();
  }
};

$('clear').onclick = () => {
  $('url').value = '';
  $('results').replaceChildren();
  status('');
  $('url').focus();
};

$('searchForm').onsubmit = async event => {
  event.preventDefault();
  $('search').disabled = true;
  $('clear').disabled = true;
  $('results').replaceChildren();
  status('取得中…');

  try {
    const input = parseInput($('url').value);

    if (input.direct) {
      renderMedia($('results'), {
        type: /\.gif$/i.test(new URL(input.direct).pathname) ? 'filegif' : 'video',
        variants: [{ url: input.direct }]
      }, 'x_media');
    } else {
      const { media, source } = await resolvePost(input.id, message => status(message));
      media.forEach((m, i) => renderMedia($('results'), m, `x_${input.id}_${i + 1}`));
      status(`取得完了（${source}）。保存形式を選んでください。`);
      return;
    }

    status('取得完了。保存形式を選んでください。');
  } catch (e) {
    status('取得できませんでした。\n' + e.message + '\nURLや公開状態を確認してください。', true);

    try {
      const input = parseInput($('url').value);

      if (input.id) {
        const panel = el('section', '', 'panel');
        panel.append(
          el('h2', '取得できない場合'),
          el('p', 'APIの通信が制限される場合は、元の投稿またはAPIの応答を直接確認できます。MP4の直接URLが確認できた場合は入力欄に貼り付けてください。', 'muted')
        );

        const links = el('div', '', 'row');
        links.append(
          openLink(`https://x.com/i/status/${input.id}`, '元の投稿'),
          openLink(`https://api.fxtwitter.com/2/status/${input.id}`, 'API応答を確認')
        );
        panel.append(links);
        $('results').append(panel);
      }
    } catch {}
  } finally {
    $('search').disabled = false;
    $('clear').disabled = false;
  }
};

let localUrl;

$('localFile').onchange = () => {
  const file = $('localFile').files[0];
  $('localResult').replaceChildren();

  if (localUrl) URL.revokeObjectURL(localUrl);
  localUrl = null;
  if (!file) return;

  localUrl = URL.createObjectURL(file);
  renderMedia($('localResult'), {
    type: 'video',
    variants: [{ url: localUrl }]
  }, file.name.replace(/\.[^.]+$/, ''), true);
};

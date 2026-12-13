'use strict';
// iPadOSのデスクトップ向けUAも判別。機能の利用可否は個別に検査する。
const platform = (() => {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  return { ios, android: /Android/i.test(ua), maxBytes: (ios ? 64 : 150) * 1048576 };
})();
function initPlatform() {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  document.getElementById('deviceInfo').textContent = platform.ios
    ? 'iPhone / iPad：取得後に共有ボタンを押し、「ビデオを保存」（表示される場合）または「ファイルに保存」を選択します。大容量動画は元MP4を直接開いて保存してください。'
    : 'Android / PC：取得後にMP4保存ボタンを押します。対応端末では共有や保存先の選択も利用できます。';
  const guide = document.getElementById('installInfo');
  if (location.protocol === 'file:') {
    guide.textContent = 'ローカルHTMLでは通信・共有・アプリ化が制限されます。全ファイルをHTTPSのWebサーバーに配置してください。';
  } else if (standalone) {
    guide.textContent = 'ホーム画面から起動しています。動画保存がうまくいかないときは通常のブラウザーで開いてください。';
  } else {
    guide.textContent = platform.ios ? 'Safariの共有メニューから「ホーム画面に追加」を選択してください。' : 'ブラウザーのメニューから「ホーム画面に追加」または「アプリをインストール」を選択できます。';
  }
  const button = document.getElementById('install');
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    button.hidden = false;
    button.onclick = async () => { button.hidden = true; try { await event.prompt(); } catch {} };
  });
  if ('serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch(e => console.warn('PWA:', e));
  }
}
function canShareFile(file) {
  try { return !!(navigator.share && navigator.canShare && navigator.canShare({files:[file]})); }
  catch { return false; }
}

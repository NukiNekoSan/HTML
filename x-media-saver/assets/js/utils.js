'use strict';

const $ = id => document.getElementById(id);

const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};

const status = (message, error = false) => {
  $('status').textContent = message;
  $('status').className = 'status ' + (error ? 'error' : 'muted');
};

const safeUrl = value => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
};

function parseInput(text) {
  text = text.trim();
  if (/^\d{1,22}$/.test(text)) return { id: text };

  const matches = text.match(/https:\/\/[^\s<>"']+/g) || [];

  for (const candidate of matches) {
    const u = safeUrl(candidate);
    if (!u) continue;

    if (/^(?:(?:www|mobile|m)\.)?(?:x\.com|twitter\.com|fxtwitter\.com|fixupx\.com)$/.test(u.hostname)) {
      const m = u.pathname.match(/\/status(?:es)?\/(\d{1,22})(?:\/|$)/);
      if (m) return { id: m[1] };
    }

    if (/\.(mp4|gif)$/i.test(u.pathname)) return { direct: u.href };
  }

  throw Error('Xの投稿URL、投稿ID、またはHTTPSのMP4・GIF直接URLを入力してください。');
}

const asArray = value => Array.isArray(value) ? value : [];

async function timedFetch(url, ms = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    });

    if (!response.ok) throw Error('HTTP ' + response.status);
    return response;
  } finally {
    clearTimeout(timer);
  }
}

function openLink(url, text) {
  const a = el('a', text, 'link secondary');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

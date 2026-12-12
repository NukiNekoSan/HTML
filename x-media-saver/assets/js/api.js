'use strict';

// FxTwitter v2 の status、旧APIの tweet、VxTwitter の形式を統一する。
function normalize(tweet) {
  if (!tweet || typeof tweet !== 'object') return [];

  const groups = [];
  const seen = new Set();

  function add(m) {
    if (!m || typeof m !== 'object') return;

    const variants = [
      ...asArray(m.formats),
      ...asArray(m.variants),
      ...asArray(m.video_info?.variants),
      m
    ];
    const map = new Map();

    for (const v of variants) {
      const u = safeUrl(typeof v === 'string' ? v : v?.url);
      if (!u || u.hostname !== 'video.twimg.com' || !/\.mp4$/i.test(u.pathname)) continue;

      const dims = u.pathname.match(/\/(\d+)x(\d+)\//);
      const width = Number(v.width || dims?.[1] || m.size?.width || 0);
      const height = Number(v.height || dims?.[2] || m.size?.height || 0);

      if (!map.has(u.href)) {
        map.set(u.href, {
          url: u.href,
          width,
          height,
          bitrate: Number(v.bitrate || 0)
        });
      }
    }

    if (!map.size) return;

    const sorted = [...map.values()].sort(
      (a, b) => b.width * b.height - a.width * a.height || b.bitrate - a.bitrate
    );
    const key = sorted[0].url.split('?')[0];

    if (seen.has(key)) return;
    seen.add(key);

    groups.push({
      type: m.type === 'animated_gif' || m.type === 'gif' || key.includes('/tweet_video/')
        ? 'gif'
        : 'video',
      variants: sorted
    });
  }

  const media = tweet.media || {};

  for (const item of [
    ...asArray(media.videos),
    ...asArray(media.all),
    ...asArray(media.photos),
    ...asArray(tweet.media_extended),
    ...asArray(tweet.extended_entities?.media)
  ]) {
    add(item);
  }

  if (!groups.length) {
    for (const url of asArray(tweet.mediaURLs)) add({ url });
  }

  // 引用・リポストの場合も、公開された添付動画を確認する。
  if (!groups.length) {
    for (const nested of [tweet.quote, tweet.retweeted_status, tweet.repost, tweet.quoted_status]) {
      if (nested && nested !== tweet) {
        const found = normalize(nested);
        if (found.length) return found;
      }
    }
  }

  return groups;
}

function extractResponse(data) {
  const post = (data?.status && typeof data.status === 'object')
    ? data.status
    : (data?.tweet || data);

  return normalize(post);
}

async function resolvePost(id, report = () => {}) {
  const sources = [
    ['FxTwitter v2', `https://api.fxtwitter.com/2/status/${id}`],
    ['FxTwitter 旧API', `https://api.fxtwitter.com/i/status/${id}`],
    ['VxTwitter', `https://api.vxtwitter.com/i/status/${id}`]
  ];
  const errors = [];

  for (const [name, url] of sources) {
    report(`${name} で取得中…`);

    try {
      const response = await timedFetch(url, 12000);
      const data = await response.json();

      if (typeof data.code === 'number' && data.code >= 400) {
        throw Error(`API ${data.code}`);
      }

      const media = extractResponse(data);
      if (media.length) return { media, source: name };

      errors.push(`${name}: MP4動画なし`);
    } catch (e) {
      errors.push(`${name}: ${e.name === 'AbortError'
        ? 'タイムアウト'
        : e instanceof TypeError
          ? '通信失敗（CORS・接続制限など）'
          : e.message}`);
    }
  }

  throw Error(errors.join('\n'));
}

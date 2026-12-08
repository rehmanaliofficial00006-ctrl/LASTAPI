const { axios, get, need, fail, T } = require('../lib/h');
const safeDecode = s => { try { return decodeURIComponent(s); } catch { return s; } };
const cheerio = require('cheerio');

async function ddg(query) {
  const $ = cheerio.load(await get('https://html.duckduckgo.com/html/', { params: { q: query } }));
  return $('.result').toArray().slice(0, 10).map(e => {
    const a = $(e).find('.result__a'), h = a.attr('href') || '';
    return { title: a.text().trim(), link: safeDecode((h.match(/uddg=([^&]+)/) || [])[1] || h), snippet: $(e).find('.result__snippet').text().trim() };
  }).filter(r => r.title);
}

module.exports = [
  T('googlesearch', 'Web Search', 'searching', 'Web search results (DuckDuckGo engine; Google Custom Search retired).', ['q'], async q => {
    need(q, 'q');
    return ddg(q.q);
  }),
  T('duckduckgo', 'DuckDuckGo Search', 'searching', 'DuckDuckGo web search.', ['q'], q => { need(q, 'q'); return ddg(q.q); }),
  T('ytsearch', 'YouTube Search', 'searching', 'Search YouTube videos.', ['q'], async q => {
    need(q, 'q');
    const r = await require('yt-search')(q.q);
    return (r?.videos || []).slice(0, 15).map(v => ({ title: v.title, url: v.url, channel: v.author?.name || null, duration: v.timestamp, views: v.views, thumbnail: v.thumbnail }));
  }),
  T('ttsearch', 'TikTok Search', 'searching', 'Search TikTok videos.', ['q'], async q => {
    need(q, 'q');
    const d = (await get('https://www.tikwm.com/api/feed/search', { params: { keywords: q.q, count: 12 } })).data;
    return (d?.videos || []).map(v => ({ title: v.title, author: v.author?.nickname, video: v.play, cover: v.cover, plays: v.play_count }));
  }),
  T('npmsearch', 'NPM Package Search', 'searching', 'Search NPM packages.', ['q'], async q => {
    need(q, 'q');
    const d = await get('https://registry.npmjs.org/-/v1/search', { params: { text: q.q, size: 15 } });
    return (d?.objects || []).map(o => ({ name: o.package?.name, version: o.package?.version, description: o.package?.description, link: o.package?.links?.npm }));
  }),
  T('aptoide', 'Aptoide App Search', 'searching', 'Search Android apps.', ['q'], async q => {
    need(q, 'q');
    const d = await get('https://ws75.aptoide.com/api/7/apps/search', { params: { query: q.q, limit: 10 } });
    return (d.datalist?.list || []).map(a => ({ name: a.name, package: a.package, version: a.file?.vername, size: a.size, downloads: a.stats?.downloads, icon: a.icon, apk: a.file?.path }));
  })
];

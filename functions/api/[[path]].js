/**
 * Cloudflare Pages Function：把 GitHub Pages 上的点歌台接到 CloudBase 数据接口。
 *
 * 路由：
 *   GET  /api/hot              -> { counts: { 歌名: 次数 } }
 *   POST /api/hot/increment    -> 请求体 { song: "歌名" }，返回 { song, count }
 *
 * 作用：CloudBase 免费体验版没有“安全域名/跨域白名单”功能，
 * 浏览器不能直接从 github.io 调云开发数据接口。这个函数在服务端替浏览器
 * 调 CloudBase，再把结果用 CORS 头返回给 GitHub Pages。
 * 这里使用的是 Publishable Key（公开给前端的匿名密钥），不是管理员 API Key。
 */

const CLOUDBASE_API_ROOT = 'https://sore-wren-d5gqofwkq04e8b2f0.api.tcloudbasegateway.com/v1/rdb/rest';
const CLOUDBASE_PUBLISHABLE_KEY = 'eyJhbGciOiJSUzI1NiIsImtpZCI6ImNiNzViZGRmLTEyOTQtNDkxNy1iYTY0LTVhMzhmZmIwOWE2MyJ9.eyJpc3MiOiJodHRwczovL3NvcmUtd3Jlbi1kNWdxb2Z3a3EwNGU4YjJmMC5hcC1zaGFuZ2hhaS50Y2ItYXBpLnRlbmNlbnRjbG91ZGFwaS5jb20iLCJzdWIiOiJhbm9uIiwiYXVkIjoic29yZS13cmVuLWQ1Z3FvZndrcTA0ZThiMmYwIiwiZXhwIjo0MTAxNTIxMTM0LCJpYXQiOjE3OTc4Mzc5MzQsIm5vbmNlIjoiaFRkOXlLVGNUeTZrZHdiY3ZKZTRhUSIsImF0X2hhc2giOiJoVGQ5eUtUY1R5Nmtkd2JjdkplNGFRIiwibmFtZSI6IkFub255bW91cyIsInNjb3BlIjoiYW5vbnltb3VzIiwicHJvamVjdF9pZCI6InNvcmUtd3Jlbi1kNWdxb2Z3a3EwNGU4YjJmMCIsIm1ldGEiOnsicGxhdGZvcm0iOiJQdWJsaXNoYWJsZUtleSJ9LCJyb2xlIjoiYW5vbiIsImlzX2Fub255bW91cyI6dHJ1ZSwiYXBwX21ldGFkYXRhIjp7InByb3ZpZGVyIjoiYW5vbnltb3VzIiwicHJvdmlkZXJzIjpbImFub255bW91cyJdfSwidXNlcl9tZXRhZGF0YSI6eyJuYW1lIjoiQW5vbnltb3VzIn0sInVzZXJfdHlwZSI6IiIsImNsaWVudF90eXBlIjoiY2xpZW50X3VzZXIiLCJpc19zeXN0ZW1fYWRtaW4iOmZhbHNlfQ.Y2-7p7c_Kvoiusn2DofWos6D5A7Y-mtzUQghLdHqlxtdTavkLCR9R997i8kYdVjiKZVa8p2TC2oKCWgsi_IASmkc6tKJ7KvEANe4RYieTAOnfiBJgwTSeTuFR-FTRWiEU4_oKi_2YkSljJN29lB0gXyQinovUbjg3i2v52zeuQP9vA4--jw0g0--zMttKpvnRGgkHBda5Bd8Nek4jtHvAHQxghc-jeaEjxEOqfXnInQPnmADwC3s9VIWn8-3ELCx92NrlbXSs0DNcoaY8kP4i3K4CR2riFyt6oFzjDwn2jV0u_dxomYjnLFcn9Z2TUbNTRMNEBiYtFg2Nw039WK1YA';

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type, accept',
  'access-control-max-age': '86400',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function preflightResponse() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

async function cloudbaseFetch(path, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', 'Bearer ' + CLOUDBASE_PUBLISHABLE_KEY);
  headers.set('Accept', 'application/json');
  return fetch(CLOUDBASE_API_ROOT + path, { ...init, headers });
}

export async function onRequest(context) {
  const { request, params } = context;
  const pathParam = params && params.path;
  const route = Array.isArray(pathParam) ? pathParam.join('/') : String(pathParam || '');

  if (request.method === 'OPTIONS') return preflightResponse();

  try {
    if (route === 'hot' && request.method === 'GET') {
      const upstream = await cloudbaseFetch('/song_counts?select=song,count&order=song.asc');
      if (!upstream.ok) return jsonResponse({ error: 'upstream_error' }, 502);

      const rows = await upstream.json();
      if (!Array.isArray(rows)) return jsonResponse({ error: 'upstream_bad_response' }, 502);

      const counts = {};
      for (const row of rows) {
        if (row && typeof row.song === 'string') {
          counts[row.song] = Number(row.count) || 0;
        }
      }
      return jsonResponse({ counts });
    }

    if (route === 'hot/increment' && request.method === 'POST') {
      let payload;
      try {
        payload = await request.json();
      } catch (error) {
        return jsonResponse({ error: 'invalid_json' }, 400);
      }

      const song = typeof payload?.song === 'string' ? payload.song.trim() : '';
      if (!song) return jsonResponse({ error: 'missing_song' }, 400);
      if (song.length > 120) return jsonResponse({ error: 'song_too_long' }, 400);
      if (/[\u0000-\u001f]/.test(song)) return jsonResponse({ error: 'invalid_song' }, 400);
      if (song === '__proto__' || song === 'constructor' || song === 'prototype') {
        return jsonResponse({ error: 'invalid_song' }, 400);
      }

      const upstream = await cloudbaseFetch('/rpc/increment_song_count', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ p_song: song }),
      });
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) return jsonResponse({ error: 'upstream_error' }, 502);

      let result = data;
      if (Array.isArray(result)) result = result[0];
      if (!result || result.count == null) {
        return jsonResponse({ error: 'upstream_bad_response' }, 502);
      }

      return jsonResponse({
        song: typeof result.song === 'string' ? result.song : song,
        count: Number(result.count),
      });
    }

    return jsonResponse({ error: 'not_found' }, 404);
  } catch (error) {
    console.error(error);
    return jsonResponse({ error: 'server_error' }, 500);
  }
}

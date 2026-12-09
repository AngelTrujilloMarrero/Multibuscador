/**
 * Vercel Serverless Function - Avisos AEMET para Tenerife
 * Endpoint: /api/aemet-avisos
 *
 * Si existe la variable de entorno AEMET_API_KEY, usa la API oficial de
 * AEMET OpenData (avisos CAP). Si no, cae al RSS público de avisos de
 * Canarias, como hacía el proyecto antiguo (sin clave).
 * La clave nunca sale al navegador ni va en el repo.
 */

const ALLOWED_ORIGINS = [
  'https://angeltorrujillo-marrero.github.io',
  'https://angeltrujillomarrero.github.io',
  'https://AngelTrujilloMarrero.github.io',
  'http://localhost:4321',
  'http://localhost:3000',
];

function cors(req, res) {
  const origin = req.headers.origin || '';
  if (ALLOWED_ORIGINS.some((o) => origin.startsWith(o.replace('https://AngelTrujilloMarrero', 'https://AngelTrujilloMarrero')))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else if (origin.endsWith('.github.io')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return true; }
  return false;
}

function levelFromText(t) {
  const s = (t || '').toLowerCase();
  if (s.includes('rojo')) return 'red';
  if (s.includes('naranja')) return 'orange';
  if (s.includes('amarillo')) return 'yellow';
  return null;
}

async function fromRss() {
  const rssUrl = process.env.AEMET_RSS_URL || 'https://www.aemet.es/documentos_d/eltiempo/prediccion/avisos/rss/CAP_AFAP6596_RSS.xml';
  const r = await fetch(rssUrl);
  if (!r.ok) throw new Error('AEMET RSS: ' + r.status);
  const xml = await r.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
  const alerts = [];
  for (const m of items) {
    const body = m[1];
    const get = (tag) => { const mm = body.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')); return mm ? mm[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : ''; };
    const title = get('title');
    if (/no hay avisos/i.test(title)) continue;
    const level = levelFromText(title);
    if (!level) continue;
    alerts.push({ level, phenomenon: title, zone: '', description: get('description'), link: get('link'), date: get('pubDate'), source: 'rss' });
  }
  return alerts;
}

async function fromOpenData(apiKey) {
  const meta = await fetch('https://opendata.aemet.es/opendata/api/avisos_cap?api_key=' + encodeURIComponent(apiKey));
  if (!meta.ok) throw new Error('AEMET OpenData: ' + meta.status);
  const j = await meta.json();
  if (!j.datos) throw new Error('AEMET OpenData sin datos');
  const r = await fetch(j.datos);
  if (!r.ok) throw new Error('AEMET OpenData datos: ' + r.status);
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { return fromRss(); }
  const list = Array.isArray(data) ? data : (data.avisos || []);
  return list
    .filter((a) => /tenerife|canarias/i.test(JSON.stringify(a)))
    .map((a) => ({
      level: (a.nivel || a.level || '').toLowerCase().includes('rojo') ? 'red' : (a.nivel || '').toLowerCase().includes('naranja') ? 'orange' : 'yellow',
      phenomenon: a.fenomeno || a.phenomenon || '',
      zone: a.zona || a.area || '',
      description: a.descripcion || a.texto || '',
      link: a.url || '',
      date: a.inicio || a.fecha || '',
      source: 'opendata',
    }));
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const apiKey = process.env.AEMET_API_KEY;
    const alerts = apiKey ? await fromOpenData(apiKey) : await fromRss();
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=600');
    res.status(200).json({ alerts, updated: new Date().toISOString(), source: apiKey ? 'opendata' : 'rss' });
  } catch (e) {
    console.error('AEMET proxy error:', e.message);
    res.status(500).json({ error: 'Service temporarily unavailable' });
  }
}

// OSMの生データ(osm_raw.json)を地図用の軽いデータ(../data.js)に変換する
// 使い方: node prep.js
const fs = require('fs');
const path = require('path');
const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'osm_raw.json'), 'utf8'));

// 原点 = スクランブル交差点
const LAT0 = 35.65948, LON0 = 139.70055;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KZ = 110574;
const xy = (lat, lon) => [Math.round((lon - LON0) * KX * 10) / 10, Math.round(-(lat - LAT0) * KZ * 10) / 10];
const R = 820; // この半径より外は捨てる

// ---------- 建物 ----------
function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; }
function area(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length]; a += x1 * z2 - x2 * z1; } return a / 2; }
const buildings = [];
for (const e of raw.elements) {
  const t = e.tags || {};
  if (!t.building || e.type !== 'way' || !e.geometry) continue;
  let pts = e.geometry.map(g => xy(g.lat, g.lon));
  if (pts.length > 1 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
  if (pts.length < 3) continue;
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  if (Math.hypot(cx, cz) > R) continue;
  const a = Math.abs(area(pts));
  if (a < 12) continue;
  let h = parseFloat(t.height);
  const lv = parseFloat(t['building:levels']);
  if (!(h > 2)) h = lv > 0 ? lv * 3.5 + 1 : 0;
  if (!(h > 2)) { const r = hash(e.id); h = a > 600 ? 14 + r * 20 : 7 + r * 12; }
  if (t.building === 'roof' || t.building === 'train_station' && h > 60) h = Math.min(h, 25);
  const min = parseFloat(t.min_height) || (t['building:min_level'] ? parseFloat(t['building:min_level']) * 3.5 : 0);
  buildings.push({ p: pts.flat(), h: Math.round(h * 10) / 10, m: min || 0, n: t.name || '' });
}

// ---------- 道路 ----------
const roads = [];
for (const e of raw.elements) {
  const t = e.tags || {};
  if (!t.highway || !e.geometry) continue;
  const pts = e.geometry.map(g => xy(g.lat, g.lon));
  if (!pts.some(p => Math.hypot(p[0], p[1]) < R + 100)) continue;
  const cls = { trunk: 3, primary: 3, secondary: 2, tertiary: 2, pedestrian: 1 }[t.highway] || 0;
  roads.push({ p: pts.flat(), c: cls, n: t.name || '', b: t.bridge === 'yes' || (parseInt(t.layer) || 0) > 0 ? 1 : 0 });
}

// ---------- 線路 ----------
const rails = [];
for (const e of raw.elements) {
  const t = e.tags || {};
  if (!t.railway || !e.geometry) continue;
  const pts = e.geometry.map(g => xy(g.lat, g.lon));
  const layer = parseInt(t.layer) || 0;
  rails.push({ p: pts.flat(), n: t.name || '', l: t.tunnel === 'yes' ? Math.min(layer, -1) : layer });
}

// ---------- 店・施設 ----------
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
function expandDays(sel) {
  const out = new Set();
  for (const part of sel.split(',')) {
    const p = part.trim();
    if (p === 'PH' || p === 'SH') { out.add('PH'); continue; }
    const m = p.match(/^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/);
    if (!m) return null;
    let i = DAYS.indexOf(m[1]); const j = m[2] ? DAYS.indexOf(m[2]) : i;
    for (let k = 0; k < 8; k++) { out.add(DAYS[i]); if (i === j) break; i = (i + 1) % 7; }
  }
  return out;
}
const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
// 1日ごとの営業時間帯 {Mo:[[s,e],...], ...} に変換。読めなければ null
function parseOH(oh) {
  oh = oh.trim();
  if (oh === '24/7') { const r = {}; for (const d of DAYS) r[d] = [[0, 1440]]; return r; }
  const res = {};
  for (let rule of oh.split(';')) {
    rule = rule.trim(); if (!rule) continue;
    let m = rule.match(/^((?:(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?\s*,\s*)*(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:-(?:Mo|Tu|We|Th|Fr|Sa|Su))?)\s+(.*)$/);
    let days, times;
    if (m) { days = expandDays(m[1].replace(/\s/g, '')); times = m[2]; } else { days = new Set(DAYS); times = rule; }
    if (!days) return null;
    times = times.trim();
    let ranges = [];
    if (/^(off|closed)$/i.test(times)) ranges = [];
    else if (times === '24/7' || times === '00:00-24:00') ranges = [[0, 1440]];
    else {
      for (const tr of times.split(',')) {
        const mm = tr.trim().match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\+?$/);
        if (!mm) return null;
        let s = toMin(mm[1]), e2 = toMin(mm[2]);
        if (e2 <= s) e2 += 1440;
        ranges.push([s, e2]);
      }
    }
    for (const d of days) if (d !== 'PH') res[d] = ranges;
  }
  return Object.keys(res).length ? res : null;
}
// 夜の時間軸(17:00=1020 〜 翌5:30=1770)で開いている区間を返す
const T0 = 17 * 60, T1 = 29 * 60 + 30;
function nightIntervals(perDay, day) {
  const next = DAYS[(DAYS.indexOf(day) + 1) % 7];
  const open = t => {
    for (const [s, e] of perDay[day] || []) if (t >= s && t < e) return true;
    if (t >= 1440) for (const [s, e] of perDay[next] || []) if (t - 1440 >= s && t - 1440 < e) return true;
    return false;
  };
  return runs(open);
}
function runs(open) {
  const out = []; let cur = null;
  for (let t = T0; t <= T1; t += 5) {
    const o = open(t);
    if (o && !cur) cur = [t, t + 5]; else if (o && cur) cur[1] = t + 5; else if (!o && cur) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.slice(0, 3);
}
const est = (s, e) => [[Math.max(s, T0), Math.min(e, T1 + 5)]];
function estimate(t, cat) {
  const n = t.name || '';
  if (/松屋|すき家|富士そば|一蘭|なか卯|ドン・キホーテ|てんや.*24|日高屋.*24/.test(n)) return est(0, 9999);
  switch (cat) {
    case 'restaurant': {
      if (/ramen/.test(t.cuisine || '') || /ラーメン|らーめん|麺/.test(n)) return est(T0, 26 * 60);
      if (/居酒屋|酒場|焼鳥|やきとり|鳥貴族|串|ホルモン|焼肉/.test(n)) return est(T0, 24 * 60 + 30);
      return est(T0, 23 * 60);
    }
    case 'fast_food': return est(T0, 24 * 60);
    case 'cafe': return est(T0, 22 * 60);
    case 'bar': return est(19 * 60, 28 * 60);
    case 'pub': return est(T0, 25 * 60);
    case 'nightclub': return est(22 * 60, T1 + 5);
    case 'karaoke_box': case 'internet_cafe': case 'hotel': case 'hostel': case 'sauna': case 'convenience': return est(0, 9999);
    case 'public_bath': return est(T0, 25 * 60);
    case 'supermarket': return est(T0, 24 * 60);
    case 'variety_store': return est(T0, 22 * 60);
    case 'amusement_arcade': return est(T0, 24 * 60);
  }
  return est(T0, 22 * 60);
}
const GROUP = {
  restaurant: 'eat', fast_food: 'eat', izakaya: 'eat',
  bar: 'drink', pub: 'drink',
  cafe: 'cafe',
  nightclub: 'dance',
  karaoke_box: 'play', amusement_arcade: 'play',
  internet_cafe: 'rest', hotel: 'rest', hostel: 'rest', sauna: 'rest', public_bath: 'rest',
  convenience: 'shop', supermarket: 'shop', variety_store: 'shop',
};
const CAT_JA = {
  restaurant: '飲食店', fast_food: 'ファストフード', bar: 'バー', pub: '居酒屋・パブ', cafe: 'カフェ', nightclub: 'クラブ',
  karaoke_box: 'カラオケ', amusement_arcade: 'ゲームセンター', internet_cafe: 'ネットカフェ', hotel: 'ホテル', hostel: 'ホステル',
  sauna: 'サウナ', public_bath: '銭湯', convenience: 'コンビニ', supermarket: 'スーパー', variety_store: 'ディスカウント店',
};
const pois = [];
const seen = new Set();
for (const e of raw.elements) {
  const t = e.tags || {};
  const cat = t.amenity || t.shop || t.leisure || t.tourism;
  if (!cat || !GROUP[cat] || (t.building && !t.amenity && !t.shop && !t.tourism)) continue;
  if (!t.name) continue;
  let lat, lon;
  if (e.type === 'node') { lat = e.lat; lon = e.lon; }
  else if (e.bounds) { lat = (e.bounds.minlat + e.bounds.maxlat) / 2; lon = (e.bounds.minlon + e.bounds.maxlon) / 2; }
  else if (e.geometry) { lat = e.geometry.reduce((s, g) => s + g.lat, 0) / e.geometry.length; lon = e.geometry.reduce((s, g) => s + g.lon, 0) / e.geometry.length; }
  else continue;
  const [x, z] = xy(lat, lon);
  if (Math.hypot(x, z) > R) continue;
  const key = t.name + '|' + Math.round(x / 4) + '|' + Math.round(z / 4);
  if (seen.has(key)) continue; seen.add(key);
  let wd, sa, isEst = 0;
  const per = t.opening_hours ? parseOH(t.opening_hours) : null;
  if (per && (per.Th || per.Fr) && (per.Sa || per.Su)) { wd = nightIntervals(per, 'Th'); sa = nightIntervals(per, 'Sa'); }
  else if (per && per.Th) { wd = nightIntervals(per, 'Th'); sa = per.Sa ? nightIntervals(per, 'Sa') : wd; }
  else { wd = sa = estimate(t, cat); isEst = 1; }
  pois.push({ x, z, g: GROUP[cat], c: CAT_JA[cat], n: t.name, oh: t.opening_hours || '', w: wd, s: sa, e: isEst, lv: parseInt(t.level) || 0 });
}

// ---------- 目印にする建物 ----------
const LANDMARK = ['渋谷スクランブルスクエア', '渋谷ヒカリエ', '渋谷ストリーム', 'Q-FRONT', '渋谷Parco', 'sequence MIYASHITA PARK', 'Shibuya Sakura Stage SHIBUYA Tower', 'セルリアンタワー', '渋谷フクラス', '渋谷区役所', 'Abema Towers', '道玄坂通 dogenzaka-dori'];
const LJA = { 'Q-FRONT': 'QFRONT', '渋谷Parco': '渋谷PARCO', 'sequence MIYASHITA PARK': 'MIYASHITA PARK', 'Shibuya Sakura Stage SHIBUYA Tower': '渋谷サクラステージ', '道玄坂通 dogenzaka-dori': '道玄坂通' };
const landmarks = [];
for (const name of LANDMARK) {
  const b = buildings.filter(b => b.n === name).sort((a, c) => c.h - a.h)[0];
  if (!b) { console.warn('landmark not found', name); continue; }
  let sx = 0, sz = 0; const k = b.p.length / 2;
  for (let i = 0; i < b.p.length; i += 2) { sx += b.p[i]; sz += b.p[i + 1]; }
  landmarks.push({ n: LJA[name] || name, x: Math.round(sx / k), z: Math.round(sz / k), h: b.h });
}
// SHIBUYA109 はOSM上に名前付きの建物がない場合があるので座標で追加
if (!landmarks.some(l => /109/.test(l.n))) { const [x, z] = xy(35.65955, 139.69862); landmarks.push({ n: 'SHIBUYA109', x, z, h: 50 }); }

const out = { origin: [LAT0, LON0], buildings, roads, rails, pois, landmarks, generated: new Date().toISOString().slice(0, 10) };
const js = 'window.SHIBUYA_OSM=' + JSON.stringify(out) + ';\n';
fs.writeFileSync(path.join(__dirname, '..', 'data.js'), js);
const by = {}; for (const p of pois) by[p.g] = (by[p.g] || 0) + 1;
console.log('buildings', buildings.length, 'roads', roads.length, 'rails', rails.length, 'pois', pois.length, by, 'est', pois.filter(p => p.e).length, 'size', (js.length / 1024).toFixed(0) + 'KB');
console.log(landmarks);

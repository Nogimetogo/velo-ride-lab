// Open-Meteo から、ライド周辺の風を格子で取得する。送るのは約5km刻みに丸めた範囲と日付だけ
const Wind = (() => {
  const DLA = 0.05, DLO = 0.0625, DAY = 86400, MAX = 60; // 気象庁MSMの格子に合わせた間隔、1ライドで問い合わせる地点の上限
  const FORECAST = 'https://api.open-meteo.com/v1/forecast', HIST = 'https://historical-forecast-api.open-meteo.com/v1/forecast', ERA5 = 'https://archive-api.open-meteo.com/v1/archive';
  class Limit extends Error {}
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let used = []; // [時刻, 地点数]。無料枠は毎分600地点なので余裕をみて500に抑える
  async function room(n) {
    for (;;) { const now = Date.now(); used = used.filter(u => now - u[0] < 61000); if (!used.length || used.reduce((s, u) => s + u[1], 0) + n <= 500) break; await sleep(1000); }
    used.push([Date.now(), n]);
  }
  function grid(T) {
    let a = 90, b = -90, c = 180, d = -180;
    for (let i = 0; i < T.lat.length; i++) { a = Math.min(a, T.lat[i]); b = Math.max(b, T.lat[i]); c = Math.min(c, T.lon[i]); d = Math.max(d, T.lon[i]); }
    for (let k = 1; ; k++) {
      const ax = (lo, hi, s) => { const o = []; for (let i = Math.floor(lo / s) - 1; i <= Math.ceil(hi / s) + 1; i++) o.push(+(i * s).toFixed(4)); return o; };
      const lats = ax(a, b, DLA * k), lons = ax(c, d, DLO * k);
      if (lats.length * lons.length <= MAX || k >= 200) return {lats, lons};
    }
  }
  const inMsm = g => g.lats[0] >= 22.4 && g.lats[g.lats.length - 1] <= 47.6 && g.lons[0] >= 120 && g.lons[g.lons.length - 1] <= 150;
  async function get(url, n) {
    for (let k = 0; ; k++) {
      await room(n);
      const r = await fetch(url, {referrerPolicy: 'no-referrer'});
      if (r.ok) return r.json();
      const reason = await r.json().then(j => j.reason || '', () => '');
      if (r.status === 429) { if (/minute/i.test(reason) && k < 3) { await sleep(61000); continue; } throw new Limit(reason); }
      if (r.status === 400) return null; // 期間外・モデルの対象外 → 次の候補へ
      throw new Error('HTTP ' + r.status);
    }
  }
  async function load(T) {
    const g = grid(T), t0 = T.t[0] - 3600, t1 = T.t[T.t.length - 1] + 3600, day = t => new Date(t * 1000).toISOString().slice(0, 10);
    const la = [], lo = []; for (const x of g.lats) for (const y of g.lons) { la.push(x); lo.push(y); }
    const q = `?latitude=${la}&longitude=${lo}&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timeformat=unixtime&timezone=auto&cell_selection=nearest&start_date=${day(t0 - DAY)}&end_date=${day(t1 + DAY)}`;
    const recent = Date.now() / 1000 - t0 < 60 * DAY, base = recent ? FORECAST : HIST, tries = [];
    if (inMsm(g)) tries.push([base + q + '&models=jma_msm', '気象庁MSM 約5km格子']);
    tries.push([base + q, 'Open-Meteo 予報モデルの記録']);
    if (!recent) tries.push([ERA5 + q, 'ERA5 再解析 約25km格子']);
    for (const [url, src] of tries) {
      let res = await get(url, la.length); if (!res) continue; if (!Array.isArray(res)) res = [res];
      const ts = res[0].hourly.time, ks = ts.map((t, i) => i).filter(i => ts[i] > t0 - 3600 && ts[i] < t1 + 3600), m = la.length;
      if (ks.length < 2) continue;
      const U = new Float32Array(ks.length * m), V = new Float32Array(ks.length * m); let ok = true;
      res.forEach((r, p) => ks.forEach((k, i) => {
        const s = r.hourly.wind_speed_10m[k], d = r.hourly.wind_direction_10m[k]; if (s == null || d == null) { ok = false; return; }
        U[i * m + p] = -s * Math.sin(d * Math.PI / 180); V[i * m + p] = -s * Math.cos(d * Math.PI / 180); // 吹いていく向き
      }));
      if (ok) return {lats: g.lats, lons: g.lons, times: ks.map(k => ts[k]), U, V, src, off: res[0].utc_offset_seconds};
    }
    return null;
  }
  return {load, Limit};
})();

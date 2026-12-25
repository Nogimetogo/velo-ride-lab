// 風と走行記録から、向かい風成分・推定出力・無風換算を計算する（ride-wind の analyze_ride.py と同じ式）
const Analyze = (() => {
  const G = 9.81, RHO = 1.225, HEIGHT = 0.65, RAD = Math.PI / 180; // HEIGHT: 地上10mの風を自転車の高さに直す係数
  const clip = (v, a, b) => Math.max(a, Math.min(b, v));
  const power = (v, w, gr, c) => 0.5 * RHO * c.cda * (v + w) * Math.abs(v + w) * v + c.crr * c.mass * G * v + c.mass * G * gr * v;
  function solve(P, w, gr, c) { let a = 0.1, b = 30; for (let i = 0; i < 50; i++) { const m = (a + b) / 2; if (power(m, w, gr, c) < P) a = m; else b = m; } return (a + b) / 2; }
  function smooth(x, k) { const n = x.length, out = new Float64Array(n), h = k >> 1; for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let j = Math.max(0, i - h); j <= Math.min(n - 1, i + h); j++) { s += x[j]; c++; } out[i] = s / c; } return out; }
  function bearing(a, b, c, d) { const l = (d - b) * RAD, x = Math.sin(l) * Math.cos(c * RAD), y = Math.cos(a * RAD) * Math.sin(c * RAD) - Math.sin(a * RAD) * Math.cos(c * RAD) * Math.cos(l); return (Math.atan2(x, y) / RAD + 360) % 360; }

  // 風の格子から、ある場所・時刻の風 [東向き, 北向き] m/s を補間する。範囲外は null
  function field(W, lat, lon, t) {
    const NI = W.lats.length, NJ = W.lons.length, fi = (lat - W.lats[0]) / (W.lats[1] - W.lats[0]), fj = (lon - W.lons[0]) / (W.lons[1] - W.lons[0]);
    if (!(fi >= 0 && fj >= 0 && fi <= NI - 1 && fj <= NJ - 1)) return null;
    const ts = W.times, last = ts.length - 1, h = clip((t - ts[0]) / 3600, 0, last), k = Math.min(Math.floor(h), last - 1), f = h - k;
    const i = Math.min(Math.floor(fi), NI - 2), j = Math.min(Math.floor(fj), NJ - 2), a = fi - i, b = fj - j, q = i * NJ + j, m = NI * NJ;
    const bil = (A, o) => (A[o + q] * (1 - b) + A[o + q + 1] * b) * (1 - a) + (A[o + q + NJ] * (1 - b) + A[o + q + NJ + 1] * b) * a;
    return [bil(W.U, k * m) * (1 - f) + bil(W.U, (k + 1) * m) * f, bil(W.V, k * m) * (1 - f) + bil(W.V, (k + 1) * m) * f];
  }

  function gain(alt) { // 移動中央値で平滑化し、2m 以上の上りだけを足す
    let g = 0, ref = null;
    for (let i = 0; i < alt.length; i++) {
      const w = Array.from(alt.slice(Math.max(0, i - 2), i + 3)).sort((a, b) => a - b), v = (w[(w.length - 1) >> 1] + w[w.length >> 1]) / 2;
      if (ref === null || v < ref - 2) ref = v; else if (v > ref + 2) { g += v - ref; ref = v; }
    }
    return g;
  }

  function run(T, W, c) {
    const n = T.t.length, F = () => new Float32Array(n);
    // 前後 r m の範囲の端の番号（距離は単調増加）
    const span = r => { const a = new Int32Array(n), b = new Int32Array(n); let x = 0, y = 0; for (let i = 0; i < n; i++) { while (T.dist[x] < T.dist[i] - r) x++; while (y < n - 1 && T.dist[y] < T.dist[i] + r) y++; a[i] = x; b[i] = y; } return [a, b]; };
    const dt = F(); for (let i = 0; i < n - 1; i++) { const d = T.t[i + 1] - T.t[i]; dt[i] = d > Math.max(30, T.step * 3) ? T.step : d; } // 長い空白は停止（オートポーズ）とみなす
    dt[n - 1] = T.step;
    const [h0, h1] = span(25), [g0, g1] = span(50), alt = T.alt && smooth(T.alt, 5), vs = smooth(T.spd, 3);
    const hw = W && F(), ws = W && F(), loss = W && F(), est = F();
    const S = {mt: 0, v: 0, ws: 0, hw: 0, pw: 0, loss: 0, cad: 0, cadt: 0, hr: 0, hrt: 0}, segs = new Map(); let max = 0;
    for (let i = 0; i < n; i++) {
      const v = T.spd[i], mv = v > 2, dg = T.dist[g1[i]] - T.dist[g0[i]], gr = alt && dg > 20 ? clip((alt[g1[i]] - alt[g0[i]]) / dg, -0.15, 0.15) : 0;
      let w = 0;
      if (W) {
        const f = field(W, T.lat[i], T.lon[i], T.t[i]) || [0, 0], s = Math.hypot(f[0], f[1]), from = Math.atan2(-f[0], -f[1]);
        ws[i] = s; w = hw[i] = s * Math.cos(from - bearing(T.lat[h0[i]], T.lon[h0[i]], T.lat[h1[i]], T.lon[h1[i]]) * RAD) * HEIGHT;
      }
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), kin = c.mass * clip((vs[b] - vs[a]) / Math.max(1, T.t[b] - T.t[a]), -1.5, 1.5) * v;
      if (mv) {
        est[i] = Math.max(0, power(v, w, gr, c) + kin);
        if (W) loss[i] = est[i] - Math.max(0, power(v, 0, gr, c) + kin);
      }
      max = Math.max(max, vs[i]);
      if (!mv) continue;
      const d = dt[i], p = T.pw ? T.pw[i] : est[i];
      S.mt += d; S.v += v * d; S.pw += p * d;
      if (W) { S.ws += ws[i] * d; S.hw += w * d; S.loss += loss[i] * d; }
      if (T.cad && T.cad[i] > 0) { S.cad += T.cad[i] * d; S.cadt += d; }
      if (T.hr && T.hr[i] > 0) { S.hr += T.hr[i] * d; S.hrt += d; }
      const key = Math.floor(T.dist[i] / 1000); let g = segs.get(key); if (!g) segs.set(key, g = {t: 0, v: 0, hw: 0, a: i, b: i});
      g.t += d; g.v += v * d; g.hw += w * d; g.b = i;
    }
    // 1km区間ごとに「同じ出力で無風だったら」の速度を求める
    let tw = 0, sd = 0, s0 = 0;
    if (W) for (const g of segs.values()) {
      const d = T.dist[g.b] - T.dist[g.a]; if (d <= 600) continue;
      const v = g.v / g.t, gr = T.alt ? clip((T.alt[g.b] - T.alt[g.a]) / d, -0.15, 0.15) : 0, v0 = solve(Math.max(1, power(v, g.hw / g.t, gr, c)), 0, gr, c);
      tw += d / v - d / v0; sd += d; s0 += d / v0;
    }
    const m = S.mt || 1;
    return {hw, ws, loss, pw: T.pw || est, sum: {
      dist: T.dist[n - 1] / 1000, mt: S.mt / 3600, avg: S.v / m * 3.6, max: max * 3.6, cad: S.cadt ? S.cad / S.cadt : null, hr: S.hrt ? S.hr / S.hrt : null,
      gain: T.alt ? gain(T.alt) : null, pw: S.pw / m, real: !!T.pw, nowind: sd ? sd / s0 * 3.6 : null,
      ws: W ? S.ws / m : null, hw: W ? S.hw / m : null, loss: W ? S.loss / m : null, tw: sd ? tw / 60 : null}};
  }
  return {run, field, smooth};
})();

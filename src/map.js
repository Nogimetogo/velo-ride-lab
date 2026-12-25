// 風のマップ: 風の粒子アニメーション、走った軌跡の色分け、自転車の再生
const WindMap = (() => {
  const $ = id => document.getElementById(id), rgb = c => 'rgb(' + c.join(',') + ')';
  const ramp = (st, v) => { if (v <= st[0][0]) return st[0][1]; for (let k = 1; k < st.length; k++) if (v <= st[k][0]) { const a = st[k - 1], b = st[k], f = (v - a[0]) / (b[0] - a[0]); return a[1].map((x, j) => Math.round(x + (b[1][j] - x) * f)); } return st[st.length - 1][1]; };
  const bar = st => { const a = st[0][0], w = st[st.length - 1][0] - a; return 'linear-gradient(90deg,' + st.map(s => rgb(s[1]) + ' ' + (s[0] - a) / w * 100 + '%').join(',') + ')'; };
  const WCOL = [[0, [59, 130, 246]], [1, [34, 197, 194]], [2, [132, 204, 22]], [3, [250, 204, 21]], [4, [239, 68, 68]]];
  const MODES = {
    pw: {name: () => (R.real ? '出力' : '推定出力') + ' W', st: [[0, [49, 54, 149]], [60, [69, 117, 180]], [100, [116, 173, 209]], [140, [254, 224, 144]], [180, [244, 109, 67]], [240, [165, 0, 38]]], more: 1, val: i => R.pw[i]},
    hw: {name: () => '向かい風（赤）/ 追い風（緑） m/s', st: [[-3, [26, 122, 70]], [-1, [120, 196, 110]], [0, [200, 200, 200]], [1, [246, 141, 100]], [3, [205, 40, 34]]], more: 2, val: i => R.hw ? R.hw[i] : 0},
    spd: {name: () => '速度 km/h', st: [[10, [94, 79, 162]], [20, [50, 136, 189]], [25, [102, 194, 165]], [30, [230, 245, 152]], [35, [253, 174, 97]], [45, [213, 62, 79]]], more: 1, val: i => R.T.spd[i] * 3.6}};
  const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
  // 地理院タイルが描かれている範囲のおおよその判定（朝鮮半島側と大陸側を除く）
  const inJapan = (a, o) => a > 20 && a < 45.8 && o > 122.7 && o < 154.2 && !(a > 34.8 && o < 129.6) && !(a > 38.6 && o < 138.2) && !(a > 42 && o < 139);

  let map, tiles, line, bike, R = null, idx = 0, tNow = 0, full = true, playing = false, playT = 0, lastTs = 0, raf = 0;
  let W = 0, H = 0, dpr = 1, P = [], px = null, drawn = 0, col = [], mode = 'pw';
  const wind = document.createElement('canvas'), trail = document.createElement('canvas'), buf = document.createElement('canvas');
  const cw = wind.getContext('2d'), ct = trail.getContext('2d'), cb = buf.getContext('2d');

  function init() {
    map = L.map('map', {zoomControl: false}); L.control.zoom({position: 'bottomright'}).addTo(map); map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    map.attributionControl.addAttribution('風: <a href="https://open-meteo.com/">Open-Meteo</a>（CC BY 4.0）');
    tiles = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {minZoom: 5, maxZoom: 18, attribution: '地図: <a href="https://maps.gsi.go.jp/development/ichiran.html">地理院タイル</a>'});
    [['trail', trail, 410], ['wind', wind, 420]].forEach(([n, c, z]) => { const p = map.createPane(n); p.style.zIndex = z; p.style.pointerEvents = 'none'; p.appendChild(c); });
    map.on('zoomstart', () => { wind.style.visibility = trail.style.visibility = 'hidden'; });
    map.on('moveend resize', place);
    $('play').onclick = () => setPlay(!playing);
    $('slider').oninput = e => { full = false; setIdx(+e.target.value, true); playT = R.T.t[idx]; };
    $('mode').onchange = e => { mode = e.target.value; recolor(); };
    $('lbar').style.background = bar(WCOL);
    addEventListener('keydown', e => { if (R && e.key === ' ' && !/INPUT|SELECT|BUTTON|TEXTAREA|A|SUMMARY/.test(e.target.tagName)) { e.preventDefault(); setPlay(!playing); } });
  }
  function setPlay(on) { playing = on && !!R; if (playing) { full = false; if (idx >= R.T.t.length - 1) idx = 0; setIdx(idx); playT = R.T.t[idx]; } $('play').textContent = playing ? '❚❚ 停止' : '▶ 再生'; }

  // キャンバスを今の表示範囲に合わせる
  function place() {
    if (!R) return;
    const s = map.getSize(), org = map.containerPointToLayerPoint([0, 0]); dpr = Math.min(devicePixelRatio || 1, 2);
    const re = s.x !== W || s.y !== H; W = s.x; H = s.y;
    for (const c of [wind, trail]) { L.DomUtil.setPosition(c, org); c.style.visibility = ''; }
    for (const c of [wind, trail, buf]) { if (re || c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = W + 'px'; c.style.height = H + 'px'; } c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0); }
    if (re || !P.length) P = Array.from({length: Math.round(W * H / 550)}, born);
    cb.clearRect(0, 0, W, H);
    const n = R.T.t.length; px = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { const q = map.latLngToContainerPoint([R.T.lat[i], R.T.lon[i]]); px[i * 2] = q.x; px[i * 2 + 1] = q.y; }
    drawn = 0; ct.clearRect(0, 0, W, H); drawTrail();
  }
  function recolor() {
    const m = MODES[mode], v = i => m.val(i); col = [];
    for (let i = 0; i < R.T.t.length - 1; i++) col.push(rgb(ramp(m.st, (v(i) + v(i + 1)) / 2)));
    $('tname').textContent = m.name(); $('tbar').style.background = bar(m.st);
    const f = m.st[0][0], l = m.st[m.st.length - 1][0];
    $('tticks').innerHTML = `<span>${f}</span><span>${mode === 'hw' ? 0 : (f + l) / 2}</span><span>${mode === 'hw' ? '+' : ''}${l}${m.more === 1 ? '+' : ''}</span>`;
    drawn = 0; ct.clearRect(0, 0, W, H); drawTrail();
  }
  function drawTrail() {
    if (!px) return; const to = full ? R.T.t.length - 1 : idx;
    if (to < drawn) { drawn = 0; ct.clearRect(0, 0, W, H); }
    ct.lineWidth = 5; ct.lineCap = 'round';
    for (let i = drawn; i < to; i++) { ct.strokeStyle = col[i]; ct.beginPath(); ct.moveTo(px[i * 2], px[i * 2 + 1]); ct.lineTo(px[i * 2 + 2], px[i * 2 + 3]); ct.stroke(); }
    drawn = to;
  }

  // ---- 風の粒子 ----
  function born() { return {x: Math.random() * W, y: Math.random() * H, age: Math.floor(Math.random() * 80)}; }
  // 1フレームの移動ピクセル。1 m/s まではほぼ止まり、2 m/s から速くなる
  const KN = [[0, 0.08], [1, 0.35], [2, 3], [3, 7], [4, 12]], NB = 16, BW = 0.25;
  const pxs = s => { for (let i = 1; i < KN.length; i++) if (s <= KN[i][0]) { const a = KN[i - 1], b = KN[i]; return a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0]); } return 12; };
  const BCOL = Array.from({length: NB}, (_, i) => rgb(ramp(WCOL, (i + 0.5) * BW)));
  function particles() {
    cb.globalCompositeOperation = 'destination-in'; cb.fillStyle = 'rgba(0,0,0,.95)'; cb.fillRect(0, 0, W, H); cb.globalCompositeOperation = 'source-over';
    const paths = BCOL.map(() => new Path2D());
    for (const p of P) {
      const ll = map.containerPointToLatLng([p.x, p.y]), f = Analyze.field(R.W, ll.lat, ll.lng, tNow);
      if (!f || p.age++ > 90) { Object.assign(p, born(), {age: 0}); continue; }
      const s = Math.hypot(f[0], f[1]), k = s > 0 ? pxs(s) / s : 0, b = Math.min(NB - 1, Math.floor(s / BW));
      paths[b].moveTo(p.x, p.y); p.x += f[0] * k; p.y -= f[1] * k; paths[b].lineTo(p.x, p.y);
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) Object.assign(p, born(), {age: 0});
    }
    cb.lineWidth = 2; cb.lineCap = 'round'; paths.forEach((q, i) => { cb.strokeStyle = BCOL[i]; cb.stroke(q); });
    cw.clearRect(0, 0, W, H); cw.drawImage(buf, 0, 0, W, H);
  }

  // ---- 時刻 ----
  const sign = (v, d) => (v > 0 ? '+' : '') + v.toFixed(d);
  function setIdx(i, fromSlider) {
    idx = i; tNow = R.T.t[i]; const ll = [R.T.lat[i], R.T.lon[i]];
    bike.setLatLng(ll); drawTrail(); if (!fromSlider) $('slider').value = i;
    const d = new Date((tNow + R.off) * 1000); $('clock').textContent = d.toISOString().slice(11, 16);
    $('sDist').textContent = (R.T.dist[i] / 1000).toFixed(1); $('sSpd').textContent = (R.T.spd[i] * 3.6).toFixed(1); $('sAlt').textContent = R.T.alt ? R.T.alt[i].toFixed(0) : '–'; $('sPw').textContent = R.pw[i].toFixed(0);
    const set = (e, v, dg, lim) => { e.textContent = v == null ? '–' : sign(v, dg); e.className = v > lim ? 'hw-pos' : v < -lim ? 'hw-neg' : ''; };
    set($('sHw'), R.hw && R.hw[i], 1, 0.3); set($('sPl'), R.loss && R.loss[i], 0, 3);
    const f = R.W && Analyze.field(R.W, ll[0], ll[1], tNow);
    $('sWind').textContent = f ? DIRS[Math.round((Math.atan2(-f[0], -f[1]) * 180 / Math.PI + 360) / 22.5) % 16] + ' ' + Math.hypot(f[0], f[1]).toFixed(1) + ' m/s' : '–';
    if ($('follow').checked) { const q = map.latLngToContainerPoint(ll); if (q.x < W * .25 || q.x > W * .75 || q.y < H * .25 || q.y > H * .75) map.panTo(ll, {animate: false}); }
  }
  function loop(ts) {
    raf = requestAnimationFrame(loop); const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.1) : 0; lastTs = ts;
    if (playing) {
      playT += dt * +$('rate').value; const t = R.T.t, n = t.length; let k = idx;
      if (t[Math.min(k + 1, n - 1)] - playT > 120) playT = t[k + 1]; // 長い休憩は飛ばす
      while (k < n - 1 && t[k + 1] <= playT) k++;
      if (k !== idx) setIdx(k); tNow = Math.min(playT, t[n - 1]); if (k >= n - 1) setPlay(false);
    }
    if (R.W && P.length) particles();
  }
  function show(ride) { // ride: {T, W, off, pw, hw, loss, real}
    const same = R && R.T === ride.T, keep = idx; if (!map) init(); R = ride; if (!same) { setPlay(false); full = true; idx = 0; }
    const n = R.T.t.length, ll = Array.from(R.T.lat, (a, i) => [a, R.T.lon[i]]); $('slider').max = n - 1;
    const jp = inJapan(ll[0][0], ll[0][1]); if (jp) tiles.addTo(map); else tiles.remove();
    $('nomap').hidden = jp; $('wlegend').hidden = !R.W; if (!R.W) cw.clearRect(0, 0, W, H);
    document.querySelectorAll('.pwl').forEach(e => { e.textContent = R.real ? '出力' : '推定出力'; }); $('mode').options[0].textContent = '軌跡: ' + (R.real ? '出力' : '推定出力');
    if (!same) {
      line?.remove(); bike?.remove(); px = null; W = 0;
      line = L.polyline(ll, {color: '#7d8a92', weight: 3, opacity: .55, interactive: false}).addTo(map);
      bike = L.circleMarker(ll[0], {radius: 8, color: '#fff', weight: 3, fillColor: '#202020', fillOpacity: 1, pane: 'markerPane', interactive: false}).addTo(map);
      map.invalidateSize({animate: false}); map.fitBounds(line.getBounds().pad(0.08), {animate: false, maxZoom: 16});
      place();
    }
    recolor(); setIdx(same ? keep : 0); if (!raf) { lastTs = 0; raf = requestAnimationFrame(loop); }
  }
  function hide() { if (R) setPlay(false); cancelAnimationFrame(raf); raf = 0; R = null; }
  return {show, hide};
})();

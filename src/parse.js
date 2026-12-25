// 走行ファイルの読み込み（FIT / GPX / TCX、gzip・ZIP の中身も）。通信はしない。
const Parse = (() => {
  const FIT_EPOCH = 631065600;
  class RideError extends Error {}

  // ---- FIT ----
  // 使う項目だけ: record(20), session(18), sport(12)
  const REC = {253: 't', 0: 'lat', 1: 'lon', 2: 'alt', 78: 'ealt', 5: 'dist', 6: 'spd', 73: 'espd', 3: 'hr', 4: 'cad', 7: 'pw'};
  const INVALID = {0: 0xff, 1: 0x7f, 2: 0xff, 3: 0x7fff, 4: 0xffff, 5: 0x7fffffff, 6: 0xffffffff, 10: 0, 11: 0, 12: 0, 13: 0xff};
  function fitValue(dv, p, size, type, le) {
    const b = type & 0x1f; let v;
    if (b === 0 || b === 2 || b === 10 || b === 13) v = dv.getUint8(p);
    else if (b === 1) v = dv.getInt8(p);
    else if (b === 3 && size >= 2) v = dv.getInt16(p, le);
    else if ((b === 4 || b === 11) && size >= 2) v = dv.getUint16(p, le);
    else if (b === 5 && size >= 4) v = dv.getInt32(p, le);
    else if ((b === 6 || b === 12) && size >= 4) v = dv.getUint32(p, le);
    else if (b === 8 && size >= 4) { v = dv.getFloat32(p, le); return isFinite(v) ? v : null; }
    else return null;
    return v === INVALID[b] ? null : v;
  }
  function parseFit(buf) {
    const dv = new DataView(buf), recs = []; let sport = null, off = 0;
    const first = (...xs) => { for (const x of xs) if (x != null) return x; return null; };
    try {
      while (off + 12 <= dv.byteLength && dv.getUint32(off + 8, false) === 0x2e464954) {
        let p = off + dv.getUint8(off), last = 0;
        const end = Math.min(p + dv.getUint32(off + 4, true), dv.byteLength), defs = {};
        while (p < end) {
          const h = dv.getUint8(p++); let local = h & 15, ts = null;
          if (h & 0x80) { // 圧縮タイムスタンプ
            local = (h >> 5) & 3; const o = h & 31;
            ts = last - (last % 32) + o; if (o < last % 32) ts += 32; last = ts;
          } else if (h & 0x40) {
            const le = dv.getUint8(p + 1) === 0, d = {le, num: dv.getUint16(p + 2, le), f: [], skip: 0};
            const n = dv.getUint8(p + 4); p += 5;
            for (let i = 0; i < n; i++, p += 3) d.f.push([dv.getUint8(p), dv.getUint8(p + 1), dv.getUint8(p + 2)]);
            if (h & 0x20) { const m = dv.getUint8(p++); for (let i = 0; i < m; i++, p += 3) d.skip += dv.getUint8(p + 1); }
            defs[local] = d; continue;
          }
          const d = defs[local]; if (!d) throw new RideError('FITファイルが壊れています');
          const r = {};
          for (const [num, size, type] of d.f) {
            if (num === 253) { const v = fitValue(dv, p, size, type, d.le); if (v != null) { r.t = v; last = v; } }
            else if (d.num === 20) { if (REC[num]) r[REC[num]] = fitValue(dv, p, size, type, d.le); }
            else if ((d.num === 18 && num === 5) || (d.num === 12 && num === 0)) sport = first(fitValue(dv, p, size, type, d.le), sport);
            p += size;
          }
          p += d.skip;
          if (d.num !== 20) continue;
          if (r.t == null) r.t = ts;
          if (r.t == null || r.lat == null || r.lon == null) continue;
          const alt = first(r.ealt, r.alt), spd = first(r.espd, r.spd), k = 180 / 2 ** 31;
          recs.push({t: r.t + FIT_EPOCH, lat: r.lat * k, lon: r.lon * k, alt: alt == null ? null : alt / 5 - 500,
            spd: spd == null ? null : spd / 1000, dist: r.dist == null ? null : r.dist / 100,
            cad: first(r.cad), hr: first(r.hr), pw: first(r.pw)});
        }
        off = end + 2;
      }
    } catch (e) { if (!(e instanceof RangeError) || !recs.length) throw e instanceof RideError ? e : new RideError('FITファイルを読めません'); } // 途中で切れたファイルは読めた所まで使う
    // 0=generic, 2=cycling, 21=e-bike
    return {recs, other: sport != null && ![0, 2, 21].includes(sport), format: 'FIT'};
  }

  // ---- GPX / TCX ----
  const num = s => { if (s == null || s.trim() === '') return null; const v = +s; return isFinite(v) ? v : null; };
  const kid = (el, name) => { for (const c of el.children) if (c.localName === name) return c; return null; };
  const deep = (el, name) => { const x = el.getElementsByTagNameNS('*', name)[0]; return x ? x.textContent : null; };
  const time = s => { const v = Date.parse((s || '').trim()); return isNaN(v) ? null : v / 1000; };
  const NOT_BIKE = /run|walk|hik|swim|ski|row|yoga|weight/i;
  function parseXml(text) {
    const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, '').trimStart(), 'application/xml'); // Strava の TCX は先頭に空白が入ることがある
    if (doc.getElementsByTagName('parsererror').length) throw new RideError('ファイルが壊れています（XMLとして読めません）');
    const root = doc.documentElement.localName, recs = [];
    if (root === 'gpx') {
      const pts = [...doc.getElementsByTagNameNS('*', 'trkpt')];
      for (const p of pts) {
        const t = time(kid(p, 'time')?.textContent), ext = kid(p, 'extensions');
        if (t == null) continue;
        recs.push({t, lat: num(p.getAttribute('lat')), lon: num(p.getAttribute('lon')), alt: num(kid(p, 'ele')?.textContent), spd: null, dist: null,
          cad: ext && num(deep(ext, 'cad')), hr: ext && num(deep(ext, 'hr')), pw: ext && num(deep(ext, 'power') ?? deep(ext, 'PowerInWatts'))});
      }
      if (!recs.length) throw new RideError(pts.length || doc.getElementsByTagNameNS('*', 'rtept').length ? '時刻の記録がありません（ルート用のGPXは使えません）' : '走行の記録がありません');
      const trk = doc.getElementsByTagNameNS('*', 'trk')[0];
      return {recs, name: kid(trk, 'name')?.textContent.trim() || '', other: NOT_BIKE.test(kid(trk, 'type')?.textContent || ''), format: 'GPX'};
    }
    if (root === 'TrainingCenterDatabase') {
      for (const p of doc.getElementsByTagNameNS('*', 'Trackpoint')) {
        const pos = kid(p, 'Position'), t = time(kid(p, 'Time')?.textContent), ext = kid(p, 'Extensions');
        if (!pos || t == null) continue;
        recs.push({t, lat: num(deep(pos, 'LatitudeDegrees')), lon: num(deep(pos, 'LongitudeDegrees')), alt: num(kid(p, 'AltitudeMeters')?.textContent),
          dist: num(kid(p, 'DistanceMeters')?.textContent), spd: ext && num(deep(ext, 'Speed')), cad: num(kid(p, 'Cadence')?.textContent),
          hr: num(kid(p, 'HeartRateBpm')?.textContent), pw: ext && num(deep(ext, 'Watts'))});
      }
      const act = doc.getElementsByTagNameNS('*', 'Activity')[0];
      return {recs, other: NOT_BIKE.test(act?.getAttribute('Sport') || ''), format: 'TCX'};
    }
    throw new RideError('FIT / GPX / TCX ではありません');
  }

  // ---- 5秒間隔にそろえる ----
  const RAD = Math.PI / 180;
  function haversine(a, b, c, d) {
    const x = Math.sin((c - a) * RAD / 2) ** 2 + Math.cos(a * RAD) * Math.cos(c * RAD) * Math.sin((d - b) * RAD / 2) ** 2;
    return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function normalize(p) {
    if (p.other) throw new RideError('自転車以外の記録なので読み飛ばしました');
    const rs = p.recs.filter(r => r.lat != null && r.lon != null && Math.abs(r.lat) <= 90 && Math.abs(r.lon) <= 180 && (r.lat || r.lon)).sort((a, b) => a.t - b.t);
    if (rs.length < 2) throw new RideError('位置の記録がありません（屋内ライドなど）');
    const t0 = Math.round(rs[0].t), step = Math.max(5, Math.ceil((rs[rs.length - 1].t - t0) / 6000)); // 長いライドは間引きを粗くする
    const k = []; let bin = -1;
    for (const r of rs) { const b = Math.floor((r.t - t0) / step); if (b !== bin) { bin = b; k.push(r); } }
    const n = k.length, has = f => k.some(r => r[f] != null);
    const T = {t: new Float64Array(n), lat: new Float64Array(n), lon: new Float64Array(n), dist: new Float32Array(n), spd: new Float32Array(n),
      alt: has('alt') ? new Float32Array(n) : null, cad: has('cad') ? new Float32Array(n) : null, hr: has('hr') ? new Float32Array(n) : null, pw: null, step};
    for (let i = 0; i < n; i++) { T.t[i] = Math.round(k[i].t); T.lat[i] = k[i].lat; T.lon[i] = k[i].lon; }
    // 距離: 記録があればそれを、なければ位置から計算（止まっている間の GPS の揺れは足さない）
    let ok = k.filter(r => r.dist != null).length > n * 0.9;
    if (ok) { let d = 0; for (let i = 0; i < n; i++) { if (k[i].dist != null) d = Math.max(d, k[i].dist); T.dist[i] = d; } ok = d > 0; }
    if (!ok) { let d = 0, a = 0; T.dist[0] = 0; for (let i = 1; i < n; i++) { const s = haversine(k[a].lat, k[a].lon, k[i].lat, k[i].lon); if (s > 3) { d += s; a = i; } T.dist[i] = d; } }
    if (T.dist[n - 1] < 500) throw new RideError('走行距離が短すぎます（500 m 未満）');
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      T.spd[i] = k[i].spd != null ? k[i].spd : (T.dist[b] - T.dist[a]) / Math.max(1, T.t[b] - T.t[a]);
    }
    if (T.alt) { let v = k.find(r => r.alt != null).alt; for (let i = 0; i < n; i++) { if (k[i].alt != null) v = k[i].alt; T.alt[i] = v; } }
    for (const f of ['cad', 'hr']) if (T[f]) for (let i = 0; i < n; i++) T[f][i] = k[i][f] || 0;
    // パワーは変動が大きいので、間引く前の全記録を区間平均にする
    if (rs.some(r => r.pw > 0)) {
      T.pw = new Float32Array(n); let j = 0;
      for (let i = 0; i < n; i++) { const e = i < n - 1 ? k[i + 1].t : Infinity; let s = 0, c = 0; for (; j < rs.length && rs[j].t < e; j++) if (rs[j].pw != null) { s += rs[j].pw; c++; } T.pw[i] = c ? s / c : 0; }
    }
    return T;
  }

  // ---- gzip / ZIP ----
  const inflate = (blob, kind) => new Response(blob.stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer();
  async function* unzip(file) {
    const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
    const base = Math.max(0, file.size - 65577), tail = await view(base, file.size);
    let e = tail.byteLength - 22; while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new RideError('ZIPファイルが壊れています');
    let size = tail.getUint32(e + 12, true), off = tail.getUint32(e + 16, true);
    if (off === 0xffffffff || size === 0xffffffff || tail.getUint16(e + 10, true) === 0xffff) { // 4GB超などの ZIP64
      const loc = e - 20; if (loc < 0 || tail.getUint32(loc, true) !== 0x07064b50) throw new RideError('このZIPは読めません。展開してからドロップしてください');
      const at = Number(tail.getBigUint64(loc + 8, true)), z = await view(at, at + 56);
      size = Number(z.getBigUint64(40, true)); off = Number(z.getBigUint64(48, true));
    }
    const cd = await view(off, off + size), dec = new TextDecoder();
    for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50;) {
      const flag = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true), nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
      let cs = cd.getUint32(p + 20, true), lo = cd.getUint32(p + 42, true); const us = cd.getUint32(p + 24, true);
      const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nl));
      for (let x = p + 46 + nl, xe = x + xl; x + 4 <= xe;) { // ZIP64 の追加情報
        const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true); let q = x + 4;
        if (id === 1) { if (us === 0xffffffff) q += 8; if (cs === 0xffffffff) { cs = Number(cd.getBigUint64(q, true)); q += 8; } if (lo === 0xffffffff) lo = Number(cd.getBigUint64(q, true)); }
        x += 4 + len;
      }
      p += 46 + nl + xl + cl;
      if (/(^|\/)(__MACOSX\/|\._)/.test(name) || !/\.(fit|gpx|tcx)(\.gz)?$|\.zip$/i.test(name)) continue;
      yield {name: name.split('/').pop(), open: async () => {
        if (flag & 1) throw new RideError('パスワード付きのZIPは読めません');
        const h = await view(lo, lo + 30), s = lo + 30 + h.getUint16(26, true) + h.getUint16(28, true), body = file.slice(s, s + cs);
        if (method === 0) return body;
        if (method === 8) return new Blob([await inflate(body, 'deflate-raw')]);
        throw new RideError('このZIPの圧縮方式は読めません');
      }};
    }
  }
  // 1つのファイルから {name, track, title, format} か {name, error} を順に返す。中身で形式を判定する
  async function* readFile(name, blob, depth = 0) {
    try {
      const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      if (head[0] === 0x50 && head[1] === 0x4b) {
        if (depth > 2) return; let any = false;
        for await (const e of unzip(blob)) {
          any = true; let b; try { b = await e.open(); } catch (err) { yield {name: e.name, error: message(err)}; continue; }
          yield* readFile(e.name, b, depth + 1);
        }
        if (!any) yield {name, error: 'ZIPの中に FIT / GPX / TCX がありません'};
        return;
      }
      if (head[0] === 0x1f && head[1] === 0x8b) { yield* readFile(name.replace(/\.gz$/i, ''), new Blob([await inflate(blob, 'gzip')]), depth + 1); return; }
      const fit = String.fromCharCode(...head.slice(8, 12)) === '.FIT';
      const p = fit ? parseFit(await blob.arrayBuffer()) : parseXml(await blob.text());
      yield {name, track: normalize(p), title: p.name || '', format: p.format};
    } catch (err) { yield {name, error: message(err)}; }
  }
  function message(err) { if (!(err instanceof RideError)) console.error(err); return err instanceof RideError ? err.message : '読み込めませんでした'; }
  return {readFile, haversine};
})();

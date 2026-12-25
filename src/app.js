(async () => {
  const $ = id => document.getElementById(id), esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const DEF = {mass: 75, cda: 0.32, crr: 0.005};
  let cfg = {...DEF}; try { cfg = {...DEF, ...JSON.parse(localStorage.getItem('velo-ride-lab') || '{}')}; } catch (e) { /* 保存できない環境 */ }
  const rides = new Map(); let sort = {k: 'start', desc: true}, current = null;

  // ---- 一覧 ----
  const local = (r, a, b) => new Date((r.start + r.off) * 1000).toISOString().slice(a, b);
  const hm = h => { const m = Math.round(h * 60); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
  const COLS = [['dist', '距離', 'km', 1], ['mt', '移動時間', '', hm], ['avg', '平均', 'km/h', 1], ['max', '最高', 'km/h', 1], ['cad', 'ケイデンス', 'rpm', 0], ['gain', '獲得標高', 'm', 0],
    ['pw', '出力', 'W', 0], ['nowind', '無風換算', 'km/h', 1], ['ws', '平均風速', 'm/s', 1], ['hw', '向かい風成分', 'm/s', 2], ['tw', '風の時間差', '分', 1]];
  $('head').innerHTML = '<th class="rk">#</th><th data-k="start">日付</th><th data-k="title">名前</th>' + COLS.map(c => `<th data-k="${c[0]}">${c[1]}<small>${c[2]}</small></th>`).join('') + '<th><span class="sr">削除</span></th>';
  const val = (r, k) => k === 'start' ? r.start : k === 'title' ? r.title : r.sum[k];
  function render() {
    const rs = [...rides.values()].sort((a, b) => {
      const x = val(a, sort.k), y = val(b, sort.k); if (x == null || x === '') return y == null || y === '' ? b.start - a.start : 1; if (y == null || y === '') return -1;
      const d = typeof x === 'string' ? x.localeCompare(y) : x - y; return sort.desc ? -d : d;
    });
    $('rows').innerHTML = rs.map((r, i) => `<tr${i < 3 ? ' class="top"' : ''}><td class="rk">${i + 1}</td><td><a href="#${r.id}">${local(r, 0, 10).replaceAll('-', '.')}</a> <small>${local(r, 11, 16)}</small></td><td class="nm" title="${esc(r.title || r.file)}">${esc(r.title || '–')}</td>`
      + COLS.map(([k, , , d]) => { const v = r.sum[k]; let s = v == null ? '–' : typeof d === 'function' ? d(v) : v.toFixed(d);
        if (v == null && r.wind === 'wait' && ['nowind', 'ws', 'hw', 'tw'].includes(k)) s = '<i>…</i>'; if (k === 'pw' && r.sum.real) s += '<sup>実測</sup>'; return `<td${sort.k === k ? ' class="on"' : ''}>${s}</td>`; }).join('')
      + `<td><button class="del" data-id="${r.id}" aria-label="${local(r, 0, 10)} のライドを削除">×</button></td></tr>`).join('');
    document.querySelectorAll('#head th[data-k]').forEach(h => { h.tabIndex = 0; if (h.dataset.k === sort.k) h.setAttribute('aria-sort', sort.desc ? 'descending' : 'ascending'); else h.removeAttribute('aria-sort'); });
    $('list').hidden = !rs.length; $('empty').hidden = !!rs.length; $('count').textContent = rs.length;
  }
  $('head').onclick = e => { const k = e.target.closest('th')?.dataset.k; if (!k) return; sort = {k, desc: sort.k === k ? !sort.desc : k !== 'title'}; render(); };
  $('head').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const k = e.target.dataset.k; e.target.click(); document.querySelector(`#head th[data-k="${k}"]`)?.focus(); } };
  $('rows').onclick = async e => {
    const id = e.target.dataset.id; if (!id || !confirm('このライドを一覧から削除しますか？（元のファイルは消えません）')) return;
    rides.delete(id); render(); await Store.remove([id]);
  };
  $('clear').onclick = async () => { if (!confirm(`${rides.size}件のライドをすべてこのブラウザから削除しますか？（元のファイルは消えません）`)) return; const ids = [...rides.keys()]; rides.clear(); render(); await Store.remove(ids); };

  // ---- 読み込み ----
  let chain = Promise.resolve();
  const add = files => { chain = chain.then(() => load(files)).catch(e => { console.error(e); $('status').textContent = '読み込み中に問題が起きました: ' + e.message; }); return chain; };
  async function addTrack(id, T, info) {
    const meta = {id, start: T.t[0], off: -new Date(T.t[0] * 1000).getTimezoneOffset() * 60, ...info, sum: Analyze.run(T, null, cfg).sum, wind: 'wait'};
    await Store.put(meta, {id, T, W: null}); rides.set(id, meta); return meta;
  }
  async function load(files) {
    let ok = 0, dup = 0, seen = 0; const bad = []; let last = 0;
    for (const f of files) for await (const r of Parse.readFile(f.name, f)) {
      seen++;
      if (r.error) bad.push(r); else {
        const s = r.track.t[0], d = r.track.dist[r.track.dist.length - 1] / 1000;
        if ([...rides.values()].some(x => Math.abs(x.start - s) < 120 && Math.abs(x.sum.dist - d) < Math.max(0.5, d * 0.03))) dup++;
        else { let id = 'r' + s; while (rides.has(id)) id += 'b'; await addTrack(id, r.track, {title: r.title, file: r.name, format: r.format}); ok++; }
      }
      if (performance.now() - last > 200) { $('status').textContent = `読み込み中… ${seen}件`; if (ok) render(); await new Promise(r => setTimeout(r)); last = performance.now(); }
    }
    render();
    $('status').textContent = [ok && `${ok}件を追加しました`, dup && `${dup}件は読み込み済みでした`, bad.length && `${bad.length}件は読み込めませんでした`].filter(Boolean).join('、') || '読み込めるファイルがありませんでした';
    $('errors').hidden = !bad.length; $('errlist').innerHTML = bad.slice(0, 200).map(b => `<li>${esc(b.name)}<span>${esc(b.error)}</span></li>`).join('');
    fetchWind();
  }
  $('file').onchange = $('dir').onchange = e => { const fs = pick([...e.target.files], e.target.id === 'dir'); add(fs); e.target.value = ''; };
  $('pick').onclick = () => $('file').click(); $('pickdir').onclick = () => $('dir').click();
  const pick = (fs, dir) => dir ? fs.filter(f => /\.(fit|gpx|tcx)(\.gz)?$|\.zip$/i.test(f.name)) : fs;
  let depth = 0; const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', e => { if (hasFiles(e)) { e.preventDefault(); depth++; document.body.classList.add('drag'); } });
  addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; document.body.classList.remove('drag'); } });
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('drop', async e => {
    if (!hasFiles(e)) return; e.preventDefault(); depth = 0; document.body.classList.remove('drag'); location.hash = '';
    const ents = [...e.dataTransfer.items].map(i => i.webkitGetAsEntry?.()), files = [...e.dataTransfer.files], out = []; let blocked = false;
    async function walk(d) { const rd = d.createReader(); for (;;) { const es = await new Promise((a, b) => rd.readEntries(a, b)); if (!es.length) return; for (const x of es) if (x.isDirectory) await walk(x); else out.push(await new Promise((a, b) => x.file(a, b))); } }
    for (let i = 0; i < files.length; i++) if (ents[i]?.isDirectory) { try { await walk(ents[i]); } catch (err) { blocked = true; } } else out.push(files[i]);
    if (blocked && !out.length) { $('status').textContent = 'このブラウザではフォルダをドロップできません。「フォルダを選ぶ」から選んでください'; return; }
    add(ents.some(x => x?.isDirectory) ? pick(out, true) : out);
  });

  // ---- 風の取得（新しいライドから順に1件ずつ） ----
  let busy = false, failed = false;
  async function fetchWind() {
    if (busy) return; busy = true; failed = false; $('retry').hidden = true;
    try {
      for (;;) {
        const wait = [...rides.values()].filter(r => r.wind === 'wait').sort((a, b) => b.start - a.start); if (!wait.length) break;
        const r = wait.find(x => x.id === current) || wait[0]; $('wstatus').textContent = `風を取得中… 残り${wait.length}件`;
        const rec = await Store.track(r.id), W = await Wind.load(rec.T);
        if (!rides.has(r.id)) continue; // 取得中に削除された
        rec.W = W; r.wind = W ? W.src : 'none'; if (W) r.off = W.off; r.sum = Analyze.run(rec.T, W, cfg).sum;
        await Store.put(r, rec); render(); if (current === r.id) open(r.id);
      }
      $('wstatus').textContent = '';
    } catch (e) {
      console.warn(e); failed = true; $('retry').hidden = false;
      $('wstatus').textContent = e instanceof Wind.Limit ? '風データの無料枠の上限に達しました。1時間ほど（1日の上限のときは翌日まで）待ってから再開してください' : '風データを取得できませんでした。ネット接続を確認して再開してください';
      if (current) windNote();
    }
    busy = false;
  }
  $('retry').onclick = fetchWind; addEventListener('online', () => { if (failed) fetchWind(); });

  // ---- 自転車の設定 ----
  for (const k of ['mass', 'cda', 'crr']) $(k).value = cfg[k];
  $('cfg').onchange = async () => {
    for (const k of ['mass', 'cda', 'crr']) { const e = $(k), v = +e.value; if (v >= +e.min && v <= +e.max) cfg[k] = v; else e.value = cfg[k]; }
    try { localStorage.setItem('velo-ride-lab', JSON.stringify(cfg)); } catch (e) { /* 保存できない環境 */ }
    chain = chain.then(async () => { for (const r of rides.values()) { const x = await Store.track(r.id); r.sum = Analyze.run(x.T, x.W, cfg).sum; await Store.put(r); } render(); $('status').textContent = '新しい設定で計算し直しました'; });
  };

  // ---- 風のマップ ----
  function windNote() { const r = rides.get(current); $('msrc').textContent = r.wind === 'wait' ? (failed ? '風データを取得できていません' : '風データを取得中…') : r.wind === 'none' ? 'この日・この場所の風データはありません' : '風: Open-Meteo（' + r.wind + '）地上10m'; }
  async function open(id) {
    const r = rides.get(id), x = r && await Store.track(id); if (!x || location.hash.slice(1) !== id) { if (!r) location.hash = ''; return; }
    current = id; document.body.classList.add('mapview'); const a = Analyze.run(x.T, x.W, cfg), s = a.sum;
    $('mtitle').textContent = local(r, 0, 16).replace('T', ' ').replaceAll('-', '.') + (r.title ? '　' + r.title : ''); windNote();
    $('msum').textContent = `${s.dist.toFixed(1)} km ／ ${hm(s.mt)} ／ 平均 ${s.avg.toFixed(1)} km/h` + (s.nowind ? `（無風なら ${s.nowind.toFixed(1)}）／ 風の時間差 ${s.tw > 0 ? '+' : ''}${s.tw.toFixed(1)} 分` : '');
    WindMap.show({T: x.T, W: x.W, off: r.off, pw: Analyze.smooth(a.pw, 5), hw: a.hw, loss: a.loss && Analyze.smooth(a.loss, 5), real: s.real});
    if (r.wind === 'wait') fetchWind();
  }
  function route() { const h = location.hash.slice(1); if (rides.has(h)) open(h); else { if (current) { WindMap.hide(); current = null; document.body.classList.remove('mapview'); } if (h === 'help' || h === 'ai') $(h).scrollIntoView(); } }
  addEventListener('hashchange', route);

  // ---- サンプル: 諏訪湖を2周する架空のライド ----
  $('sample').onclick = () => { chain = chain.then(async () => {
    const t0 = Math.floor((Date.now() / 1000 + 32400) / 86400) * 86400 - 86400, // 日本時間で昨日の9時
       id = 'r' + t0; if (rides.has(id)) { location.hash = id; return; }
    const C = SAMPLE.map(p => [p[0] / 1e5, p[1] / 1e5]), cum = [0], m = C.length; for (let i = 1; i <= m; i++) cum.push(cum[i - 1] + Parse.haversine(...C[i - 1], ...C[i % m]));
    const lap = cum[m], T = {t: [], lat: [], lon: [], dist: [], spd: [], alt: [], cad: [], hr: null, pw: null, step: 5};
    for (let t = 0, s = 0; s < lap * 2; t += 5) {
      const q = s % lap; let i = 0; while (cum[i + 1] <= q) i++; const f = (q - cum[i]) / (cum[i + 1] - cum[i]), a = C[i], b = C[(i + 1) % m];
      const v = Math.max(3, 6.9 + Math.sin(s / 700) * .8 + Math.sin(s / 173) * .5) * Math.min(1, (t + 5) / 25);
      T.t.push(t0 + t); T.lat.push(a[0] + (b[0] - a[0]) * f); T.lon.push(a[1] + (b[1] - a[1]) * f); T.dist.push(s); T.spd.push(v); T.alt.push(761 + Math.sin(q / lap * 6.283) * 2); T.cad.push(Math.round(70 + v * 2)); s += v * 5;
    }
    for (const k of ['t', 'lat', 'lon']) T[k] = Float64Array.from(T[k]); for (const k of ['dist', 'spd', 'alt', 'cad']) T[k] = Float32Array.from(T[k]);
    await addTrack(id, T, {title: 'サンプル（架空のライド）', file: '', format: ''}); render(); location.hash = id; fetchWind();
  }).catch(console.error); };
  $('copy').onclick = async () => { const t = $('prompt'); try { await navigator.clipboard.writeText(t.value); } catch (e) { t.select(); document.execCommand('copy'); } $('copy').textContent = 'コピーしました'; setTimeout(() => { $('copy').textContent = '文をコピー'; }, 2000); };

  if (!await Store.open()) { $('nostore').hidden = false; }
  for (const r of await Store.all()) rides.set(r.id, r);
  document.documentElement.dataset.ready = '1'; render(); route(); fetchWind();
})();

/* =========================================================
 * 水準測量電卓 — SIMA読み込み（路線データ・座標データ）
 * 路線レコード（F00〜F99）はメーカーによって項目が違うため、寛容に読む。
 *   F00 路線開始（路線番号, 路線名）
 *   B01/B03 構成点（点番号, 点名, [単距離], [追加距離] …）
 *   B04 幅杭（読み飛ばす）
 *   A01 座標（点番号, 点名, X, Y, H）
 * 路線レコードが無いときは、座標データ（A01）を記載順の測点として使う。
 * ========================================================= */
(function (global) {
  'use strict';

  /** 文字コード判定（UTF-8で読めなければShift_JIS） */
  function decode(buf) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch (e) {
      return new TextDecoder('shift_jis').decode(buf);
    }
  }

  function num(s) {
    if (s === undefined || s === null) return null;
    const t = String(s).trim();
    if (t === '' || !/^[-+]?\d*\.?\d+([eE][-+]?\d+)?$/.test(t)) return null;
    return Number(t);
  }

  /** 測点名から追加距離を推定（NO.5+12.3 → 112.3m、ピッチ20m） */
  function chainFromName(name, pitch) {
    const m = String(name)
      .replace(/[０-９．＋]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .match(/^\s*(?:NO|No|no|Ｎｏ|ＮＯ)?\.?\s*(\d+)\s*(?:\+\s*(\d+(?:\.\d+)?))?\s*$/);
    if (!m) return null;
    return Number(m[1]) * pitch + (m[2] ? Number(m[2]) : 0);
  }

  function monotone(arr) {
    for (let i = 1; i < arr.length; i++) if (!(arr[i] >= arr[i - 1] - 1e-6)) return false;
    return true;
  }

  function parse(text) {
    const lines = text.split(/\r?\n/);
    const coords = new Map(); // 点番号 → {name,x,y,z}
    const coordsByName = new Map();
    const coordOrder = [];
    const routes = [];
    let siteName = '';
    let cur = null;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const f = line.split(',').map((s) => s.trim());
      const code = f[0].toUpperCase();
      if (code === 'G00') {
        siteName = f[2] || f[1] || '';
      } else if (code === 'A01') {
        const p = { no: f[1], name: f[2] || f[1], x: num(f[3]), y: num(f[4]), z: num(f[5]) };
        coords.set(p.no, p);
        if (!coordsByName.has(p.name)) coordsByName.set(p.name, p);
        coordOrder.push(p);
      } else if (code === 'F00') {
        cur = { name: f[2] || (f[1] ? '路線' + f[1] : '路線' + (routes.length + 1)), raw: [] };
        routes.push(cur);
      } else if (code === 'F99') {
        cur = null;
      } else if (cur && (code === 'B01' || code === 'B03')) {
        cur.raw.push({ code, no: f[1], name: f[2], nums: f.slice(3).map(num).filter((v) => v !== null) });
      }
    }

    const out = [];
    for (const r of routes) {
      // 同じ点が B01 と B03 の両方に出るときは1つにまとめる
      const pts = [];
      const seen = new Map();
      for (const rec of r.raw) {
        const key = (rec.no || '') + '|' + (rec.name || '');
        let p = seen.get(key);
        if (!p) {
          const c = (rec.no && coords.get(rec.no)) || (rec.name && coordsByName.get(rec.name)) || null;
          p = { name: rec.name || (c && c.name) || rec.no, x: c ? c.x : null, y: c ? c.y : null, nums: [] };
          seen.set(key, p);
          pts.push(p);
        }
        if (rec.code === 'B03' && rec.nums.length) p.nums = rec.nums;
      }
      if (pts.length) out.push({ name: r.name, points: finishChain(pts) });
    }

    // 路線レコードが無い：座標データを記載順に
    if (out.length === 0 && coordOrder.length) {
      out.push({
        name: '座標データ（' + coordOrder.length + '点）',
        points: finishChain(coordOrder.map((c) => ({ name: c.name, x: c.x, y: c.y, nums: [] }))),
        fromCoords: true,
      });
    }
    return { siteName, routes: out };
  }

  /** 追加距離を決める：B03の値 → 座標からの累加 → 測点名から推定 */
  function finishChain(pts) {
    let chain = null;
    let source = null;
    // B03 の最後の数値を追加距離とみなし、単調増加なら採用
    if (pts.every((p) => p.nums.length)) {
      const cand = pts.map((p) => p.nums[p.nums.length - 1]);
      if (monotone(cand) && cand[cand.length - 1] > cand[0]) {
        chain = cand;
        source = 'SIMA';
      }
    }
    if (!chain && pts.every((p) => p.x !== null && p.y !== null)) {
      chain = [0];
      for (let i = 1; i < pts.length; i++) {
        chain.push(chain[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      }
      source = '座標';
    }
    if (!chain) {
      const cand = pts.map((p) => chainFromName(p.name, 20));
      if (cand.every((v) => v !== null) && monotone(cand)) {
        chain = cand;
        source = '測点名';
      }
    }
    return pts.map((p, i) => ({
      name: p.name,
      chain: chain ? Math.round(chain[i] * 1000) / 1000 : null,
      src: source,
    }));
  }

  global.Sima = { decode, parse, chainFromName };
})(window);

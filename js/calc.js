/* =========================================================
 * 水準測量電卓 — 計算ロジック
 *   IH（機械高） = GH（その点の地盤高） + BS（後視）
 *   GH（地盤高） = IH（直前の機械高） − FS（前視）
 *   BSを入れずにFSを続けると、同じIHからの中間点になります。
 * ========================================================= */
(function (global) {
  'use strict';

  /** 内部の計算は0.1mm（小数4桁）で丸めて誤差の蓄積を防ぐ */
  function r4(x) {
    if (x === null || x === undefined || !Number.isFinite(x)) return null;
    return Math.round(x * 10000) / 10000;
  }

  function has(v) {
    return v !== null && v !== undefined && Number.isFinite(v);
  }

  function fmt(v, d) {
    return has(v) ? v.toFixed(d) : '---';
  }

  function signed(v, d) {
    if (!has(v)) return '---';
    const s = v.toFixed(d);
    return v > 0 && Number(s) !== 0 ? '+' + s : s.replace(/^-(0\.0+)$/, '$1');
  }

  /** 1路線分（測点順に並んだ配列）のIH・GHを再計算する */
  function recalcRoute(list) {
    let prevIH = null;
    return list.map((src, i) => {
      const o = { ...src };
      if (has(o.fs) && prevIH !== null) {
        o.gh = r4(prevIH - o.fs);
      } else if (i > 0 && has(o.fs) && prevIH === null) {
        o.gh = null; // 機械高が決まっていない前視
      }
      if (has(o.bs)) {
        o.ih = has(o.gh) ? r4(o.gh + o.bs) : null;
        prevIH = o.ih;
      } else {
        o.ih = null;
      }
      return o;
    });
  }

  function byRoute(list, route) {
    return list.filter((o) => (o.route || 'outward') === route);
  }

  /** 往路・復路それぞれ再計算して連結 */
  function recalcAll(list) {
    return [...recalcRoute(byRoute(list, 'outward')), ...recalcRoute(byRoute(list, 'return'))];
  }

  /** 中間点（中間視）か：前視があり、後視がなく、路線の最後でもない点 */
  function isIntermediate(list, i) {
    const o = list[i];
    return i > 0 && i < list.length - 1 && has(o.fs) && !has(o.bs);
  }

  /** 路線の集計（ΣFSは移器点と到達点の前視だけ。中間視は含めない） */
  function summarize(list) {
    if (!list || list.length === 0) return null;
    const bs = list.filter((o) => has(o.bs)).map((o) => o.bs);
    const fs = list.filter((o, i) => has(o.fs) && !isIntermediate(list, i)).map((o) => o.fs);
    const ifsCount = list.filter((o, i) => isIntermediate(list, i)).length;
    const gh = list.filter((o) => has(o.gh)).map((o) => o.gh);
    const bsSum = r4(bs.reduce((a, b) => a + b, 0));
    const fsSum = r4(fs.reduce((a, b) => a + b, 0));
    return {
      count: list.length,
      bsSum,
      fsSum,
      bsCount: bs.length,
      fsCount: fs.length,
      ifsCount,
      diff: r4(bsSum - fsSum),
      startGH: gh.length > 0 ? gh[0] : null,
      endGH: gh.length > 1 ? gh[gh.length - 1] : null,
    };
  }

  /** 電卓画面の状態（その路線の記録から導く） */
  function routeState(routeList) {
    if (routeList.length === 0) {
      return { empty: true, currentIH: null, currentGH: null, last: null, nextNo: 0 };
    }
    const last = routeList[routeList.length - 1];
    let currentIH = null;
    for (let i = routeList.length - 1; i >= 0; i--) {
      if (has(routeList[i].bs)) {
        currentIH = routeList[i].ih;
        break;
      }
    }
    return {
      empty: false,
      currentIH,
      currentGH: last.gh,
      last,
      nextNo: last.point_no + 1,
    };
  }

  /* ---------------------------------------------------------
   * Excel「観測データ」シートの内容を組み立てる
   * プレビュー表示とExcel出力の両方でこの結果を使う
   * セル: {v: 値, f: 数式(先頭=なし), z: 書式, bold, big}
   * --------------------------------------------------------- */
  const HEADERS = ['測点', '後視 BS (m)', '機械高 IH (m)', '前視 FS (m)', '中間視 IFS (m)', '地盤高 GH (m)', '備考'];

  function buildDataSheet(outward, ret, decimals) {
    const z = '0.' + '0'.repeat(decimals);
    const rows = []; // rows[i] = 6要素の配列（Excelの行番号は i+1）
    const blank = () => [null, null, null, null, null, null, null];
    const marks = {};

    function section(title, list, key) {
      rows.push([{ v: title, bold: true, big: true }, null, null, null, null, null, null]);
      rows.push(HEADERS.map((h) => ({ v: h, bold: true, head: true })));
      const first = rows.length + 1;
      let ihRow = -1;
      list.forEach((o, i) => {
        const r = rows.length + 1;
        const row = blank();
        const ifs = isIntermediate(list, i);
        const fsCol = ifs ? 'E' : 'D';
        row[0] = { v: o.point_name || `No.${o.point_no}` };
        if (has(o.bs)) row[1] = { v: o.bs, z, kind: 'bs' };
        if (has(o.fs)) row[ifs ? 4 : 3] = { v: o.fs, z, kind: ifs ? 'ifs' : 'fs' };
        // GH
        if (i === 0 && !has(o.fs)) {
          if (has(o.gh)) row[5] = { v: o.gh, z, kind: 'gh', fixed: true };
        } else if (has(o.fs) && ihRow > 0) {
          row[5] = { v: o.gh, f: `C${ihRow}-${fsCol}${r}`, z, kind: 'gh' };
        } else if (has(o.gh)) {
          row[5] = { v: o.gh, z, kind: 'gh' };
        }
        // IH
        if (has(o.bs)) {
          row[2] = { v: o.ih, f: `F${r}+B${r}`, z, kind: 'ih' };
          ihRow = r;
        }
        if (o.note) row[6] = { v: o.note };
        rows.push(row);
      });
      const last = rows.length;
      const s = summarize(list);
      rows.push(blank());
      const sumRow = rows.length + 1;
      const r1 = blank();
      r1[0] = { v: key === 'out' ? '往路合計' : '復路合計', bold: true };
      r1[1] = { v: s.bsSum, f: `SUM(B${first}:B${last})`, z, bold: true };
      r1[3] = { v: s.fsSum, f: `SUM(D${first}:D${last})`, z, bold: true };
      rows.push(r1);
      const diffRow = rows.length + 1;
      const r2 = blank();
      r2[0] = { v: 'ΣBS − ΣFS', bold: true };
      r2[1] = { v: s.diff, f: `B${sumRow}-D${sumRow}`, z, bold: true };
      // 検算：到達GH − 出発GH（ΣBS−ΣFS と一致するはず）
      if (list.length > 1 && has(list[0].gh) && has(list[list.length - 1].gh)) {
        r2[5] = { v: r4(list[list.length - 1].gh - list[0].gh), f: `F${last}-F${first}`, z };
        r2[6] = { v: '← 到達GH−出発GH（検算）' };
      }
      rows.push(r2);
      marks[key] = { sumRow, diffRow, first, last, summary: s };
    }

    section('【往路（OUTWARD）】', outward, 'out');
    if (ret.length > 0) {
      rows.push(blank());
      rows.push(blank());
      section('【復路（RETURN）】', ret, 'ret');
      rows.push(blank());
      rows.push(blank());
      rows.push([{ v: '【往復差】', bold: true, big: true }, null, null, null, null, null, null]);
      rows.push(['', 'ΣBS', 'ΣFS', 'ΣBS−ΣFS', '出発GH', '到達GH', ''].map((h) => ({ v: h, bold: true, head: true })));
      const o = marks.out;
      const t = marks.ret;
      const oRow = rows.length + 1;
      rows.push([
        { v: '往路' },
        { v: o.summary.bsSum, f: `B${o.sumRow}`, z },
        { v: o.summary.fsSum, f: `D${o.sumRow}`, z },
        { v: o.summary.diff, f: `B${o.diffRow}`, z },
        o.summary.startGH !== null ? { v: o.summary.startGH, z } : null,
        o.summary.endGH !== null ? { v: o.summary.endGH, z } : null,
        null,
      ]);
      const tRow = rows.length + 1;
      rows.push([
        { v: '復路' },
        { v: t.summary.bsSum, f: `B${t.sumRow}`, z },
        { v: t.summary.fsSum, f: `D${t.sumRow}`, z },
        { v: t.summary.diff, f: `B${t.diffRow}`, z },
        t.summary.startGH !== null ? { v: t.summary.startGH, z } : null,
        t.summary.endGH !== null ? { v: t.summary.endGH, z } : null,
        null,
      ]);
      rows.push(blank());
      rows.push([
        { v: '往復差', bold: true },
        { v: r4(o.summary.diff + t.summary.diff), f: `D${oRow}+D${tRow}`, z, bold: true },
        null,
        null,
        null,
        null,
        null,
      ]);
    }
    return { rows, marks };
  }


  /* ---------------------------------------------------------
   * 往復観測値の較差の許容範囲（作業規程の準則）
   *   1級 2.5mm√S ／ 2級 5mm√S ／ 3級 10mm√S ／ 4級 20mm√S
   *   S は観測距離（片道、km単位）
   * 簡易水準測量は準則では往復観測の対象外のため、
   * 環閉合差の 40mm√S を参考値として使う。
   * --------------------------------------------------------- */
  const GRADES = [
    { id: '1', label: '1級水準測量', coef: 2.5 },
    { id: '2', label: '2級水準測量', coef: 5 },
    { id: '3', label: '3級水準測量', coef: 10 },
    { id: '4', label: '4級水準測量', coef: 20 },
    { id: 'simple', label: '簡易水準測量（参考：40mm√S）', coef: 40 },
    { id: 'fixed', label: '任意の固定値（mm）', coef: null },
  ];

  function gradeOf(id) {
    return GRADES.find((g) => g.id === String(id)) || GRADES[2];
  }

  /** 許容範囲（mm）。Sが無いと計算できないときは null */
  function tolerance(gradeId, sKm, fixedMm) {
    const g = gradeOf(gradeId);
    if (g.coef === null) {
      return { grade: g, mm: Number(fixedMm) || 0, formula: `${Number(fixedMm) || 0} mm（固定）` };
    }
    if (!(sKm > 0)) return { grade: g, mm: null, formula: `${g.coef}mm√S` };
    const mm = g.coef * Math.sqrt(sKm);
    return { grade: g, mm, formula: `${g.coef}mm×√${trimNum(sKm)}` };
  }

  function trimNum(v) {
    return String(Math.round(v * 1000) / 1000);
  }

  /* ---------------------------------------------------------
   * 測点名の自動送り
   *   SIMAの路線にある名前 → その次の測点
   *   NO.3 / TP1 / KBM-2 など末尾が数字 → 数字を1つ進める
   *   NO.3+12.5 のようなプラス杭 → NO.4
   * --------------------------------------------------------- */
  function nextName(name, simaNames) {
    const n = String(name || '').trim();
    if (simaNames && simaNames.length) {
      const i = simaNames.indexOf(n);
      if (i >= 0 && i < simaNames.length - 1) return simaNames[i + 1];
    }
    const plus = n.match(/^(.*?\d+)\s*\+\s*[\d.]+$/);
    const base = plus ? plus[1] : n;
    const m = base.match(/^(.*?)(\d+)$/);
    if (m) {
      const width = m[2].length;
      const next = String(Number(m[2]) + 1);
      return m[1] + (m[2].startsWith('0') ? next.padStart(width, '0') : next);
    }
    return null;
  }

  /** 路線SIMAの追加距離から片道の観測距離S（km）を推定 */
  function distanceFromSima(list, simaPoints) {
    if (!simaPoints || !simaPoints.length) return null;
    const map = new Map(simaPoints.filter((p) => p.chain !== null).map((p) => [p.name, p.chain]));
    const ch = list.map((o) => map.get(o.point_name)).filter((v) => v !== undefined);
    if (ch.length < 2) return null;
    const d = Math.max(...ch) - Math.min(...ch);
    return d > 0 ? Math.round(d) / 1000 : null;
  }

  global.Calc = {
    r4,
    has,
    fmt,
    signed,
    recalcRoute,
    recalcAll,
    byRoute,
    summarize,
    isIntermediate,
    routeState,
    buildDataSheet,
    HEADERS,
    GRADES,
    gradeOf,
    tolerance,
    nextName,
    distanceFromSima,
  };
})(window);

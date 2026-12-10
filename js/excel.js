/* =========================================================
 * 水準測量電卓 — Excel出力（SheetJS）
 * ========================================================= */
(function (global) {
  'use strict';

  function safeName(s) {
    return String(s || 'project').replace(/[\\/:*?"<>|]/g, '_');
  }

  function ymd(d) {
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  function fileName(projectName) {
    return `水準測量_${safeName(projectName)}_${ymd(new Date())}.xlsx`;
  }

  function dataSheet(model) {
    const XLSX = global.XLSX;
    const ws = {};
    let maxR = 0;
    model.rows.forEach((row, r) => {
      row.forEach((cell, c) => {
        if (!cell || cell.v === null || cell.v === undefined || cell.v === '') {
          if (!cell || !cell.f) return;
        }
        const ref = XLSX.utils.encode_cell({ r, c });
        const isNum = typeof cell.v === 'number';
        const out = { t: isNum ? 'n' : 's', v: isNum ? cell.v : String(cell.v ?? '') };
        if (cell.f) out.f = cell.f;
        if (cell.z) out.z = cell.z;
        ws[ref] = out;
        maxR = Math.max(maxR, r);
      });
    });
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: maxR, c: 6 } });
    ws['!cols'] = [{ wch: 14 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 14 }, { wch: 14 }, { wch: 30 }];
    return ws;
  }

  function summarySheet(project, outward, ret, d, tol) {
    const XLSX = global.XLSX;
    const { summarize, r4 } = global.Calc;
    const z = '0.' + '0'.repeat(d);
    const so = summarize(outward);
    const sr = summarize(ret);
    const aoa = [];
    aoa.push(['プロジェクト情報', '']);
    aoa.push(['プロジェクト名', project?.name || '無題']);
    aoa.push(['出力日時', new Date().toLocaleString('ja-JP')]);
    aoa.push(['往路観測点数', outward.length]);
    aoa.push(['復路観測点数', ret.length]);
    aoa.push(['', '']);
    const block = (title, s) => {
      aoa.push([title, '']);
      aoa.push(['ΣBS（後視合計）', s.bsSum]);
      aoa.push(['ΣFS（前視合計）', s.fsSum]);
      aoa.push(['ΣBS − ΣFS', s.diff]);
      if (s.startGH !== null) aoa.push(['出発点GH', s.startGH]);
      if (s.endGH !== null) aoa.push(['到達点GH', s.endGH]);
      aoa.push(['', '']);
    };
    if (so) block('【往路サマリー】', so);
    if (sr) block('【復路サマリー】', sr);
    if (so && sr) {
      const diff = r4(so.diff + sr.diff);
      aoa.push(['【往復差】', '']);
      aoa.push(['往路 ΣBS−ΣFS', so.diff]);
      aoa.push(['復路 ΣBS−ΣFS', sr.diff]);
      aoa.push(['往復差 (m)', diff]);
      aoa.push(['', '']);
      aoa.push(['【許容範囲（作業規程の準則）】', '']);
      aoa.push(['等級', tol.grade.label]);
      if (tol.grade.coef !== null) aoa.push(['観測距離 S（片道 km）', tol.S ? tol.S : '未入力']);
      aoa.push(['許容範囲の式', tol.formula]);
      aoa.push(['許容範囲 (mm)', tol.mm !== null ? Math.round(tol.mm * 10) / 10 : '—']);
      aoa.push(['往復差 (mm)', Math.round(Math.abs(diff) * 10000) / 10]);
      const ok = tol.mm === null ? null : Math.abs(diff) * 1000 <= tol.mm + 1e-9;
      aoa.push(['判定', ok === null ? '—（観測距離S未入力）' : ok ? '許容範囲内' : '許容範囲超過（再測）']);
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // 数値セルに書式
    Object.keys(ws).forEach((k) => {
      if (k[0] === '!') return;
      const cell = ws[k];
      if (cell.t === 'n' && k.startsWith('B')) {
        const label = ws['A' + k.slice(1)]?.v || '';
        if (!/点数|mm|観測距離/.test(label)) cell.z = z;
      }
    });
    ws['!cols'] = [{ wch: 20 }, { wch: 30 }];
    return ws;
  }

  function exportExcel(project, observations, decimals, tol) {
    const XLSX = global.XLSX;
    if (!XLSX) {
      alert('Excel出力ライブラリが読み込めていません。ページを再読み込みしてください。');
      return;
    }
    const { byRoute, buildDataSheet } = global.Calc;
    const outward = byRoute(observations, 'outward');
    const ret = byRoute(observations, 'return');
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, dataSheet(buildDataSheet(outward, ret, decimals)), '観測データ');
    XLSX.utils.book_append_sheet(wb, summarySheet(project, outward, ret, decimals, tol), 'サマリー');
    XLSX.writeFile(wb, fileName(project?.name), { compression: true });
  }

  global.Excel = { exportExcel, fileName };
})(window);

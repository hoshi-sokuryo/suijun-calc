/* =========================================================
 * 水準測量電卓 — 画面
 * ========================================================= */
(function () {
  'use strict';

  const { r4, has, fmt, signed, recalcAll, recalcRoute, byRoute, summarize, isIntermediate, routeState, buildDataSheet, GRADES, gradeOf, tolerance, nextName, distanceFromSima } = window.Calc;
  const app = document.getElementById('app');

  /* ---------------- 設定 ---------------- */
  const SETTINGS_KEY = 'suijunCalc.settings';
  const DEFAULTS = { decimals: 3, theme: 'auto', grade: '3', tolMm: 3 };

  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return { ...DEFAULTS, ...s };
    } catch (e) {
      return { ...DEFAULTS };
    }
  }
  function saveSettings(s) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch (e) {}
    applyTheme(s.theme);
  }
  function applyTheme(theme) {
    const t = theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
    document.documentElement.setAttribute('data-theme', t);
  }

  function getRoute(pid, obs) {
    try {
      const v = localStorage.getItem('suijunCalc.route.' + pid);
      if (v === 'outward' || v === 'return') return v;
    } catch (e) {}
    return obs.some((o) => o.route === 'return') ? 'return' : 'outward';
  }
  function setRoute(pid, route) {
    try {
      localStorage.setItem('suijunCalc.route.' + pid, route);
    } catch (e) {}
  }

  /* 次の測点名（手動で指定したもの）を路線ごとに覚えておく */
  function loadPending(pid, route) {
    try {
      return localStorage.getItem(`suijunCalc.next.${pid}.${route}`) || null;
    } catch (e) {
      return null;
    }
  }
  function savePending(pid, route, name) {
    try {
      if (name) localStorage.setItem(`suijunCalc.next.${pid}.${route}`, name);
      else localStorage.removeItem(`suijunCalc.next.${pid}.${route}`);
    } catch (e) {}
  }

  /* ---------------- 路線SIMA ---------------- */
  function simaPointsOf(project) {
    const r = project && project.sima && project.sima.routes[project.simaRoute || 0];
    return r ? r.points : [];
  }
  function simaRouteName(project) {
    const r = project && project.sima && project.sima.routes[project.simaRoute || 0];
    return r ? r.name : '';
  }
  function chainOf(project, name) {
    const p = simaPointsOf(project).find((x) => x.name === name);
    return p && p.chain !== null ? p.chain : null;
  }

  /** SIMAファイルを選んで読み込み、プロジェクトに保存する */
  function importSima(pid) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.sim,.SIM,.sima,.txt,text/plain';
      inp.addEventListener('change', async () => {
        const f = inp.files[0];
        if (!f) return resolve(null);
        try {
          const data = Sima.parse(Sima.decode(await f.arrayBuffer()));
          if (!data.routes.length) {
            alert('このファイルから測点を読み取れませんでした。\n路線データ（F00〜F99）か座標データ（A01）が入ったSIMAファイルを選んでください。');
            return resolve(null);
          }
          let idx = 0;
          if (data.routes.length > 1) idx = await chooseRoute(data.routes);
          if (idx === null) return resolve(null);
          const sima = { file: f.name, site: data.siteName, routes: data.routes, loadedAt: new Date().toISOString() };
          const p = await DB.updateProject(pid, { sima, simaRoute: idx });
          const r = data.routes[idx];
          const src = r.points[0] && r.points[0].src;
          toast(`「${r.name}」${r.points.length}測点を読み込みました${src ? '（追加距離：' + src + 'から）' : ''}`);
          resolve(p);
        } catch (e) {
          console.error(e);
          alert('SIMAファイルを読み込めませんでした。\n' + e.message);
          resolve(null);
        }
      });
      inp.click();
    });
  }

  function chooseRoute(routes) {
    return new Promise((resolve) => {
      modal(
        `<h2>路線を選んでください</h2>
         <div class="pick-list">${routes
           .map((r, i) => `<button class="pick-item" data-i="${i}"><span>${esc(r.name)}</span><small>${r.points.length} 測点</small></button>`)
           .join('')}</div>
         <div class="modal-actions"><span class="spacer"></span><button class="btn-secondary" data-cancel>キャンセル</button></div>`,
        (ov, close) => {
          ov.querySelectorAll('.pick-item').forEach((b) =>
            b.addEventListener('click', () => {
              close();
              resolve(parseInt(b.dataset.i, 10));
            })
          );
          ov.querySelector('[data-cancel]').addEventListener('click', () => {
            close();
            resolve(null);
          });
        }
      );
    });
  }

  function fmtChain(c) {
    if (c === null || c === undefined) return '';
    return c.toFixed(c % 1 === 0 ? 0 : 3).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + 'm';
  }

  /* ---------------- 共通部品 ---------------- */
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let toastTimer = null;
  function toast(msg, isError) {
    let el = document.querySelector('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.toggle('error', !!isError);
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), isError ? 3000 : 1800);
  }

  function modal(html, onMount) {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal">${html}</div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener('click', (e) => {
      if (e.target === ov) close();
    });
    onMount(ov, close);
    return close;
  }

  function timeHM(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function dateMDHM(iso) {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${timeHM(iso)}`;
  }

  function vibrate() {
    if (navigator.vibrate) navigator.vibrate(10);
  }

  /* ---------------- 画面切替（#で管理：戻るボタンが効く） ---------------- */
  let cleanup = null;

  function go(path) {
    if (location.hash === '#' + path) render();
    else location.hash = path;
  }

  async function render() {
    if (cleanup) {
      cleanup();
      cleanup = null;
    }
    document.querySelectorAll('.modal-overlay').forEach((m) => m.remove());
    document.querySelector('.toast')?.classList.remove('show');
    const parts = (location.hash.replace(/^#\/?/, '') || 'projects').split('/');
    const page = parts[0];
    const pid = parts[1] ? parseInt(parts[1], 10) : null;
    const settings = loadSettings();
    try {
      if (page === 'calc' && pid) cleanup = await renderCalc(pid, settings);
      else if (page === 'records' && pid) await renderRecords(pid, settings);
      else if (page === 'preview' && pid) await renderPreview(pid, settings);
      else if (page === 'settings') renderSettings(settings);
      else await renderProjects();
      window.scrollTo(0, 0);
    } catch (e) {
      console.error(e);
      app.innerHTML = `<div class="fatal"><h2>エラー</h2><p>${esc(e.message)}</p><button class="btn-primary" onclick="location.hash='';location.reload()">再読み込み</button></div>`;
    }
  }

  /* =========================================================
   * プロジェクト一覧
   * ========================================================= */
  async function renderProjects() {
    const projects = (await DB.getProjects()).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
    const counts = {};
    for (const p of projects) counts[p.project_id] = await DB.countObservations(p.project_id);

    app.innerHTML = `
      <div class="page projects-screen">
        <header class="projects-header">
          <img class="app-icon" src="icons/icon-192.png" alt="" />
          <h1>水準測量電卓</h1>
          <p>Leveling Calc</p>
        </header>
        <main class="projects-content">
          ${
            projects.length === 0
              ? `<div class="empty"><div class="empty-icon">📋</div><p>プロジェクトがありません<br>「新規プロジェクト」から作成してください</p></div>`
              : `<div class="project-list">${projects
                  .map(
                    (p) => `
              <div class="project-card" data-id="${p.project_id}" role="button" tabindex="0">
                <div class="project-card-header">
                  <h3>${esc(p.name)}</h3>
                  <div class="project-card-actions">
                    <button class="icon-btn small" data-rename="${p.project_id}" aria-label="名前を変更">✏️</button>
                    <button class="icon-btn small" data-delete="${p.project_id}" aria-label="削除">🗑️</button>
                  </div>
                </div>
                <div class="project-card-meta">
                  <span>📍 ${counts[p.project_id] || 0} 測点</span>
                  <span>🕐 ${dateMDHM(p.updated_at)}</span>
                </div>
              </div>`
                  )
                  .join('')}</div>`
          }
          <button class="btn-new-project" id="btn-new">＋ 新規プロジェクト</button>
        </main>
        <footer class="projects-footer">
          <button class="btn-text" id="btn-settings">⚙️ 設定・バックアップ</button>
        </footer>
      </div>`;

    app.querySelectorAll('.project-card').forEach((card) => {
      const open = (e) => {
        if (e.target.closest('[data-delete],[data-rename]')) return;
        go('calc/' + card.dataset.id);
      };
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => e.key === 'Enter' && open(e));
    });
    app.querySelectorAll('[data-delete]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = parseInt(b.dataset.delete, 10);
        const p = projects.find((x) => x.project_id === id);
        if (confirm(`「${p?.name}」を削除しますか？\nこの操作は元に戻せません。`)) {
          await DB.deleteProject(id);
          renderProjects();
        }
      })
    );
    app.querySelectorAll('[data-rename]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = parseInt(b.dataset.rename, 10);
        const p = projects.find((x) => x.project_id === id);
        nameDialog('名前を変更', p?.name || '', '変更', async (name) => {
          await DB.renameProject(id, name);
          renderProjects();
        });
      })
    );
    app.querySelector('#btn-new').addEventListener('click', () =>
      nameDialog('新規プロジェクト', '', '作成', async (name) => {
        const id = await DB.createProject(name);
        go('calc/' + id);
      })
    );
    app.querySelector('#btn-settings').addEventListener('click', () => go('settings'));
  }

  function nameDialog(title, value, okLabel, onOk) {
    modal(
      `<h2>${esc(title)}</h2>
       <input type="text" class="modal-input" id="name-input" maxlength="100" placeholder="プロジェクト名（例: 〇〇現場）" value="${esc(value)}" />
       <div class="modal-actions">
         <button class="btn-secondary" data-cancel>キャンセル</button>
         <button class="btn-primary" data-ok>${esc(okLabel)}</button>
       </div>`,
      (ov, close) => {
        const input = ov.querySelector('#name-input');
        input.focus();
        input.select();
        const ok = async () => {
          const v = input.value.trim();
          if (!v) {
            input.classList.add('invalid');
            input.placeholder = 'プロジェクト名を入力してください';
            return;
          }
          close();
          await onOk(v);
        };
        ov.querySelector('[data-cancel]').addEventListener('click', close);
        ov.querySelector('[data-ok]').addEventListener('click', ok);
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') ok();
          if (e.key === 'Escape') close();
        });
      }
    );
  }

  /* =========================================================
   * 電卓画面
   * ========================================================= */
  async function renderCalc(pid, settings) {
    const D = settings.decimals;
    const project = await DB.getProject(pid);
    if (!project) {
      go('projects');
      return null;
    }
    let all = await DB.getObservations(pid);
    let route = getRoute(pid, all);
    let input = '0';
    let lastMode = '';
    const undoStack = [];
    let proj = project;
    let pendingName = loadPending(pid, route);

    app.innerHTML = `
      <div class="page calc-screen">
        <header class="calc-header">
          <div class="calc-header-left">
            <button class="btn-back" data-nav="projects" aria-label="一覧へ戻る">←</button>
            <h1>${esc(project.name)}</h1>
          </div>
          <div class="calc-header-actions">
            <button class="sima-btn" id="btn-sima" title="路線SIMA"></button>
            <button class="icon-btn" id="btn-undo" aria-label="元に戻す" title="元に戻す">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10h10a5 5 0 0 1 5 5v0a5 5 0 0 1-5 5H7"/><path d="M3 10l4-4M3 10l4 4"/></svg>
            </button>
          </div>
        </header>

        <div class="route-banner" id="route-banner">
          <span class="route-label" id="route-label"></span>
          <button class="route-toggle-btn" id="btn-route"></button>
        </div>

        <section class="calc-display">
          <div class="display-header">
            <span class="display-sub" id="display-sub"></span>
            <button class="name-chip" id="btn-name" aria-label="次の測点名を変更"></button>
          </div>
          <div class="display-row">
            <span class="display-label ih">IH 機械高</span>
            <span><span class="display-value ih" id="v-ih"></span><span class="display-unit">m</span></span>
          </div>
          <div class="display-row">
            <span class="display-label gh">GH 地盤高</span>
            <span><span class="display-value gh" id="v-gh"></span><span class="display-unit">m</span></span>
          </div>
        </section>

        <section class="calc-input-display">
          <div class="input-guide" id="input-guide"></div>
          <div class="input-line">
            <button class="btn-bksp" id="btn-bksp" aria-label="1文字消す">⌫</button>
            <div class="input-value" id="input-value">0</div>
          </div>
        </section>

        <section class="calc-keypad" id="keypad">
          <button class="calc-key key-num" data-key="7">7</button>
          <button class="calc-key key-num" data-key="8">8</button>
          <button class="calc-key key-num" data-key="9">9</button>
          <button class="calc-key key-bs" data-action="bs">BS<span class="key-sub">後視</span></button>
          <button class="calc-key key-num" data-key="4">4</button>
          <button class="calc-key key-num" data-key="5">5</button>
          <button class="calc-key key-num" data-key="6">6</button>
          <button class="calc-key key-fs" data-action="fs">FS<span class="key-sub">前視</span></button>
          <button class="calc-key key-num" data-key="1">1</button>
          <button class="calc-key key-num" data-key="2">2</button>
          <button class="calc-key key-num" data-key="3">3</button>
          <button class="calc-key key-h" data-action="h">H<span class="key-sub">標高</span></button>
          <button class="calc-key key-num" data-key="0">0</button>
          <button class="calc-key key-num" data-key=".">.</button>
          <button class="calc-key key-clear" data-action="clear">C</button>
          <button class="calc-key key-save" data-action="save">保存<span class="key-sub">SAVE</span></button>
        </section>

        <nav class="calc-bottom-menu">
          <button class="bottom-btn" data-nav="records/${pid}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h6"/></svg>
            記録一覧</button>
          <button class="bottom-btn" data-nav="preview/${pid}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6M9 15l3 3 3-3"/></svg>
            Excel出力</button>
        </nav>
      </div>`;

    const $ = (s) => app.querySelector(s);

    function routeList() {
      return byRoute(all, route);
    }

    function flash(el) {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }

    function refresh(changed) {
      const st = routeState(routeList());
      const banner = $('#route-banner');
      banner.className = 'route-banner ' + (route === 'outward' ? 'route-outward' : 'route-return');
      $('#route-label').textContent = route === 'outward' ? '▶ 往路（OUTWARD）' : '◀ 復路（RETURN）';
      $('#btn-route').textContent = route === 'outward' ? '復路へ切替 →' : '← 往路へ切替';

      const ih = $('#v-ih');
      const gh = $('#v-gh');
      ih.textContent = fmt(st.currentIH, D);
      gh.textContent = fmt(st.currentGH, D);
      ih.classList.toggle('placeholder', !has(st.currentIH));
      gh.classList.toggle('placeholder', !has(st.currentGH));
      if (changed === 'ih') flash(ih);
      if (changed === 'gh') flash(gh);

      if (st.empty) $('#display-sub').textContent = '出発点（BM）から入力';
      else {
        const c = chainOf(proj, st.last.point_name);
        $('#display-sub').textContent = '現在: ' + (st.last.point_name || 'No.' + st.last.point_no) + (c !== null ? `（${fmtChain(c)}）` : '');
      }
      const nn = nextPointName();
      const nc = chainOf(proj, nn);
      $('#btn-name').innerHTML = `<span class="chip-label">次の測点</span><b>${esc(nn)}</b>${nc !== null ? `<small>${fmtChain(nc)}</small>` : ''}<span class="chip-edit">${pendingName ? '指定' : '自動'} ✎</span>`;
      $('#btn-name').classList.toggle('manual', !!pendingName);
      const sp = simaPointsOf(proj);
      $('#btn-sima').textContent = sp.length ? `路線 ${sp.length}点` : '路線SIMA';
      $('#btn-sima').classList.toggle('loaded', sp.length > 0);

      // 次に何を入力するかの案内
      let guide;
      if (st.empty) guide = { cls: 'mode-h', text: '出発点の標高を入力して［H］' };
      else if (!has(st.last.bs) && st.last.point_no === 0) guide = { cls: 'mode-bs', text: '後視を入力して［BS］' };
      else if (has(st.last.bs)) guide = { cls: 'mode-fs', text: '前視を入力して［FS］' };
      else guide = { cls: 'mode-fs', text: '移器点なら［BS］／中間点なら続けて［FS］' };
      const g = $('#input-guide');
      g.className = 'input-guide ' + (lastMode || guide.cls);
      g.textContent = guide.text;
      lastMode = '';

      const iv = $('#input-value');
      iv.textContent = input;
      iv.classList.toggle('is-zero', input === '0');
    }

    /** 自動で付ける次の測点名 */
    function autoName() {
      const list = routeList();
      if (list.length === 0) {
        // 復路は往路の到達点から出発する
        if (route === 'return') {
          const out = byRoute(all, 'outward');
          if (out.length > 1) return out[out.length - 1].point_name;
        }
        return 'BM';
      }
      const names = simaPointsOf(proj).map((p) => p.name);
      if (names.length) {
        let idx = -1;
        for (let i = list.length - 1; i >= 0; i--) {
          idx = names.indexOf(list[i].point_name);
          if (idx >= 0) break;
        }
        const step = route === 'return' ? -1 : 1;
        const cand = idx >= 0 ? names[idx + step] : route === 'return' ? null : names[0];
        if (cand) return cand;
      }
      const last = list[list.length - 1];
      return nextName(last.point_name) || 'NO.' + (last.point_no + 1);
    }
    function nextPointName() {
      return pendingName || autoName();
    }
    /** 測点を作るときに名前を確定し、手動指定を解除する */
    function takeName() {
      const n = nextPointName();
      pendingName = null;
      savePending(pid, route, null);
      return n;
    }

    function openNameDialog() {
      const sp = simaPointsOf(proj);
      const list = routeList();
      const used = new Set(list.map((o) => o.point_name));
      const last = list[list.length - 1];
      const base = last ? String(last.point_name).replace(/\s*\+.*$/, '') : '';
      modal(
        `<h2>次の測点名</h2>
         <div class="name-row">
           <input type="text" class="modal-input" id="nm-input" maxlength="30" value="${esc(nextPointName())}" autocomplete="off" />
         </div>
         <div class="quick-row">
           <button class="chip-btn" data-auto>自動（${esc(autoName())}）</button>
           ${base && !routeState(list).empty ? `<button class="chip-btn" data-plus>${esc(base)}＋…（プラス杭）</button>` : ''}
           <button class="chip-btn" data-tp>TP</button>
           ${route === 'return' && byRoute(all, 'outward').length ? `<button class="chip-btn" data-start="${esc(byRoute(all, 'outward')[0].point_name)}">往路の出発点（${esc(byRoute(all, 'outward')[0].point_name)}）</button>` : ''}
         </div>
         ${
           sp.length
             ? `<div class="pick-head">路線SIMA「${esc(simaRouteName(proj))}」から選ぶ</div>
                <div class="pick-list" id="nm-list">${sp
                  .map(
                    (p) =>
                      `<button class="pick-item ${used.has(p.name) ? 'used' : ''}" data-name="${esc(p.name)}"><span>${esc(p.name)}</span><small>${fmtChain(p.chain)}${used.has(p.name) ? ' ・観測済' : ''}</small></button>`
                  )
                  .join('')}</div>`
             : `<p class="muted pick-empty">路線SIMAを読み込むと、測点名を一覧から選べます。</p>`
         }
         <div class="modal-actions">
           <button class="btn-secondary" data-sima>${sp.length ? 'SIMA変更' : 'SIMA読込'}</button>
           <span class="spacer"></span>
           <button class="btn-secondary" data-cancel>キャンセル</button>
           <button class="btn-primary" data-ok>決定</button>
         </div>`,
        (ov, close) => {
          const input = ov.querySelector('#nm-input');
          const apply = (name) => {
            const v = String(name || '').trim();
            pendingName = v && v !== autoName() ? v : null;
            savePending(pid, route, pendingName);
            close();
            refresh();
          };
          // 一覧は入力文字で絞り込み、今の候補までスクロール
          const listEl = ov.querySelector('#nm-list');
          const filter = () => {
            if (!listEl) return;
            const q = input.value.trim().toUpperCase();
            listEl.querySelectorAll('.pick-item').forEach((b) => {
              b.hidden = q !== '' && !b.dataset.name.toUpperCase().includes(q) && q !== nextPointName().toUpperCase();
              b.classList.toggle('current', b.dataset.name === input.value.trim());
            });
          };
          filter();
          const cur = listEl && listEl.querySelector('.pick-item.current');
          if (cur) cur.scrollIntoView({ block: 'center' });
          input.addEventListener('input', filter);
          input.addEventListener('focus', () => input.select());
          input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') apply(input.value);
            if (e.key === 'Escape') close();
          });
          ov.querySelectorAll('.pick-item').forEach((b) => b.addEventListener('click', () => apply(b.dataset.name)));
          ov.querySelector('[data-auto]').addEventListener('click', () => apply(''));
          ov.querySelector('[data-tp]').addEventListener('click', () => {
            const tps = list.filter((o) => /^TP\d+$/i.test(o.point_name)).length;
            apply('TP' + (tps + 1));
          });
          const st0 = ov.querySelector('[data-start]');
          if (st0) st0.addEventListener('click', () => apply(st0.dataset.start));
          const plus = ov.querySelector('[data-plus]');
          if (plus)
            plus.addEventListener('click', () => {
              input.value = base + '+';
              input.focus();
              input.setSelectionRange(input.value.length, input.value.length);
              filter();
            });
          ov.querySelector('[data-ok]').addEventListener('click', () => apply(input.value));
          ov.querySelector('[data-cancel]').addEventListener('click', close);
          ov.querySelector('[data-sima]').addEventListener('click', async () => {
            close();
            const p = await importSima(pid);
            if (p) {
              proj = p;
              refresh();
              openNameDialog();
            }
          });
        }
      );
    }

    function openSimaDialog() {
      const sp = simaPointsOf(proj);
      if (!sp.length) {
        importSima(pid).then((p) => {
          if (p) {
            proj = p;
            refresh();
          }
        });
        return;
      }
      const s = proj.sima;
      modal(
        `<h2>路線SIMA</h2>
         <div class="sum-row"><span>ファイル</span><span>${esc(s.file)}</span></div>
         ${s.site ? `<div class="sum-row"><span>現場名</span><span>${esc(s.site)}</span></div>` : ''}
         <div class="sum-row"><span>路線</span><span>${esc(simaRouteName(proj))}</span></div>
         <div class="sum-row"><span>測点数</span><span>${sp.length}（${esc(sp[0].name)} 〜 ${esc(sp[sp.length - 1].name)}）</span></div>
         <div class="sum-row"><span>延長</span><span>${sp[sp.length - 1].chain !== null ? fmtChain(sp[sp.length - 1].chain - sp[0].chain) : '不明'}</span></div>
         <div class="modal-actions">
           <button class="btn-danger" data-clear>外す</button>
           <span class="spacer"></span>
           ${s.routes.length > 1 ? '<button class="btn-secondary" data-route>路線を選び直す</button>' : ''}
           <button class="btn-secondary" data-load>読み直す</button>
           <button class="btn-primary" data-cancel>閉じる</button>
         </div>`,
        (ov, close) => {
          ov.querySelector('[data-cancel]').addEventListener('click', close);
          ov.querySelector('[data-load]').addEventListener('click', async () => {
            close();
            const p = await importSima(pid);
            if (p) {
              proj = p;
              refresh();
            }
          });
          const rb = ov.querySelector('[data-route]');
          if (rb)
            rb.addEventListener('click', async () => {
              close();
              const idx = await chooseRoute(s.routes);
              if (idx === null) return;
              proj = await DB.updateProject(pid, { simaRoute: idx });
              refresh();
            });
          ov.querySelector('[data-clear]').addEventListener('click', async () => {
            if (!confirm('路線SIMAをこのプロジェクトから外しますか？\n（観測データはそのまま残ります）')) return;
            proj = await DB.updateProject(pid, { sima: null, simaRoute: 0 });
            close();
            refresh();
          });
        }
      );
    }

    function setInput(v) {
      input = v;
      const iv = $('#input-value');
      iv.textContent = input;
      iv.classList.toggle('is-zero', input === '0');
    }

    function digit(k) {
      if (k === '.') {
        if (input.includes('.')) return;
        setInput(input + '.');
        return;
      }
      if (input === '0') return setInput(k);
      const [i, f] = input.split('.');
      if (f !== undefined && f.length >= 4) return;
      if (f === undefined && i.length >= 7) return;
      setInput(input + k);
    }

    function value() {
      const v = parseFloat(input);
      return Number.isFinite(v) ? r4(v) : 0;
    }

    async function snapshot() {
      undoStack.push({ obs: JSON.parse(JSON.stringify(all)), route });
      if (undoStack.length > 30) undoStack.shift();
    }

    async function saveRoute(list) {
      const recalced = recalcRoute(list);
      await DB.putObservations(recalced);
      all = await DB.getObservations(pid);
    }

    async function doH() {
      const list = routeList();
      const v = value();
      if (list.length === 0) {
        await snapshot();
        await DB.addObservation({ project_id: pid, route, point_no: 0, point_name: takeName(), gh: v });
        all = await DB.getObservations(pid);
        toast(`H = ${fmt(v, D)} m をセット`);
      } else if (list.length === 1 && list[0].point_no === 0) {
        await snapshot();
        const bm = { ...list[0], gh: v };
        await saveRoute([bm]);
        toast(`H = ${fmt(v, D)} m に修正`);
      } else {
        toast('Hは出発点（BM）でだけ入力できます。途中の値は記録一覧から修正してください', true);
        return;
      }
      lastMode = 'mode-h';
      setInput('0');
      refresh('gh');
    }

    async function doBS() {
      const list = routeList();
      if (list.length === 0) {
        toast('先に出発点の標高を入力して［H］を押してください', true);
        return;
      }
      const last = list[list.length - 1];
      if (!has(last.gh)) {
        toast('この点の地盤高が決まっていないためBSを入れられません', true);
        return;
      }
      await snapshot();
      const v = value();
      const updated = list.map((o) => (o.obs_id === last.obs_id ? { ...o, bs: v } : o));
      await saveRoute(updated);
      const st = routeState(routeList());
      toast(`IH = ${fmt(st.currentIH, D)} m`);
      lastMode = 'mode-bs';
      setInput('0');
      refresh('ih');
    }

    async function doFS() {
      const list = routeList();
      const st = routeState(list);
      if (!has(st.currentIH)) {
        toast('先にBSを入力して機械高（IH）を出してください', true);
        return;
      }
      await snapshot();
      const v = value();
      const no = st.nextNo;
      const name = takeName();
      await DB.addObservation({ project_id: pid, route, point_no: no, point_name: name, fs: v, gh: r4(st.currentIH - v) });
      all = await DB.getObservations(pid);
      const after = routeState(routeList());
      toast(`${name}  GH = ${fmt(after.currentGH, D)} m`);
      lastMode = 'mode-fs';
      setInput('0');
      refresh('gh');
    }

    async function doUndo() {
      const s = undoStack.pop();
      if (!s) {
        toast('元に戻す操作がありません', true);
        return;
      }
      await DB.replaceObservations(pid, s.obs);
      all = await DB.getObservations(pid);
      route = s.route;
      setRoute(pid, route);
      setInput('0');
      refresh();
      toast('1つ前に戻しました');
    }

    function toggleRoute() {
      if (route === 'outward') {
        if (!confirm('復路に切り替えますか？\n復路は出発点の標高［H］から入力します。')) return;
        route = 'return';
        // 復路が未入力なら、往路の到達点の地盤高を入力欄に用意しておく
        const outSt = routeState(byRoute(all, 'outward'));
        if (routeList().length === 0 && has(outSt.currentGH)) {
          setInput(outSt.currentGH.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''));
          toast('往路の到達点の地盤高を入力欄に入れました。よければ［H］');
        } else {
          setInput('0');
          toast('復路に切り替えました');
        }
      } else {
        route = 'outward';
        setInput('0');
        toast('往路に切り替えました');
      }
      setRoute(pid, route);
      pendingName = loadPending(pid, route);
      refresh();
    }

    let busy = false;
    async function action(a) {
      if (busy) return;
      busy = true;
      try {
        if (a === 'bs') await doBS();
        else if (a === 'fs') await doFS();
        else if (a === 'h') await doH();
        else if (a === 'clear') setInput('0');
        else if (a === 'save') toast('入力はその都度この端末に保存されています');
      } catch (e) {
        console.error(e);
        toast('保存エラー: ' + e.message, true);
      } finally {
        busy = false;
      }
    }

    $('#keypad').addEventListener('click', (e) => {
      const k = e.target.closest('.calc-key');
      if (!k) return;
      vibrate();
      if (k.dataset.key !== undefined) digit(k.dataset.key);
      else action(k.dataset.action);
    });
    $('#btn-bksp').addEventListener('click', () => {
      vibrate();
      setInput(input.length > 1 ? input.slice(0, -1) : '0');
    });
    $('#btn-undo').addEventListener('click', () => doUndo());
    $('#btn-name').addEventListener('click', openNameDialog);
    $('#btn-sima').addEventListener('click', openSimaDialog);
    $('#btn-route').addEventListener('click', toggleRoute);
    app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => go(b.dataset.nav)));

    const onKey = (e) => {
      if (document.querySelector('.modal-overlay')) return;
      if (e.key >= '0' && e.key <= '9') digit(e.key);
      else if (e.key === '.') digit('.');
      else if (e.key === 'Backspace') setInput(input.length > 1 ? input.slice(0, -1) : '0');
      else if (e.key === 'Escape' || e.key === 'c' || e.key === 'C') setInput('0');
      else if (e.key === 'b' || e.key === 'B') action('bs');
      else if (e.key === 'f' || e.key === 'F') action('fs');
      else if (e.key === 'h' || e.key === 'H') action('h');
      else if (e.key === 'n' || e.key === 'N') openNameDialog();
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') doUndo();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);

    refresh();
    return () => document.removeEventListener('keydown', onKey);
  }

  /* =========================================================
   * 記録一覧
   * ========================================================= */
  async function renderRecords(pid, settings) {
    const D = settings.decimals;
    const project = await DB.getProject(pid);
    const obs = await DB.getObservations(pid);
    const cell = (v, cls) => (has(v) ? `<td class="${cls}">${v.toFixed(D)}</td>` : `<td class="empty-cell">-</td>`);

    app.innerHTML = `
      <div class="page records-screen">
        <header class="page-header">
          <button class="btn-back" data-nav="calc/${pid}" aria-label="電卓へ戻る">←</button>
          <h1>記録一覧 <small>${esc(project?.name || '')}</small></h1>
        </header>
        <main class="records-content">
          ${
            obs.length === 0
              ? `<div class="empty"><div class="empty-icon">📝</div><p>まだ観測データがありません<br>電卓画面で H → BS → FS の順に入力してください</p></div>`
              : `<p class="hint">行をタップすると修正・削除できます（以降のIH・GHは自動で再計算）。「中」は中間点の前視で、ΣFSには含めません。</p>
                 <div class="table-scroll"><table class="field-table">
                  <thead><tr><th>路線</th><th>測点</th><th>BS</th><th>IH</th><th>FS</th><th>GH</th><th>時刻</th></tr></thead>
                  <tbody>${obs
                    .map((o) => {
                      const rl = byRoute(obs, o.route || 'outward');
                      const ifs = isIntermediate(rl, rl.indexOf(o));
                      return `
                    <tr data-id="${o.obs_id}">
                      <td class="${(o.route || 'outward') === 'outward' ? 'rt-o' : 'rt-r'}">${(o.route || 'outward') === 'outward' ? '▶往' : '◀復'}</td>
                      <td class="name">${esc(o.point_name || 'No.' + o.point_no)}${o.note ? ' <span class="note-dot" title="' + esc(o.note) + '">●</span>' : ''}${
                        chainOf(project, o.point_name) !== null ? `<small class="chain">${fmtChain(chainOf(project, o.point_name))}</small>` : ''
                      }</td>
                      ${cell(o.bs, 'c-bs')}${cell(o.ih, 'c-ih')}${
                        ifs && has(o.fs) ? `<td class="c-ifs"><span class="ifs-tag">中</span>${o.fs.toFixed(D)}</td>` : cell(o.fs, 'c-fs')
                      }${cell(o.gh, 'c-gh')}
                      <td class="time">${timeHM(o.observed_at)}</td>
                    </tr>`;
                    })
                    .join('')}</tbody></table></div>`
          }
        </main>
        <footer class="records-footer">
          <span>計 ${obs.length} 測点</span>
          <button class="btn-primary" data-nav="preview/${pid}">📊 Excel出力</button>
        </footer>
      </div>`;

    app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => go(b.dataset.nav)));
    app.querySelectorAll('.field-table tbody tr').forEach((tr) =>
      tr.addEventListener('click', () => {
        const o = obs.find((x) => x.obs_id === parseInt(tr.dataset.id, 10));
        if (o) editDialog(o, obs, () => renderRecords(pid, settings), simaPointsOf(project));
      })
    );
  }

  function editDialog(o, all, after, simaPts) {
    const routeObs = byRoute(all, o.route || 'outward');
    const isFirst = routeObs.length > 0 && routeObs[0].obs_id === o.obs_id;
    const val = (v) => (has(v) ? v : '');
    modal(
      `<h2>${esc(o.point_name || 'No.' + o.point_no)} を修正</h2>
       <div class="form-grid">
         <label>路線
           <select id="e-route">
             <option value="outward" ${(o.route || 'outward') === 'outward' ? 'selected' : ''}>▶ 往路</option>
             <option value="return" ${o.route === 'return' ? 'selected' : ''}>◀ 復路</option>
           </select></label>
         <label>測点名<input type="text" id="e-name" maxlength="30" value="${esc(o.point_name || '')}" ${simaPts && simaPts.length ? 'list="sima-names"' : ''} />
           ${simaPts && simaPts.length ? `<datalist id="sima-names">${simaPts.map((p) => `<option value="${esc(p.name)}">${fmtChain(p.chain)}</option>`).join('')}</datalist>` : ''}</label>
         <label>BS（後視）<input type="number" inputmode="decimal" step="0.001" id="e-bs" value="${val(o.bs)}" placeholder="空欄＝なし" /></label>
         <label>FS（前視）<input type="number" inputmode="decimal" step="0.001" id="e-fs" value="${val(o.fs)}" placeholder="空欄＝なし" ${isFirst ? 'disabled' : ''} /></label>
         <label>GH（地盤高）<input type="number" inputmode="decimal" step="0.001" id="e-gh" value="${val(o.gh)}" ${isFirst ? '' : 'disabled'} />
           <small>${isFirst ? '出発点の標高（H）' : '前視から自動計算されます'}</small></label>
         <label class="wide">備考<textarea id="e-note" rows="2" maxlength="200">${esc(o.note || '')}</textarea></label>
       </div>
       <div class="modal-actions">
         <button class="btn-danger" data-del>削除</button>
         <span class="spacer"></span>
         <button class="btn-secondary" data-cancel>キャンセル</button>
         <button class="btn-primary" data-save>保存</button>
       </div>`,
      (ov, close) => {
        const q = (s) => ov.querySelector(s);
        const num = (s) => {
          const v = q(s).value.trim();
          if (v === '') return null;
          const n = parseFloat(v);
          return Number.isFinite(n) ? r4(n) : null;
        };
        q('[data-cancel]').addEventListener('click', close);
        q('[data-save]').addEventListener('click', async () => {
          const updated = {
            ...o,
            route: q('#e-route').value,
            point_name: q('#e-name').value.trim() || o.point_name,
            bs: num('#e-bs'),
            fs: isFirst ? null : num('#e-fs'),
            gh: isFirst ? num('#e-gh') : o.gh,
            note: q('#e-note').value.trim() || null,
          };
          const list = all.map((x) => (x.obs_id === o.obs_id ? updated : x));
          await DB.putObservations(recalcAll(DB.sortObs(list)));
          close();
          after();
        });
        q('[data-del]').addEventListener('click', async () => {
          if (!confirm(`${o.point_name || 'No.' + o.point_no} を削除しますか？\n以降のIH・GHは再計算されます。`)) return;
          await DB.deleteObservation(o.obs_id);
          const rest = await DB.getObservations(o.project_id);
          await DB.putObservations(recalcAll(rest));
          close();
          after();
        });
      }
    );
  }

  /* =========================================================
   * Excel出力プレビュー
   * ========================================================= */
  /** 往復差の許容範囲（等級・観測距離S）をまとめる */
  function makeTol(project, settings, outward) {
    const gradeId = (project && project.grade) || settings.grade;
    const autoS = distanceFromSima(outward, simaPointsOf(project));
    const manual = project && project.distanceKm > 0 ? project.distanceKm : null;
    const S = manual !== null ? manual : autoS;
    const t = tolerance(gradeId, S, settings.tolMm);
    return { ...t, S, autoS, manual, sSrc: manual !== null ? '手入力' : autoS !== null ? '路線SIMAの追加距離から' : null };
  }
  function judge(d, tol) {
    if (tol.mm === null || d === null) return null;
    return Math.abs(d) * 1000 <= tol.mm + 1e-9;
  }

  function tolPanel(tol, settings) {
    const fixed = tol.grade.coef === null;
    return `<div class="tol-panel">
      <label class="tol-field stack"><span>等級（作業規程の準則による往復差の許容範囲）</span>
        <select id="t-grade">${GRADES.map((g) => `<option value="${g.id}" ${g.id === tol.grade.id ? 'selected' : ''}>${esc(g.label)}${g.coef ? '　' + g.coef + 'mm√S' : ''}</option>`).join('')}</select></label>
      ${
        fixed
          ? `<label class="tol-field"><span>許容値</span><span class="inline"><input type="number" id="t-fixed" min="0" step="0.5" inputmode="decimal" value="${settings.tolMm}" /> mm</span></label>`
          : `<label class="tol-field"><span>観測距離 S（片道）</span><span class="inline"><input type="number" id="t-s" min="0" step="0.001" inputmode="decimal" value="${tol.manual !== null ? tol.manual : ''}" placeholder="${tol.autoS !== null ? tol.autoS : '例 0.5'}" /> km</span></label>`
      }
      <div class="tol-note">${
        fixed
          ? `許容範囲 ${tol.formula}`
          : tol.S
          ? `S = ${tol.S} km（${tol.sSrc}）　許容範囲 ${tol.formula} ＝ <b>${tol.mm.toFixed(1)} mm</b>`
          : `観測距離Sを入れると許容範囲を判定します${tol.autoS === null ? '（路線SIMAを読み込み、測点名を合わせると自動で入ります）' : ''}`
      }</div>
    </div>`;
  }

  async function renderPreview(pid, settings) {
    const D = settings.decimals;
    const project = await DB.getProject(pid);
    const obs = await DB.getObservations(pid);
    const outward = byRoute(obs, 'outward');
    const ret = byRoute(obs, 'return');
    const so = summarize(outward);
    const sr = summarize(ret);
    const tol = makeTol(project, settings, outward);

    app.innerHTML = `
      <div class="page preview-screen">
        <header class="page-header">
          <button class="btn-back" data-nav="calc/${pid}" aria-label="電卓へ戻る">←</button>
          <h1>Excel出力プレビュー</h1>
        </header>
        <main class="preview-content">
          ${
            obs.length === 0
              ? `<div class="empty"><div class="empty-icon">📊</div><p>出力するデータがありません</p></div>`
              : `
            ${roundTripCard(so, sr, D, tol, tolPanel(tol, settings))}
            <div class="seg">
              <button class="seg-btn active" data-sheet="data">📋 観測データ</button>
              <button class="seg-btn" data-sheet="summary">📊 サマリー</button>
            </div>
            <div id="sheet-data">
              <div class="seg small">
                <button class="seg-btn active" data-show="formula">数式表示</button>
                <button class="seg-btn" data-show="value">計算値表示</button>
              </div>
              <div class="table-scroll" id="sheet-table"></div>
            </div>
            <div id="sheet-summary" hidden>${summaryHTML(project, outward, ret, so, sr, D, tol)}</div>`
          }
        </main>
        ${
          obs.length
            ? `<footer class="preview-footer">
                 <span class="file-name">📄 ${esc(Excel.fileName(project?.name))}</span>
                 <button class="btn-export" id="btn-download">⬇️ ダウンロード</button>
               </footer>`
            : ''
        }
      </div>`;

    app.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => go(b.dataset.nav)));
    if (!obs.length) return;

    const model = buildDataSheet(outward, ret, D);
    const table = app.querySelector('#sheet-table');
    const drawTable = (showFormula) => {
      const colLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
      table.innerHTML = `<table class="xl-table">
        <thead><tr><th></th>${colLetters.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
        <tbody>${model.rows
          .map(
            (row, i) =>
              `<tr><th>${i + 1}</th>${row
                .map((c) => {
                  if (!c) return '<td></td>';
                  const cls = [c.kind ? 'k-' + c.kind : '', c.bold ? 'b' : '', c.big ? 'big' : '', c.head ? 'head' : '', typeof c.v === 'number' ? 'num' : '']
                    .filter(Boolean)
                    .join(' ');
                  let txt;
                  if (c.f && showFormula) txt = `<span class="formula">=${esc(c.f)}</span>`;
                  else if (typeof c.v === 'number') txt = c.v.toFixed(D);
                  else txt = esc(c.v ?? '');
                  if (c.fixed && showFormula) txt += ' <span class="fixed">固定値</span>';
                  return `<td class="${cls}">${txt}</td>`;
                })
                .join('')}</tr>`
          )
          .join('')}</tbody></table>`;
    };
    drawTable(true);

    app.querySelectorAll('[data-show]').forEach((b) =>
      b.addEventListener('click', () => {
        app.querySelectorAll('[data-show]').forEach((x) => x.classList.toggle('active', x === b));
        drawTable(b.dataset.show === 'formula');
      })
    );
    app.querySelectorAll('[data-sheet]').forEach((b) =>
      b.addEventListener('click', () => {
        app.querySelectorAll('[data-sheet]').forEach((x) => x.classList.toggle('active', x === b));
        app.querySelector('#sheet-data').hidden = b.dataset.sheet !== 'data';
        app.querySelector('#sheet-summary').hidden = b.dataset.sheet !== 'summary';
      })
    );
    const rerender = async () => {
      const y = window.scrollY;
      await renderPreview(pid, loadSettings());
      window.scrollTo(0, y);
    };
    app.querySelector('#t-grade').addEventListener('change', async (e) => {
      await DB.updateProject(pid, { grade: e.target.value });
      rerender();
    });
    const ts = app.querySelector('#t-s');
    if (ts)
      ts.addEventListener('change', async (e) => {
        const v = parseFloat(e.target.value);
        await DB.updateProject(pid, { distanceKm: Number.isFinite(v) && v > 0 ? v : null });
        rerender();
      });
    const tf = app.querySelector('#t-fixed');
    if (tf)
      tf.addEventListener('change', (e) => {
        const v = parseFloat(e.target.value);
        const st = loadSettings();
        st.tolMm = Number.isFinite(v) && v >= 0 ? v : DEFAULTS.tolMm;
        saveSettings(st);
        rerender();
      });

    app.querySelector('#btn-download').addEventListener('click', () => {
      try {
        Excel.exportExcel(project, obs, D, tol);
        toast('Excelファイルを書き出しました');
      } catch (e) {
        console.error(e);
        toast('Excel出力エラー: ' + e.message, true);
      }
    });
  }

  function routeBlock(label, cls, s, D, emptyMsg) {
    return `<div class="rt-item ${cls}">
      <div class="rt-label">${label}</div>
      ${
        s
          ? `<div class="rt-grid">
               <div><small>ΣBS</small><b class="c-bs">${fmt(s.bsSum, D)}</b></div>
               <div><small>ΣFS</small><b class="c-fs">${fmt(s.fsSum, D)}</b></div>
               <div><small>ΣBS−ΣFS</small><b>${signed(s.diff, D)}</b></div>
             </div>
             <div class="rt-gh">GH ${fmt(s.startGH, D)} → ${fmt(s.endGH, D)}</div>`
          : `<div class="muted">${emptyMsg}</div>`
      }
    </div>`;
  }

  function roundTripCard(so, sr, D, tol, panel) {
    let diffHTML = '';
    if (so && sr) {
      const d = r4(so.diff + sr.diff);
      const mm = Math.abs(d) * 1000;
      const ok = judge(d, tol);
      const cls = ok === null ? 'na' : ok ? 'ok' : 'ng';
      const status =
        ok === null
          ? `往復差 ${mm.toFixed(1)} mm（観測距離Sを入れると判定します）`
          : ok
          ? `✅ ${esc(tol.grade.label.replace(/（.*$/, ''))}の許容範囲 ${tol.mm.toFixed(1)} mm 以内`
          : `⚠️ 許容範囲 ${tol.mm.toFixed(1)} mm を超えています（${mm.toFixed(1)} mm）。再測の対象です`;
      diffHTML = `<div class="rt-item rt-diff ${cls}">
        <div class="rt-label">往復差（往路ΣBS−ΣFS ＋ 復路ΣBS−ΣFS）</div>
        <div class="rt-big">${signed(d, D)} m</div>
        <div class="rt-status">${status}</div>
      </div>`;
    }
    return `<div class="round-trip-card">
      <h3>🔄 往復差・閉合差</h3>
      ${panel || ''}
      ${routeBlock('▶ 往路（OUTWARD）', 'rt-out', so, D, 'データなし')}
      ${routeBlock('◀ 復路（RETURN）', 'rt-ret', sr, D, '復路データなし（電卓画面の「復路へ切替」から入力）')}
      ${diffHTML}
    </div>`;
  }

  function summaryHTML(project, outward, ret, so, sr, D, tol) {
    const row = (l, v, cls = '') => `<div class="sum-row"><span>${l}</span><span class="${cls}">${v}</span></div>`;
    const block = (title, cls, s) =>
      s
        ? `<div class="sum-sec ${cls}"><h4>${title}</h4>
           ${row('ΣBS', fmt(s.bsSum, D), 'c-bs')}${row('ΣFS', fmt(s.fsSum, D), 'c-fs')}${row('ΣBS−ΣFS', signed(s.diff, D))}
           ${s.startGH !== null ? row('出発点GH', fmt(s.startGH, D)) : ''}${s.endGH !== null ? row('到達点GH', fmt(s.endGH, D)) : ''}</div>`
        : '';
    let rt = '';
    if (so && sr) {
      const d = r4(so.diff + sr.diff);
      const ok = judge(d, tol);
      rt = `<div class="sum-sec"><h4>🔄 往復差</h4>
        ${row('往路 ΣBS−ΣFS', signed(so.diff, D))}${row('復路 ΣBS−ΣFS', signed(sr.diff, D))}
        ${row('<b>往復差</b>', `<b>${signed(d, D)} m</b>`, ok === null ? '' : ok ? 'ok' : 'ng')}
        ${row('等級', esc(tol.grade.label))}
        ${tol.grade.coef !== null ? row('観測距離 S', tol.S ? tol.S + ' km' : '未入力') : ''}
        ${row('許容範囲', tol.mm !== null ? `${esc(tol.formula)} ＝ ${tol.mm.toFixed(1)} mm` : esc(tol.formula))}
        ${row('判定', ok === null ? '—' : ok ? '許容範囲内' : '許容範囲超過（再測）', ok === null ? '' : ok ? 'ok' : 'ng')}</div>`;
    }
    return `<div class="sum-wrap">
      <div class="sum-sec"><h4>📋 プロジェクト情報</h4>
        ${row('プロジェクト名', esc(project?.name || '無題'))}
        ${row('出力日時', new Date().toLocaleString('ja-JP'))}
        ${row('往路観測点数', outward.length)}${row('復路観測点数', ret.length)}</div>
      ${block('▶ 往路サマリー', 'out', so)}${block('◀ 復路サマリー', 'ret', sr)}${rt}
    </div>`;
  }

  /* =========================================================
   * 設定
   * ========================================================= */
  function renderSettings(s) {
    app.innerHTML = `
      <div class="page settings-screen">
        <header class="page-header">
          <button class="btn-back" data-nav="projects" aria-label="戻る">←</button>
          <h1>設定</h1>
        </header>
        <main class="settings-content">
          <div class="settings-group">
            <div class="settings-title">表示・計算</div>
            <label class="settings-item"><span>小数桁数</span>
              <select id="s-dec">
                ${[2, 3, 4].map((n) => `<option value="${n}" ${s.decimals === n ? 'selected' : ''}>${n}桁</option>`).join('')}
              </select></label>
            <label class="settings-item"><span>往復差の等級（新規プロジェクトの既定）</span>
              <select id="s-grade">${GRADES.map((g) => `<option value="${g.id}" ${g.id === String(s.grade) ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}</select></label>
            <label class="settings-item"><span>任意の固定値</span>
              <span class="inline"><input type="number" id="s-tol" min="0" step="0.5" inputmode="decimal" value="${s.tolMm}" /> mm</span></label>
            <p class="settings-note">往復観測値の較差の許容範囲は作業規程の準則による（1級 2.5mm√S・2級 5mm√S・3級 10mm√S・4級 20mm√S、Sは片道の観測距離km）。簡易水準測量は往復観測の対象外のため、環閉合差の40mm√Sを参考値にしています。等級はプロジェクトごとにExcel出力画面でも変えられます。</p>
            <label class="settings-item"><span>テーマ</span>
              <select id="s-theme">
                <option value="auto" ${s.theme === 'auto' ? 'selected' : ''}>自動（端末の設定）</option>
                <option value="light" ${s.theme === 'light' ? 'selected' : ''}>ライト</option>
                <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>ダーク</option>
              </select></label>
          </div>

          <div class="settings-group">
            <div class="settings-title">データ管理</div>
            <button class="settings-item link" id="s-backup"><span>バックアップを書き出す（JSON）</span><span>→</span></button>
            <button class="settings-item link" id="s-restore"><span>バックアップから復元</span><span>→</span></button>
            <p class="settings-note">データはこの端末のブラウザ内にだけ保存されます。機種変更やブラウザのデータ消去の前にバックアップしてください。旧版（suizyuncal.web.app）で書き出したバックアップもそのまま復元できます。</p>
          </div>

          <div class="settings-info">
            <div class="app-version">水準測量電卓 v2.1</div>
            <div>Leveling Calc ／ オフライン対応・データ送信なし</div>
          </div>
        </main>
      </div>`;

    const $ = (q) => app.querySelector(q);
    $('[data-nav]').addEventListener('click', () => go('projects'));
    $('#s-dec').addEventListener('change', (e) => {
      s.decimals = parseInt(e.target.value, 10);
      saveSettings(s);
    });
    $('#s-grade').addEventListener('change', (e) => {
      s.grade = e.target.value;
      saveSettings(s);
    });
    $('#s-tol').addEventListener('change', (e) => {
      const v = parseFloat(e.target.value);
      s.tolMm = Number.isFinite(v) && v >= 0 ? v : DEFAULTS.tolMm;
      e.target.value = s.tolMm;
      saveSettings(s);
    });
    $('#s-theme').addEventListener('change', (e) => {
      s.theme = e.target.value;
      saveSettings(s);
    });
    $('#s-backup').addEventListener('click', async () => {
      const data = await DB.exportAll();
      if (!data.length) {
        alert('バックアップするプロジェクトがありません。');
        return;
      }
      const d = new Date();
      const name = `水準測量電卓_backup_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    $('#s-restore').addEventListener('click', () => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.json,application/json';
      inp.addEventListener('change', async () => {
        const f = inp.files[0];
        if (!f) return;
        try {
          const n = await DB.importBackup(JSON.parse(await f.text()));
          alert(n ? `${n} 件のプロジェクトを復元しました。` : '復元できるプロジェクトが見つかりませんでした。');
          if (n) go('projects');
        } catch (e) {
          alert('バックアップファイルを読み込めませんでした。\n' + e.message);
        }
      });
      inp.click();
    });
  }

  /* ---------------- 起動 ---------------- */
  async function start() {
    applyTheme(loadSettings().theme);
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if (loadSettings().theme === 'auto') applyTheme('auto');
    });
    try {
      await DB.open();
    } catch (e) {
      app.innerHTML = `<div class="fatal"><h2>起動できません</h2><p>このブラウザではデータ保存（IndexedDB）が使えません。プライベートブラウズを解除するか、別のブラウザでお試しください。</p><p class="muted">${esc(e && e.message)}</p></div>`;
      return;
    }
    window.addEventListener('hashchange', render);
    render();

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w && w.addEventListener('statechange', () => {
            if (w.state === 'installed' && navigator.serviceWorker.controller) {
              toast('新しいバージョンがあります。アプリを開き直すと更新されます');
            }
          });
        });
      }).catch((e) => console.warn('SW登録失敗', e));
    }
  }

  start();
})();

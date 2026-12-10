/* =========================================================
 * 水準測量電卓 — データ保存（IndexedDB）
 * 端末のブラウザ内にだけ保存します。外部への送信はありません。
 * ========================================================= */
(function (global) {
  'use strict';

  const DB_NAME = 'SuijunCalcDB';
  const DB_VERSION = 1;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('projects')) {
          const s = db.createObjectStore('projects', { keyPath: 'project_id', autoIncrement: true });
          s.createIndex('updated_at', 'updated_at', { unique: false });
        }
        if (!db.objectStoreNames.contains('observations')) {
          const s = db.createObjectStore('observations', { keyPath: 'obs_id', autoIncrement: true });
          s.createIndex('project_id', 'project_id', { unique: false });
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
    return dbPromise;
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function done(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  const ROUTE_ORDER = { outward: 0, return: 1 };

  /** 並び順：往路→復路、その中は測点番号順 */
  function sortObs(list) {
    return list.sort((a, b) => {
      const ra = ROUTE_ORDER[a.route || 'outward'];
      const rb = ROUTE_ORDER[b.route || 'outward'];
      if (ra !== rb) return ra - rb;
      if (a.point_no !== b.point_no) return a.point_no - b.point_no;
      return (a.obs_id || 0) - (b.obs_id || 0);
    });
  }

  const DB = {
    async createProject(name) {
      const db = await open();
      const now = new Date().toISOString();
      const tx = db.transaction('projects', 'readwrite');
      const id = await wrap(tx.objectStore('projects').add({ name, created_at: now, updated_at: now }));
      await done(tx);
      return id;
    },

    async getProjects() {
      const db = await open();
      return wrap(db.transaction('projects').objectStore('projects').getAll());
    },

    async getProject(id) {
      const db = await open();
      return wrap(db.transaction('projects').objectStore('projects').get(id));
    },

    async renameProject(id, name) {
      const db = await open();
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const p = await wrap(store.get(id));
      if (p) {
        p.name = name;
        p.updated_at = new Date().toISOString();
        store.put(p);
      }
      await done(tx);
    },

    /** プロジェクトに項目を追加・変更（等級、観測距離、SIMAなど） */
    async updateProject(id, patch) {
      const db = await open();
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const p = await wrap(store.get(id));
      if (p) {
        Object.assign(p, patch);
        store.put(p);
      }
      await done(tx);
      return p;
    },

    async touchProject(id) {
      const db = await open();
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const p = await wrap(store.get(id));
      if (p) {
        p.updated_at = new Date().toISOString();
        store.put(p);
      }
      await done(tx);
    },

    async deleteProject(id) {
      const db = await open();
      const obs = await DB.getObservations(id);
      const tx = db.transaction(['projects', 'observations'], 'readwrite');
      const os = tx.objectStore('observations');
      obs.forEach((o) => os.delete(o.obs_id));
      tx.objectStore('projects').delete(id);
      await done(tx);
    },

    async getObservations(projectId) {
      const db = await open();
      const list = await wrap(
        db.transaction('observations').objectStore('observations').index('project_id').getAll(projectId)
      );
      return sortObs(list);
    },

    async countObservations(projectId) {
      const db = await open();
      return wrap(
        db.transaction('observations').objectStore('observations').index('project_id').count(projectId)
      );
    },

    async addObservation(o) {
      const db = await open();
      const rec = {
        project_id: o.project_id,
        route: o.route || 'outward',
        point_no: o.point_no,
        point_name: o.point_name || `No.${o.point_no}`,
        bs: o.bs ?? null,
        fs: o.fs ?? null,
        ih: o.ih ?? null,
        gh: o.gh ?? null,
        note: o.note || null,
        observed_at: o.observed_at || new Date().toISOString(),
      };
      const tx = db.transaction('observations', 'readwrite');
      const id = await wrap(tx.objectStore('observations').add(rec));
      await done(tx);
      await DB.touchProject(o.project_id);
      return id;
    },

    async putObservations(list) {
      if (!list.length) return;
      const db = await open();
      const tx = db.transaction('observations', 'readwrite');
      const s = tx.objectStore('observations');
      list.forEach((o) => s.put(o));
      await done(tx);
      await DB.touchProject(list[0].project_id);
    },

    async deleteObservation(id) {
      const db = await open();
      const tx = db.transaction('observations', 'readwrite');
      tx.objectStore('observations').delete(id);
      await done(tx);
    },

    /** プロジェクトの観測データを丸ごと置き換える（元に戻す用） */
    async replaceObservations(projectId, list) {
      const db = await open();
      const current = await DB.getObservations(projectId);
      const tx = db.transaction('observations', 'readwrite');
      const s = tx.objectStore('observations');
      current.forEach((o) => s.delete(o.obs_id));
      list.forEach((o) => s.put(o));
      await done(tx);
      await DB.touchProject(projectId);
    },

    /* ---------- バックアップ（旧アプリと同じJSON形式） ---------- */
    async exportAll() {
      const projects = await DB.getProjects();
      const out = [];
      for (const p of projects) {
        out.push({ project: p, observations: await DB.getObservations(p.project_id) });
      }
      return out;
    },

    /** [{project, observations}] または単体 {project, observations} を取り込む */
    async importBackup(data) {
      const items = Array.isArray(data) ? data : [data];
      let n = 0;
      for (const item of items) {
        if (!item || !item.project || !Array.isArray(item.observations)) continue;
        const pid = await DB.createProject((item.project.name || '無題') + '（復元）');
        const extra = {};
        ['grade', 'distanceKm', 'sima', 'simaRoute'].forEach((k) => {
          if (item.project[k] !== undefined) extra[k] = item.project[k];
        });
        if (Object.keys(extra).length) await DB.updateProject(pid, extra);
        const db = await open();
        const tx = db.transaction('observations', 'readwrite');
        const s = tx.objectStore('observations');
        for (const o of item.observations) {
          s.add({
            project_id: pid,
            route: o.route || 'outward',
            point_no: Number(o.point_no) || 0,
            point_name: o.point_name || `No.${o.point_no}`,
            bs: numOrNull(o.bs),
            fs: numOrNull(o.fs),
            ih: numOrNull(o.ih),
            gh: numOrNull(o.gh),
            note: o.note || null,
            observed_at: o.observed_at || new Date().toISOString(),
          });
        }
        await done(tx);
        n++;
      }
      return n;
    },
  };

  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  DB.open = open;
  DB.sortObs = sortObs;
  global.DB = DB;
})(window);

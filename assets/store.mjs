// 포털 저장소. 데이터는 이 브라우저의 localStorage에만 있고 서버나 저장소로 올라가지 않는다.
import { idIssuers, mergeRecords, normalizers, sortById } from "./core.mjs?v=office9";

export const STORAGE_KEY = "fc-portal:v1";
const EMPTY = { version: 3, tasks: [], deals: [], docs: [], schedules: [], pilotsWon: 0, updatedAt: null };

// 기존 기기와 과거 백업에서 폐지한 데이터만 제외한다. 일반 업무의 자유 입력 내용은 유지한다.
function discardRetiredRecords(data) {
  let changed = Object.hasOwn(data, "ledger");
  delete data.ledger;
  for (const [kind, retired] of [
    ["docs", row => row?.type === "지출결의서" || /^FIN-\d{6}-\d+$/.test(row?.fin)],
    ["schedules", row => row?.id === "SCH-20261222-01" && row.title === "12월 재정장부 마감" && row.notes === "샘플"],
  ]) {
    if (!Array.isArray(data[kind])) continue;
    const kept = data[kind].filter(row => !retired(row));
    if (kept.length !== data[kind].length) {
      data[kind] = kept;
      changed = true;
    }
  }
  return changed;
}

export function createStore(storage) {
  let state = load();

  function load() {
    let data;
    try { data = JSON.parse(storage.getItem(STORAGE_KEY)); } catch {}
    if (!data || typeof data !== "object" || data.fcEncrypted || Array.isArray(data)) return structuredClone(EMPTY);
    const changed = discardRetiredRecords(data);
    const clean = {
      ...structuredClone(EMPTY), ...data, version: 3,
      schedules: Array.isArray(data.schedules) ? data.schedules : [],
    };
    if (changed) storage.setItem(STORAGE_KEY, JSON.stringify(clean));
    return clean;
  }

  function save() {
    state.updatedAt = new Date().toISOString();
    try { storage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch(e) { state=load(); throw e; }
  }

  return {
    get state() {
      return state;
    },
    list(kind) {
      return state[kind];
    },
    /** 새 항목이면 id를 발급하고, 기존 id면 그 항목을 바꾼다. 검증에 실패하면 오류 목록을 돌려준다. */
    upsert(kind, raw) {
      const checked = normalizers[kind](raw);
      if (!checked.ok) return checked;
      const rec = checked.value;
      const at = rec.id ? state[kind].findIndex((r) => r.id === rec.id) : -1;
      if (at >= 0) state[kind][at] = rec;
      else {
        if (!rec.id) rec.id = idIssuers[kind](state[kind], rec.date);
        state[kind] = sortById([...state[kind], rec]);
      }
      save();
      return checked;
    },
    remove(kind, id) {
      state[kind] = state[kind].filter((r) => r.id !== id);
      save();
    },
    merge(kind, records, options) {
      const merged = mergeRecords(kind, state[kind], records, options);
      state[kind] = merged.list;
      save();
      return merged;
    },
    workspace(patch) {
      for(const kind of ["tasks","deals","docs"]) if(Array.isArray(patch[kind])) state[kind]=patch[kind];
      save();
    },
    setPilotsWon(n) {
      state.pilotsWon = Math.max(0, Math.round(Number(n) || 0));
      save();
    },
    /** 백업 파일 내용. git diff가 깔끔하도록 id 순, 2칸 들여쓰기. */
    exportAll() {
      return JSON.stringify(
        {
          version: 3, tasks: state.tasks, deals: state.deals, docs: state.docs,
          exportedAt: new Date().toISOString(),
          pilotsWon: state.pilotsWon,
          schedules: sortById(state.schedules),
        },
        null,
        2,
      );
    },
    /** 백업 파일로 전체를 바꾼다. 검증을 통과한 행만 받는다. */
    restoreAll(text) {
      const data = JSON.parse(text);
      discardRetiredRecords(data);
      if(!Array.isArray(data.schedules)||![1,2,3].includes(data.version))throw Error("형식 오류");
      const extra={};
      for(const kind of ["tasks","deals","docs"]){
        const rows = data.version===1 ? [] : data[kind];
        if(!Array.isArray(rows)||rows.some(x=>!x||!/^[-a-zA-Z0-9]+$/.test(x.id)||typeof x.title!=='string'||!Number.isInteger(x.stage)||x.stage<0||x.stage>({tasks:4,deals:5,docs:3})[kind]||!Number.isInteger(x.team)||x.team<0||x.team>4||typeof x.date!=='string'||!Array.isArray(x.log)||!Array.isArray(x.replies)||!Number.isSafeInteger(x.amount)||x.amount<0)||new Set(rows.map(x=>x.id)).size!==rows.length)throw Error("항목 오류");
        extra[kind]=rows;
      }
      const pick = (kind) =>
        (Array.isArray(data[kind]) ? data[kind] : [])
          .map((r) => normalizers[kind](r))
          .filter((c) => c.ok && c.value.id)
          .map((c) => c.value);
      if(pick("schedules").length!==data.schedules.length)throw Error("레코드 오류");
      state = {
        ...structuredClone(EMPTY), ...extra,
        schedules: sortById(pick("schedules")),
        pilotsWon: Math.max(0, Math.round(Number(data.pilotsWon) || 0)),
      };
      save();
      return { schedules: state.schedules.length };
    },
    clear() {
      state = structuredClone(EMPTY);
      storage.removeItem(STORAGE_KEY);
    },
  };
}

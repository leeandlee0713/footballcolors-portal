// 일정·재정장부 저장소. 데이터는 이 브라우저의 localStorage에만 있고 서버나 저장소로 올라가지 않는다.
import { idIssuers, mergeRecords, normalizers, sortById } from "./core.mjs";

export const STORAGE_KEY = "fc-portal:v1";
const EMPTY = { version: 1, schedules: [], ledger: [], pilotsWon: 0, updatedAt: null };

export function createStore(storage) {
  let state = load();

  function load() {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(EMPTY);
      const data = JSON.parse(raw);
      return {
        ...structuredClone(EMPTY),
        ...data,
        schedules: Array.isArray(data.schedules) ? data.schedules : [],
        ledger: Array.isArray(data.ledger) ? data.ledger : [],
      };
    } catch {
      return structuredClone(EMPTY);
    }
  }

  function save() {
    state.updatedAt = new Date().toISOString();
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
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
    setPilotsWon(n) {
      state.pilotsWon = Math.max(0, Math.round(Number(n) || 0));
      save();
    },
    /** 백업 파일 내용. git diff가 깔끔하도록 id 순, 2칸 들여쓰기. */
    exportAll() {
      return JSON.stringify(
        {
          version: 1,
          exportedAt: new Date().toISOString(),
          pilotsWon: state.pilotsWon,
          schedules: sortById(state.schedules),
          ledger: sortById(state.ledger),
        },
        null,
        2,
      );
    },
    /** 백업 파일로 전체를 바꾼다. 검증을 통과한 행만 받는다. */
    restoreAll(text) {
      const data = JSON.parse(text);
      const pick = (kind) =>
        (Array.isArray(data[kind]) ? data[kind] : [])
          .map((r) => normalizers[kind](r))
          .filter((c) => c.ok && c.value.id)
          .map((c) => c.value);
      state = {
        ...structuredClone(EMPTY),
        schedules: sortById(pick("schedules")),
        ledger: sortById(pick("ledger")),
        pilotsWon: Math.max(0, Math.round(Number(data.pilotsWon) || 0)),
      };
      save();
      return { schedules: state.schedules.length, ledger: state.ledger.length };
    },
    clear() {
      state = structuredClone(EMPTY);
      storage.removeItem(STORAGE_KEY);
    },
  };
}

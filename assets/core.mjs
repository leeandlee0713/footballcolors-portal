// 화면과 무관한 순수 로직: 검증, id 발급, 병합, 붙여넣기 파싱, 집계.
// 브라우저와 node --test 양쪽에서 그대로 불러 쓴다.

export const SCHEDULE_FIELDS = ["id", "title", "date", "time", "category", "owner", "priority", "status", "notes"];

export const FIELD_LABELS = {
  id: "ID",
  title: "제목",
  date: "날짜",
  time: "시간",
  category: "분류",
  owner: "담당",
  priority: "우선순위",
  status: "상태",
  notes: "메모",
};

export const STATUS_LABELS = { todo: "예정", doing: "진행중", done: "완료" };

const HEADER_ALIASES = {
  id: "id",
  아이디: "id",
  title: "title",
  제목: "title",
  일정: "title",
  일정명: "title",
  date: "date",
  날짜: "date",
  일자: "date",
  time: "time",
  시간: "time",
  category: "category",
  분류: "category",
  카테고리: "category",
  owner: "owner",
  담당: "owner",
  담당자: "owner",
  priority: "priority",
  우선순위: "priority",
  status: "status",
  상태: "status",
  notes: "notes",
  note: "notes",
  비고: "notes",
  메모: "notes",
};

const STATUS_ALIASES = {
  todo: "todo",
  예정: "todo",
  대기: "todo",
  doing: "doing",
  진행중: "doing",
  진행: "doing",
  done: "done",
  완료: "done",
};

const pad = (n, width = 2) => String(n).padStart(width, "0");
const clean = (v) => (v === null || v === undefined ? "" : String(v).trim());

/** 로컬 시간대 기준 YYYY-MM-DD. */
export function isoDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 실제 달력에 존재하는 YYYY-MM-DD인지 확인한다. */
export function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/** 2026.12.18, 2026/12/18, 20261218 같은 표기를 YYYY-MM-DD로 맞춘다. */
export function normalizeDate(v) {
  const s = clean(v);
  let m = /^(\d{4})[-./\s]+(\d{1,2})[-./\s]+(\d{1,2})\.?$/.exec(s);
  if (!m) m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (!m) m = /^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일$/.exec(s);
  if (!m) return s;
  return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
}

export function formatWon(n) {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? "-" : ""}₩${Math.abs(v).toLocaleString("ko-KR")}`;
}

export function normalizeSchedule(raw) {
  const errors = [];
  const value = {
    id: clean(raw.id),
    title: clean(raw.title),
    date: normalizeDate(raw.date),
    time: clean(raw.time),
    category: clean(raw.category) || "경영·AI관리",
    owner: clean(raw.owner) || "이중협",
    priority: clean(raw.priority).toUpperCase() || "P1",
    status: STATUS_ALIASES[clean(raw.status).toLowerCase().replace(/\s/g, "")] || (clean(raw.status) ? "" : "todo"),
    notes: clean(raw.notes ?? raw.memo),
  };
  if (!value.title) errors.push("제목이 없습니다");
  if (!isValidDate(value.date)) errors.push(`날짜를 읽을 수 없습니다: "${clean(raw.date)}"`);
  if (value.time && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(value.time)) errors.push(`시간 형식이 아닙니다: "${value.time}"`);
  if (value.time) value.time = value.time.padStart(5, "0");
  if (!/^P[0-2]$/.test(value.priority)) errors.push(`우선순위는 P0~P2입니다: "${clean(raw.priority)}"`);
  if (!value.status) errors.push(`상태를 읽을 수 없습니다: "${clean(raw.status)}"`);
  return { ok: errors.length === 0, value, errors };
}

export const normalizers = { schedules: normalizeSchedule };

function nextSeq(list, prefix, width) {
  let max = 0;
  for (const r of list) {
    if (typeof r.id === "string" && r.id.startsWith(prefix)) {
      const n = Number(r.id.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return `${prefix}${pad(max + 1, width)}`;
}

/** SCH-YYYYMMDD-NN */
export function nextScheduleId(list, date) {
  return nextSeq(list, `SCH-${date.replaceAll("-", "")}-`, 2);
}

export const idIssuers = { schedules: nextScheduleId };

export function sortById(list) {
  return [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * 이미 검증된 레코드를 기존 목록에 합친다. id가 없으면 새로 발급한다.
 * id가 겹치면 overwrite에 따라 덮어쓰거나 건너뛴다.
 */
export function mergeRecords(kind, existing, incoming, { overwrite = false } = {}) {
  const list = existing.map((r) => ({ ...r }));
  const index = new Map(list.map((r, i) => [r.id, i]));
  const result = { added: 0, updated: 0, skipped: 0 };
  for (const rec of incoming) {
    const next = { ...rec };
    if (next.id && index.has(next.id)) {
      if (overwrite) {
        list[index.get(next.id)] = next;
        result.updated += 1;
      } else {
        result.skipped += 1;
      }
      continue;
    }
    if (!next.id) next.id = idIssuers[kind](list, next.date);
    index.set(next.id, list.length);
    list.push(next);
    result.added += 1;
  }
  return { list: sortById(list), ...result };
}

/* ── 붙여넣기 파싱 ───────────────────────────────────────── */

function mapHeader(h) {
  const key = clean(h).replace(/[\s_*`]/g, "").toLowerCase();
  return HEADER_ALIASES[key] || clean(h);
}

function rowsFromMatrix(matrix) {
  if (matrix.length < 2) return [];
  const headers = matrix[0].map(mapHeader);
  return matrix
    .slice(1)
    .filter((cells) => cells.some((c) => clean(c)))
    .map((cells) => Object.fromEntries(headers.map((h, i) => [h, clean(cells[i])])));
}

/** 따옴표와 셀 안 줄바꿈을 처리하는 CSV/TSV 파서. */
export function parseDelimited(text, delimiter = ",") {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => clean(c)));
}

function parseMarkdownTable(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"));
  const matrix = lines
    .filter((l) => !/^\|?\s*:?-{2,}/.test(l))
    .map((l) =>
      l
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split(/(?<!\\)\|/)
        .map((c) => c.replace(/\\\|/g, "|").trim()),
    );
  return rowsFromMatrix(matrix);
}

/**
 * 붙여넣은 글에서 행 목록을 뽑는다. JSON, 마크다운 표, CSV, 탭 구분(엑셀 복사) 순으로 판별한다.
 * 반환: { format, rows } — rows는 영문 필드명 객체 배열(검증 전).
 */
export function parsePasted(text, kind) {
  const src = clean(text).replace(/^```[a-z]*\n?/i, "").replace(/```$/, "").trim();
  if (!src) return { format: "empty", rows: [] };
  if (src.startsWith("[") || src.startsWith("{")) {
    const data = JSON.parse(src);
    const arr = Array.isArray(data) ? data : Array.isArray(data[kind]) ? data[kind] : [data];
    const rows = arr
      .filter((r) => r && typeof r === "object")
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [mapHeader(k), v])));
    return { format: "JSON", rows };
  }
  if (/^\s*\|.*\|\s*$/m.test(src)) return { format: "마크다운 표", rows: parseMarkdownTable(src) };
  const firstLine = src.split(/\r?\n/, 1)[0];
  if (firstLine.includes("\t")) return { format: "탭 구분", rows: rowsFromMatrix(parseDelimited(src, "\t")) };
  return { format: "CSV", rows: rowsFromMatrix(parseDelimited(src, ",")) };
}

/** 붙여넣은 글을 파싱하고 행마다 검증한다. */
export function importPreview(text, kind) {
  const { format, rows } = parsePasted(text, kind);
  const checked = rows.map((r) => normalizers[kind](r));
  return {
    format,
    valid: checked.filter((c) => c.ok).map((c) => c.value),
    invalid: checked.filter((c) => !c.ok),
  };
}

/* ── 내보내기 ───────────────────────────────────────────── */

const mdCell = (v) => clean(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function toMarkdown(kind, rows) {
  const fields = SCHEDULE_FIELDS;
  const head = `| ${fields.map((f) => FIELD_LABELS[f]).join(" | ")} |`;
  const rule = `| ${fields.map(() => "---").join(" | ")} |`;
  const body = rows.map((r) => {
    const cells = fields.map((f) => {
      if (f === "status") return STATUS_LABELS[r.status] || r.status;
      return mdCell(r[f]);
    });
    return `| ${cells.join(" | ")} |`;
  });
  return [head, rule, ...body].join("\n");
}

export function toJson(rows) {
  return JSON.stringify(sortById(rows), null, 2);
}

/* ── 집계 ───────────────────────────────────────────────── */

/** 월요일에 시작하는 주의 시작일과 마지막 날(YYYY-MM-DD). */
export function weekRange(today) {
  const d = new Date(`${today}T00:00:00`);
  const offset = (d.getDay() + 6) % 7;
  const start = new Date(d);
  start.setDate(d.getDate() - offset);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { start: isoDate(start), end: isoDate(end) };
}

export function inRange(items, start, end) {
  return items
    .filter((s) => s.date >= start && s.date <= end)
    .sort((a, b) => `${a.date} ${a.time || "99"}`.localeCompare(`${b.date} ${b.time || "99"}`));
}

/** 일정 건수 기준 분류별 비중을 목표 비중과 나란히 돌려준다. */
export function timeShare(items, targets) {
  const total = items.length;
  const known = new Set(targets.map((t) => t.category));
  const rows = targets.map((t) => {
    const count = items.filter((s) => s.category === t.category).length;
    return { ...t, count, share: total ? Math.round((count / total) * 100) : 0 };
  });
  const other = items.filter((s) => !known.has(s.category)).length;
  if (other) rows.push({ category: "그 외", target: 0, count: other, share: Math.round((other / total) * 100) });
  return { total, rows };
}

/** 달력 한 달치 칸(앞뒤 빈칸 포함, 월요일 시작). */
export function calendarCells(ym) {
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const cells = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= days; d += 1) cells.push(`${ym}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function shiftMonth(ym, delta) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

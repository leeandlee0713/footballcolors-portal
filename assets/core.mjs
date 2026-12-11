// 화면과 무관한 순수 로직: 검증, id 발급, 병합, 붙여넣기 파싱, 집계.
// 브라우저와 node --test 양쪽에서 그대로 불러 쓴다.

export const SCHEDULE_FIELDS = ["id", "title", "date", "time", "category", "owner", "priority", "status", "notes"];
export const LEDGER_FIELDS = ["id", "date", "type", "category", "item", "amount", "paymentMethod", "project", "memo"];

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
  type: "구분",
  item: "항목",
  amount: "금액",
  paymentMethod: "결제수단",
  project: "프로젝트",
  memo: "메모",
};

export const STATUS_LABELS = { todo: "예정", doing: "진행중", done: "완료" };
export const TYPE_LABELS = { income: "수입", expense: "지출" };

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
  type: "type",
  구분: "type",
  유형: "type",
  item: "item",
  항목: "item",
  내역: "item",
  내용: "item",
  amount: "amount",
  금액: "amount",
  paymentmethod: "paymentMethod",
  payment: "paymentMethod",
  결제수단: "paymentMethod",
  결제: "paymentMethod",
  project: "project",
  프로젝트: "project",
  사업: "project",
  memo: "memo",
  메모: "memo",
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

const TYPE_ALIASES = {
  income: "income",
  수입: "income",
  매출: "income",
  입금: "income",
  expense: "expense",
  지출: "expense",
  비용: "expense",
  출금: "expense",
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

/** "₩1,300", "1300원", "-5,000" 같은 표기를 정수(원)로 바꾼다. 해석할 수 없으면 NaN. */
export function parseAmount(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : NaN;
  const s = clean(v).replace(/[₩,\s원]/g, "");
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return NaN;
  return Math.round(Number(s));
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

export function normalizeLedger(raw) {
  const errors = [];
  let amount = parseAmount(raw.amount);
  let type = TYPE_ALIASES[clean(raw.type).toLowerCase()] || "";
  // 구분이 비어 있으면 금액 부호로 추정한다.
  if (!type && !clean(raw.type) && Number.isFinite(amount)) type = amount < 0 ? "expense" : "";
  if (Number.isFinite(amount)) amount = Math.abs(amount);
  const value = {
    id: clean(raw.id),
    date: normalizeDate(raw.date),
    type,
    category: clean(raw.category) || "기타",
    item: clean(raw.item ?? raw.title),
    amount,
    paymentMethod: clean(raw.paymentMethod),
    project: clean(raw.project) || "전사공통",
    memo: clean(raw.memo ?? raw.notes),
  };
  if (!isValidDate(value.date)) errors.push(`날짜를 읽을 수 없습니다: "${clean(raw.date)}"`);
  if (!value.type) errors.push(`구분은 수입 또는 지출입니다: "${clean(raw.type)}"`);
  if (!value.item) errors.push("항목이 없습니다");
  if (!Number.isFinite(value.amount)) errors.push(`금액을 읽을 수 없습니다: "${clean(raw.amount)}"`);
  return { ok: errors.length === 0, value, errors };
}

export const normalizers = { schedules: normalizeSchedule, ledger: normalizeLedger };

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

/** FIN-YYYYMM-NNN */
export function nextLedgerId(list, date) {
  return nextSeq(list, `FIN-${date.slice(0, 7).replace("-", "")}-`, 3);
}

export const idIssuers = { schedules: nextScheduleId, ledger: nextLedgerId };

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
  const fields = kind === "schedules" ? SCHEDULE_FIELDS : LEDGER_FIELDS;
  const head = `| ${fields.map((f) => FIELD_LABELS[f]).join(" | ")} |`;
  const rule = `| ${fields.map(() => "---").join(" | ")} |`;
  const body = rows.map((r) => {
    const cells = fields.map((f) => {
      if (f === "status") return STATUS_LABELS[r.status] || r.status;
      if (f === "type") return TYPE_LABELS[r.type] || r.type;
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

export function monthSummary(ledger, ym, infraCategory = "인프라") {
  const out = { income: 0, expense: 0, net: 0, infra: 0, count: 0 };
  for (const e of ledger) {
    if (!e.date.startsWith(ym)) continue;
    out.count += 1;
    if (e.type === "income") out.income += e.amount;
    else {
      out.expense += e.amount;
      if (e.category === infraCategory) out.infra += e.amount;
    }
  }
  out.net = out.income - out.expense;
  return out;
}

/** 거래가 있는 달을 오름차순으로 돌려준다. */
export function ledgerMonths(ledger) {
  return [...new Set(ledger.map((e) => e.date.slice(0, 7)))].sort();
}

export function monthlySeries(ledger) {
  return ledgerMonths(ledger).map((ym) => ({ ym, ...monthSummary(ledger, ym) }));
}

/** 지출을 카테고리별로 합산해 큰 순서로 돌려준다. */
export function categoryTotals(entries, type = "expense") {
  const map = new Map();
  for (const e of entries) {
    if (e.type !== type) continue;
    map.set(e.category, (map.get(e.category) || 0) + e.amount);
  }
  return [...map.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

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

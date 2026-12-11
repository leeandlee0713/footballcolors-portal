import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calendarCells,
  categoryTotals,
  formatWon,
  importPreview,
  mergeRecords,
  monthSummary,
  monthlySeries,
  nextLedgerId,
  nextScheduleId,
  normalizeLedger,
  normalizeSchedule,
  parseAmount,
  parseDelimited,
  shiftMonth,
  timeShare,
  toMarkdown,
  weekRange,
} from "../assets/core.mjs";
import { STORAGE_KEY, createStore } from "../assets/store.mjs";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("id 발급은 같은 날짜·같은 달 안에서 이어진다", () => {
  const sched = [{ id: "SCH-20261218-01" }, { id: "SCH-20261218-03" }, { id: "SCH-20261219-01" }];
  assert.equal(nextScheduleId(sched, "2026-12-18"), "SCH-20261218-04");
  assert.equal(nextScheduleId(sched, "2026-12-20"), "SCH-20261220-01");
  assert.equal(nextLedgerId([{ id: "FIN-202612-009" }], "2026-12-31"), "FIN-202612-010");
  assert.equal(nextLedgerId([{ id: "FIN-202612-009" }], "2027-01-02"), "FIN-202701-001");
});

test("금액 표기를 정수 원으로 읽는다", () => {
  assert.equal(parseAmount("₩1,300"), 1300);
  assert.equal(parseAmount("150000원"), 150000);
  assert.equal(parseAmount("-5,000"), -5000);
  assert.ok(Number.isNaN(parseAmount("약 3천원")));
  assert.equal(formatWon(1234567), "₩1,234,567");
  assert.equal(formatWon(-900), "-₩900");
});

test("일정 검증: 한글 상태, 날짜 표기, 잘못된 값", () => {
  const ok = normalizeSchedule({ title: "미팅", date: "2026.12.18", time: "9:30", status: "진행중", priority: "p0" });
  assert.ok(ok.ok);
  assert.deepEqual([ok.value.date, ok.value.time, ok.value.status, ok.value.priority], ["2026-12-18", "09:30", "doing", "P0"]);
  assert.ok(!normalizeSchedule({ title: "", date: "2026-12-18" }).ok);
  assert.ok(!normalizeSchedule({ title: "x", date: "2026-02-30" }).ok);
  assert.ok(!normalizeSchedule({ title: "x", date: "2026-12-18", status: "보류" }).ok);
});

test("장부 검증: 구분 별칭, 음수 금액은 지출로 본다", () => {
  const a = normalizeLedger({ date: "2026-12-01", type: "지출", item: "도메인", amount: "1,300" });
  assert.ok(a.ok);
  assert.equal(a.value.type, "expense");
  const b = normalizeLedger({ date: "2026-12-01", item: "환불", amount: "-2000" });
  assert.deepEqual([b.ok, b.value.type, b.value.amount], [true, "expense", 2000]);
  assert.ok(!normalizeLedger({ date: "2026-12-01", item: "x", amount: "1000" }).ok);
  assert.ok(!normalizeLedger({ date: "2026-12-01", type: "수입", item: "x", amount: "많음" }).ok);
});

test("병합: 새 id 발급, 중복은 선택에 따라 덮어쓰거나 건너뛴다", () => {
  const existing = [{ id: "FIN-202612-001", date: "2026-12-01", amount: 1 }];
  const incoming = [
    { id: "FIN-202612-001", date: "2026-12-01", amount: 2 },
    { id: "", date: "2026-12-05", amount: 3 },
  ];
  const skip = mergeRecords("ledger", existing, incoming);
  assert.deepEqual([skip.added, skip.updated, skip.skipped], [1, 0, 1]);
  assert.equal(skip.list[0].amount, 1);
  assert.equal(skip.list[1].id, "FIN-202612-002");
  const over = mergeRecords("ledger", existing, incoming, { overwrite: true });
  assert.deepEqual([over.added, over.updated, over.list[0].amount], [1, 1, 2]);
  assert.equal(existing[0].amount, 1, "원본은 바뀌지 않는다");
});

test("CSV: 따옴표 안 쉼표와 줄바꿈", () => {
  assert.deepEqual(parseDelimited('a,b\n"1,5","x\ny"\n'), [
    ["a", "b"],
    ["1,5", "x\ny"],
  ]);
});

test("붙여넣기: 마크다운 표, CSV, JSON, 탭 구분", () => {
  const md = `| 제목 | 날짜 | 상태 |\n|---|---|---|\n| 미팅 | 2026-12-18 | 예정 |\n| 날짜없음 |  | 예정 |`;
  const p1 = importPreview(md, "schedules");
  assert.deepEqual([p1.format, p1.valid.length, p1.invalid.length], ["마크다운 표", 1, 1]);
  assert.equal(p1.valid[0].status, "todo");

  const csv = `날짜,구분,분류,항목,금액\n2026-12-01,지출,인프라,"도메인, 월 환산","1,300"`;
  const p2 = importPreview(csv, "ledger");
  assert.equal(p2.format, "CSV");
  assert.deepEqual([p2.valid[0].item, p2.valid[0].amount], ["도메인, 월 환산", 1300]);

  const json = JSON.stringify({ ledger: [{ date: "2026-12-02", type: "income", item: "대행", amount: 5000 }] });
  assert.equal(importPreview(json, "ledger").valid.length, 1);
  assert.equal(importPreview("```json\n[]\n```", "ledger").valid.length, 0);

  const tsv = "제목\t날짜\n회의\t2026/12/20";
  const p4 = importPreview(tsv, "schedules");
  assert.deepEqual([p4.format, p4.valid[0].date], ["탭 구분", "2026-12-20"]);
  assert.throws(() => importPreview("{깨진 json", "ledger"));
});

test("내보낸 마크다운 표를 다시 가져오면 같은 내용이다", () => {
  const rows = [
    { id: "SCH-20261218-01", title: "A | B", date: "2026-12-18", time: "14:00", category: "영업·제휴", owner: "이중협", priority: "P0", status: "doing", notes: "" },
  ];
  const back = importPreview(toMarkdown("schedules", rows), "schedules");
  assert.deepEqual(back.valid, rows);
});

test("월 집계와 분류별 합계", () => {
  const ledger = [
    { date: "2026-11-30", type: "expense", category: "인프라", amount: 9999 },
    { date: "2026-12-01", type: "expense", category: "인프라", amount: 1300 },
    { date: "2026-12-03", type: "expense", category: "AI구독료", amount: 30000 },
    { date: "2026-12-08", type: "income", category: "B2B대행", amount: 150000 },
  ];
  assert.deepEqual(monthSummary(ledger, "2026-12"), { income: 150000, expense: 31300, net: 118700, infra: 1300, count: 3 });
  assert.deepEqual(monthlySeries(ledger).map((s) => s.ym), ["2026-11", "2026-12"]);
  assert.deepEqual(categoryTotals(ledger.slice(1)), [
    { category: "AI구독료", amount: 30000 },
    { category: "인프라", amount: 1300 },
  ]);
});

test("주 범위는 월요일 시작, 일요일과 연말도 맞다", () => {
  assert.deepEqual(weekRange("2026-12-12"), { start: "2026-12-07", end: "2026-12-13" });
  assert.deepEqual(weekRange("2026-12-13"), { start: "2026-12-07", end: "2026-12-13" });
  assert.deepEqual(weekRange("2026-12-31"), { start: "2026-12-28", end: "2027-01-03" });
});

test("달력 칸과 달 이동", () => {
  const cells = calendarCells("2026-12");
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.indexOf("2026-12-01"), 1, "2026-12-01은 화요일");
  assert.equal(cells.filter(Boolean).length, 31);
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
});

test("시간 배분: 목표에 없는 분류는 '그 외'로 모은다", () => {
  const targets = [{ category: "플랫폼", target: 30 }, { category: "영업·제휴", target: 25 }];
  const r = timeShare([{ category: "플랫폼" }, { category: "플랫폼" }, { category: "영업·제휴" }, { category: "기타" }], targets);
  assert.equal(r.total, 4);
  assert.deepEqual(r.rows.map((x) => [x.category, x.share]), [["플랫폼", 50], ["영업·제휴", 25], ["그 외", 25]]);
  assert.equal(timeShare([], targets).rows[0].share, 0);
});

test("저장소: 추가·수정·삭제·백업·복원", () => {
  const storage = memoryStorage();
  const store = createStore(storage);
  const a = store.upsert("schedules", { title: "미팅", date: "2026-12-18" });
  assert.equal(a.value.id, "SCH-20261218-01");
  assert.ok(!store.upsert("schedules", { title: "", date: "2026-12-18" }).ok);
  store.upsert("schedules", { id: a.value.id, title: "미팅 변경", date: "2026-12-18" });
  assert.deepEqual(store.list("schedules").map((s) => s.title), ["미팅 변경"]);
  store.upsert("ledger", { date: "2026-12-01", type: "지출", item: "도메인", amount: 1300 });
  store.setPilotsWon(2);

  const backup = store.exportAll();
  const reopened = createStore(storage);
  assert.equal(reopened.list("ledger")[0].id, "FIN-202612-001");

  reopened.remove("schedules", a.value.id);
  assert.equal(reopened.list("schedules").length, 0);
  assert.deepEqual(reopened.restoreAll(backup), { schedules: 1, ledger: 1 });
  assert.equal(reopened.state.pilotsWon, 2);
  reopened.clear();
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test("저장소: 깨진 저장값이 있어도 빈 상태로 시작한다", () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, "{broken");
  assert.deepEqual(createStore(storage).list("ledger"), []);
});

test("샘플 데이터는 모두 검증을 통과한다", async () => {
  const { readFile } = await import("node:fs/promises");
  const sample = JSON.parse(await readFile(new URL("../data/sample.json", import.meta.url), "utf8"));
  assert.equal(sample.schedules.length, 5);
  assert.equal(sample.ledger.length, 10);
  for (const s of sample.schedules) assert.deepEqual(normalizeSchedule(s).errors, []);
  for (const e of sample.ledger) assert.deepEqual(normalizeLedger(e).errors, []);
});

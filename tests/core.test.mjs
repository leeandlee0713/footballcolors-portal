import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calendarCells,
  formatWon,
  importPreview,
  mergeRecords,
  nextScheduleId,
  normalizeSchedule,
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

test("id 발급은 같은 날짜 안에서 이어진다", () => {
  const sched = [{ id: "SCH-20261218-01" }, { id: "SCH-20261218-03" }, { id: "SCH-20261219-01" }];
  assert.equal(nextScheduleId(sched, "2026-12-18"), "SCH-20261218-04");
  assert.equal(nextScheduleId(sched, "2026-12-20"), "SCH-20261220-01");
});

test("영업 예상 금액을 원으로 표시한다", () => {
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

test("병합: 새 id 발급, 중복은 선택에 따라 덮어쓰거나 건너뛴다", () => {
  const existing = [{ id: "SCH-20261201-01", date: "2026-12-01", amount: 1 }];
  const incoming = [
    { id: "SCH-20261201-01", date: "2026-12-01", amount: 2 },
    { id: "", date: "2026-12-05", amount: 3 },
  ];
  const skip = mergeRecords("schedules", existing, incoming);
  assert.deepEqual([skip.added, skip.updated, skip.skipped], [1, 0, 1]);
  assert.equal(skip.list[0].amount, 1);
  assert.equal(skip.list[1].id, "SCH-20261205-01");
  const over = mergeRecords("schedules", existing, incoming, { overwrite: true });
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

  const csv = `날짜,제목\n2026-12-01,"도메인, 검토"`;
  const p2 = importPreview(csv, "schedules");
  assert.equal(p2.format, "CSV");
  assert.equal(p2.valid[0].title, "도메인, 검토");

  const json = JSON.stringify({ schedules: [{ date: "2026-12-02", title: "미팅" }] });
  assert.equal(importPreview(json, "schedules").valid.length, 1);
  assert.equal(importPreview("```json\n[]\n```", "schedules").valid.length, 0);

  const tsv = "제목\t날짜\n회의\t2026/12/20";
  const p4 = importPreview(tsv, "schedules");
  assert.deepEqual([p4.format, p4.valid[0].date], ["탭 구분", "2026-12-20"]);
  assert.throws(() => importPreview("{깨진 json", "schedules"));
});

test("내보낸 마크다운 표를 다시 가져오면 같은 내용이다", () => {
  const rows = [
    { id: "SCH-20261218-01", title: "A | B", date: "2026-12-18", time: "14:00", category: "영업·제휴", owner: "이중협", priority: "P0", status: "doing", notes: "" },
  ];
  const back = importPreview(toMarkdown("schedules", rows), "schedules");
  assert.deepEqual(back.valid, rows);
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
  store.setPilotsWon(2);

  const backup = store.exportAll();
  const reopened = createStore(storage);

  reopened.remove("schedules", a.value.id);
  assert.equal(reopened.list("schedules").length, 0);
  assert.deepEqual(reopened.restoreAll(backup), { schedules: 1 });
  assert.equal(reopened.state.pilotsWon, 2);
  reopened.clear();
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test("저장소: 깨진 저장값이 있어도 빈 상태로 시작한다", () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, "{broken");
  assert.deepEqual(createStore(storage).list("schedules"), []);
});

test("샘플 데이터는 모두 검증을 통과한다", async () => {
  const { readFile } = await import("node:fs/promises");
  const sample = JSON.parse(await readFile(new URL("../data/sample.json", import.meta.url), "utf8"));
  assert.equal(sample.schedules.length, 5);
  for (const s of sample.schedules) assert.deepEqual(normalizeSchedule(s).errors, []);
});

import {
  FIELD_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
  calendarCells,
  categoryTotals,
  formatWon,
  importPreview,
  inRange,
  isoDate,
  ledgerMonths,
  monthSummary,
  monthlySeries,
  shiftMonth,
  timeShare,
  toJson,
  toMarkdown,
  weekRange,
} from "./core.mjs";
import { createStore } from "./store.mjs";

const ROUTES = [
  { id: "dashboard", label: "대시보드" },
  { id: "schedule", label: "일정" },
  { id: "ledger", label: "재정장부" },
  { id: "company", label: "회사·운영체계" },
  { id: "data", label: "데이터" },
];
const KIND_LABELS = { schedules: "일정", ledger: "재정장부" };
const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"];

const store = createStore(window.localStorage);
const today = isoDate(new Date());
const ui = {
  route: "dashboard",
  schedule: { status: "all", month: today.slice(0, 7) },
  ledger: { month: today.slice(0, 7), type: "all", q: "" },
  importer: { kind: "schedules", preview: null },
};
let company = null;

const $ = (sel, root = document) => root.querySelector(sel);
const main = $("#main");

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 2600);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast(`${label} 복사했습니다.`);
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const fmtDay = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return `${d.getMonth() + 1}/${d.getDate()} (${WEEKDAYS[(d.getDay() + 6) % 7]})`;
};
const fmtMonth = (ym) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월`;

/* ── 공통 조각 ──────────────────────────────────────────── */

function kpi(label, value, sub = "", tone = "") {
  return `<div class="kpi ${tone}"><p class="kpi-label">${esc(label)}</p><p class="kpi-value">${value}</p>${
    sub ? `<p class="kpi-sub">${sub}</p>` : ""
  }</div>`;
}

function meter(value, max, label) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const over = value > max;
  return `<div class="meter ${over ? "is-over" : ""}" role="img" aria-label="${esc(label)}">
    <div class="meter-fill" style="width:${pct}%"></div></div>`;
}

function empty(text) {
  return `<p class="empty">${esc(text)}</p>`;
}

function scheduleRow(s, { actions = true } = {}) {
  return `<li class="sched status-${esc(s.status)}">
    <span class="sched-when">${esc(fmtDay(s.date))}${s.time ? ` ${esc(s.time)}` : ""}</span>
    <span class="sched-title">${esc(s.title)}</span>
    <span class="tag">${esc(s.category)}</span>
    <span class="tag">${esc(s.owner)}</span>
    <span class="tag prio-${esc(s.priority)}">${esc(s.priority)}</span>
    <span class="tag state">${esc(STATUS_LABELS[s.status] || s.status)}</span>
    ${
      actions
        ? `<span class="row-actions">
        <button type="button" data-action="edit" data-kind="schedules" data-id="${esc(s.id)}">수정</button>
        <button type="button" data-action="delete" data-kind="schedules" data-id="${esc(s.id)}">삭제</button></span>`
        : ""
    }
    ${s.notes ? `<span class="sched-notes">${esc(s.notes)}</span>` : ""}
  </li>`;
}

function toolbarButtons(kind) {
  return `<div class="toolbar-actions">
    <button type="button" class="primary" data-action="add" data-kind="${kind}">추가</button>
    <button type="button" data-action="open-import" data-kind="${kind}">붙여넣어 가져오기</button>
    <button type="button" data-action="copy-md" data-kind="${kind}">마크다운 복사</button>
    <button type="button" data-action="copy-json" data-kind="${kind}">JSON 복사</button>
  </div>`;
}

/* ── 대시보드 ───────────────────────────────────────────── */

function viewDashboard() {
  const { schedules, ledger, pilotsWon } = store.state;
  const ym = today.slice(0, 7);
  const limit = company.infraBudget.monthlyLimit;
  const sum = monthSummary(ledger, ym, company.infraBudget.category);
  const week = weekRange(today);
  const weekItems = inRange(schedules, week.start, week.end);
  const share = timeShare(weekItems, company.timeTargets);
  const target = company.northStar.target;
  const isEmpty = !schedules.length && !ledger.length;

  return `
  ${
    isEmpty
      ? `<section class="notice"><p>아직 입력한 데이터가 없습니다. 일정과 재정장부는 이 브라우저에만 저장됩니다.</p>
        <div class="toolbar-actions"><button type="button" data-action="load-sample">샘플 데이터로 둘러보기</button>
        <a class="button" href="#/data">백업 파일 복원</a></div></section>`
      : ""
  }
  <section>
    <h2>${esc(company.northStar.label)}</h2>
    <div class="kpi-grid">
      <div class="kpi accent">
        <p class="kpi-label">${esc(company.northStar.goal)}</p>
        <p class="kpi-value">${pilotsWon}<span class="kpi-of"> / ${target}</span></p>
        ${meter(pilotsWon, target, `파일럿 ${pilotsWon}건 / 목표 ${target}건`)}
        <p class="kpi-sub stepper">
          <button type="button" data-action="pilot" data-delta="-1" aria-label="수주 건수 줄이기">−</button>
          <button type="button" data-action="pilot" data-delta="1" aria-label="수주 건수 늘리기">+</button>
        </p>
      </div>
      ${kpi(`${fmtMonth(ym)} 수입`, esc(formatWon(sum.income)))}
      ${kpi(`${fmtMonth(ym)} 지출`, esc(formatWon(sum.expense)))}
      ${kpi("순현금흐름", esc(formatWon(sum.net)), "", sum.net < 0 ? "negative" : "")}
      <div class="kpi ${sum.infra > limit ? "negative" : ""}">
        <p class="kpi-label">월 인프라비 (한도 ${esc(formatWon(limit))})</p>
        <p class="kpi-value">${esc(formatWon(sum.infra))}</p>
        ${meter(sum.infra, limit, `인프라비 ${formatWon(sum.infra)} / 한도 ${formatWon(limit)}`)}
        <p class="kpi-sub">${sum.infra > limit ? `한도 초과 ${esc(formatWon(sum.infra - limit))}` : `남은 한도 ${esc(formatWon(limit - sum.infra))}`}</p>
      </div>
    </div>
  </section>
  <section>
    <h2>이번 주 일정 <small>${esc(fmtDay(week.start))} ~ ${esc(fmtDay(week.end))}</small></h2>
    ${weekItems.length ? `<ul class="sched-list">${weekItems.map((s) => scheduleRow(s, { actions: false })).join("")}</ul>` : empty("이번 주 일정이 없습니다.")}
  </section>
  <section>
    <h2>이번 주 시간 배분 <small>일정 건수 기준</small></h2>
    ${shareTable(share)}
  </section>`;
}

function shareTable(share) {
  if (!share.total) return empty("이번 주 일정이 있어야 집계됩니다.");
  return `<div class="table-wrap"><table class="share">
    <thead><tr><th>분류</th><th class="num">건수</th><th class="num">실제</th><th class="num">목표</th><th>실제 비중</th></tr></thead>
    <tbody>${share.rows
      .map(
        (r) => `<tr><td>${esc(r.category)}</td><td class="num">${r.count}</td><td class="num">${r.share}%</td>
        <td class="num">${r.target}%</td><td>${meter(r.share, 100, `${r.category} ${r.share}%`)}</td></tr>`,
      )
      .join("")}</tbody></table></div>`;
}

/* ── 일정 ───────────────────────────────────────────────── */

function filteredSchedules() {
  const { status, month } = ui.schedule;
  return store
    .list("schedules")
    .filter((s) => s.date.startsWith(month) && (status === "all" || s.status === status))
    .sort((a, b) => `${a.date} ${a.time || "99"}`.localeCompare(`${b.date} ${b.time || "99"}`));
}

function viewSchedule() {
  const { status, month } = ui.schedule;
  const all = store.list("schedules");
  const week = weekRange(today);
  const weekItems = inRange(all, week.start, week.end).filter((s) => status === "all" || s.status === status);
  const monthItems = filteredSchedules();
  const byDate = new Map();
  for (const s of monthItems) byDate.set(s.date, [...(byDate.get(s.date) || []), s]);

  const chips = [["all", "전체"], ...Object.entries(STATUS_LABELS)]
    .map(
      ([v, label]) =>
        `<button type="button" class="chip" data-action="sched-status" data-value="${v}" aria-pressed="${status === v}">${esc(label)}</button>`,
    )
    .join("");

  return `
  <section class="toolbar">
    <div class="chips" role="group" aria-label="상태 필터">${chips}</div>
    ${toolbarButtons("schedules")}
  </section>
  <section>
    <h2>이번 주 <small>${esc(fmtDay(week.start))} ~ ${esc(fmtDay(week.end))}</small></h2>
    ${weekItems.length ? `<ul class="sched-list">${weekItems.map((s) => scheduleRow(s)).join("")}</ul>` : empty("해당하는 일정이 없습니다.")}
  </section>
  <section>
    <div class="section-head">
      <h2>${esc(fmtMonth(month))}</h2>
      <div class="month-nav">
        <button type="button" data-action="sched-month" data-delta="-1" aria-label="이전 달">‹</button>
        <button type="button" data-action="sched-month" data-delta="0">이번 달</button>
        <button type="button" data-action="sched-month" data-delta="1" aria-label="다음 달">›</button>
      </div>
    </div>
    <div class="calendar" role="grid" aria-label="${esc(fmtMonth(month))} 달력">
      ${WEEKDAYS.map((d) => `<div class="cal-head" role="columnheader">${d}</div>`).join("")}
      ${calendarCells(month)
        .map((date) => {
          if (!date) return `<div class="cal-cell is-blank" role="gridcell"></div>`;
          const items = byDate.get(date) || [];
          return `<div class="cal-cell ${date === today ? "is-today" : ""}" role="gridcell">
            <button type="button" class="cal-date" data-action="add" data-kind="schedules" data-date="${date}" aria-label="${date} 일정 추가">${Number(date.slice(8))}</button>
            ${items
              .map(
                (s) =>
                  `<button type="button" class="cal-item status-${esc(s.status)}" data-action="edit" data-kind="schedules" data-id="${esc(s.id)}">${s.time ? `${esc(s.time)} ` : ""}${esc(s.title)}</button>`,
              )
              .join("")}
          </div>`;
        })
        .join("")}
    </div>
  </section>
  <section>
    <h2>${esc(fmtMonth(month))} 목록 <small>${monthItems.length}건</small></h2>
    ${monthItems.length ? `<ul class="sched-list">${monthItems.map((s) => scheduleRow(s)).join("")}</ul>` : empty("해당하는 일정이 없습니다.")}
  </section>`;
}

/* ── 재정장부 ───────────────────────────────────────────── */

function filteredLedger() {
  const { month, type, q } = ui.ledger;
  const needle = q.trim().toLowerCase();
  return store
    .list("ledger")
    .filter(
      (e) =>
        (month === "all" || e.date.startsWith(month)) &&
        (type === "all" || e.type === type) &&
        (!needle || [e.item, e.category, e.project, e.memo, e.paymentMethod, e.id].join(" ").toLowerCase().includes(needle)),
    )
    .sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));
}

function barChart(series) {
  if (!series.length) return empty("거래를 입력하면 월별 추이가 보입니다.");
  const max = Math.max(1, ...series.flatMap((s) => [s.income, s.expense]));
  const W = Math.max(320, series.length * 96);
  const H = 180;
  const base = H - 28;
  const top = 18;
  const scale = (v) => ((base - top) * v) / max;
  const short = (v) => (v >= 10000 ? `${Math.round(v / 1000) / 10}만` : v.toLocaleString("ko-KR"));
  const groups = series
    .map((s, i) => {
      const x = i * 96 + 20;
      const hi = scale(s.income);
      const he = scale(s.expense);
      return `<g>
        <rect class="bar-income" x="${x}" y="${base - hi}" width="24" height="${hi}"><title>${fmtMonth(s.ym)} 수입 ${formatWon(s.income)}</title></rect>
        <rect class="bar-expense" x="${x + 28}" y="${base - he}" width="24" height="${he}"><title>${fmtMonth(s.ym)} 지출 ${formatWon(s.expense)}</title></rect>
        <text class="bar-value" x="${x + 12}" y="${base - hi - 4}" text-anchor="middle">${short(s.income)}</text>
        <text class="bar-value" x="${x + 40}" y="${base - he - 4}" text-anchor="middle">${short(s.expense)}</text>
        <text class="bar-label" x="${x + 26}" y="${H - 8}" text-anchor="middle">${s.ym.slice(2)}</text>
      </g>`;
    })
    .join("");
  return `<div class="chart-wrap"><svg class="chart" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="월별 수입과 지출 막대 차트">
    <line class="axis" x1="0" y1="${base}" x2="${W}" y2="${base}"/>${groups}</svg></div>
    <p class="legend"><span class="swatch income"></span>수입 <span class="swatch expense"></span>지출</p>
    <div class="table-wrap"><table><thead><tr><th>월</th><th class="num">수입</th><th class="num">지출</th><th class="num">순현금</th></tr></thead>
    <tbody>${series
      .map(
        (s) =>
          `<tr><td>${esc(fmtMonth(s.ym))}</td><td class="num">${esc(formatWon(s.income))}</td><td class="num">${esc(formatWon(s.expense))}</td><td class="num ${s.net < 0 ? "negative" : ""}">${esc(formatWon(s.net))}</td></tr>`,
      )
      .join("")}</tbody></table></div>`;
}

function viewLedger() {
  const all = store.list("ledger");
  const { month, type, q } = ui.ledger;
  const months = [...new Set([...ledgerMonths(all), today.slice(0, 7)])].sort().reverse();
  const rows = filteredLedger();
  const scope = month === "all" ? all : all.filter((e) => e.date.startsWith(month));
  const sum = scope.reduce(
    (acc, e) => {
      acc[e.type] += e.amount;
      if (e.type === "expense" && e.category === company.infraBudget.category) acc.infra += e.amount;
      return acc;
    },
    { income: 0, expense: 0, infra: 0 },
  );
  const cats = categoryTotals(scope);
  const catMax = Math.max(1, ...cats.map((c) => c.amount));
  const limit = company.infraBudget.monthlyLimit;
  const scopeLabel = month === "all" ? "전체 기간" : fmtMonth(month);

  return `
  <section class="toolbar">
    <div class="filters">
      <label>기간 <select data-filter="ledger.month">
        <option value="all" ${month === "all" ? "selected" : ""}>전체</option>
        ${months.map((m) => `<option value="${m}" ${m === month ? "selected" : ""}>${esc(fmtMonth(m))}</option>`).join("")}
      </select></label>
      <label>구분 <select data-filter="ledger.type">
        ${[["all", "전체"], ...Object.entries(TYPE_LABELS)].map(([v, l]) => `<option value="${v}" ${v === type ? "selected" : ""}>${l}</option>`).join("")}
      </select></label>
      <label>검색 <input type="search" data-filter="ledger.q" value="${esc(q)}" placeholder="항목, 분류, 메모"></label>
    </div>
    ${toolbarButtons("ledger")}
  </section>
  <section>
    <h2>${esc(scopeLabel)} 요약</h2>
    <div class="kpi-grid">
      ${kpi("총수입", esc(formatWon(sum.income)))}
      ${kpi("총지출", esc(formatWon(sum.expense)))}
      ${kpi("순현금흐름", esc(formatWon(sum.income - sum.expense)), "", sum.income - sum.expense < 0 ? "negative" : "accent")}
      ${
        month === "all"
          ? kpi("인프라 지출 합계", esc(formatWon(sum.infra)), `월 한도 ${esc(formatWon(limit))}`)
          : `<div class="kpi ${sum.infra > limit ? "negative" : ""}"><p class="kpi-label">인프라비 (한도 ${esc(formatWon(limit))})</p>
             <p class="kpi-value">${esc(formatWon(sum.infra))}</p>${meter(sum.infra, limit, `인프라비 ${formatWon(sum.infra)} / 한도 ${formatWon(limit)}`)}</div>`
      }
    </div>
  </section>
  <div class="two-col">
    <section>
      <h2>월별 손익</h2>
      ${barChart(monthlySeries(all))}
    </section>
    <section>
      <h2>${esc(scopeLabel)} 분류별 지출</h2>
      ${
        cats.length
          ? `<ul class="cat-list">${cats
              .map(
                (c) =>
                  `<li><span class="cat-name">${esc(c.category)}</span><span class="cat-amount">${esc(formatWon(c.amount))}</span>${meter(c.amount, catMax, `${c.category} ${formatWon(c.amount)}`)}</li>`,
              )
              .join("")}</ul>`
          : empty("지출 내역이 없습니다.")
      }
    </section>
  </div>
  <section>
    <h2>거래 내역 <small>${rows.length}건</small></h2>
    ${
      rows.length
        ? `<div class="table-wrap"><table class="ledger">
        <thead><tr><th>날짜</th><th>구분</th><th>분류</th><th>항목</th><th class="num">금액</th><th>결제</th><th>프로젝트</th><th>메모</th><th></th></tr></thead>
        <tbody>${rows
          .map(
            (e) => `<tr class="type-${esc(e.type)}">
            <td class="nowrap">${esc(e.date)}</td><td>${esc(TYPE_LABELS[e.type])}</td><td>${esc(e.category)}</td><td>${esc(e.item)}</td>
            <td class="num">${e.type === "expense" ? "-" : "+"}${esc(formatWon(e.amount))}</td>
            <td>${esc(e.paymentMethod)}</td><td>${esc(e.project)}</td><td>${esc(e.memo)}</td>
            <td class="row-actions"><button type="button" data-action="edit" data-kind="ledger" data-id="${esc(e.id)}">수정</button>
            <button type="button" data-action="delete" data-kind="ledger" data-id="${esc(e.id)}">삭제</button></td></tr>`,
          )
          .join("")}</tbody></table></div>`
        : empty("해당하는 거래가 없습니다.")
    }
  </section>`;
}

/* ── 회사·운영체계 ──────────────────────────────────────── */

function viewCompany() {
  const c = company;
  return `
  <section>
    <h2>${esc(c.name)} <small>${esc(c.nameEn)}</small></h2>
    <dl class="facts">
      <dt>대표이사</dt><dd>${esc(c.ceo)}</dd>
      <dt>미션</dt><dd>${esc(c.mission)}</dd>
      <dt>${esc(c.northStar.label)}</dt><dd>${esc(c.northStar.goal)} ${c.northStar.target}건. ${esc(c.northStar.detail)}</dd>
      <dt>인프라 원칙</dt><dd>${esc(c.infraBudget.principle)}</dd>
    </dl>
  </section>
  <section>
    <h2>사업 포트폴리오</h2>
    <div class="card-grid">${c.portfolio
      .map(
        (p) => `<article class="card"><p class="grade grade-${esc(p.grade)}">${esc(p.grade)}</p>
        <h3>${esc(p.name)}</h3><p class="card-role">${esc(p.role)}</p><p>${esc(p.detail)}</p></article>`,
      )
      .join("")}</div>
  </section>
  <section>
    <h2>조직·AI 운영체계</h2>
    <div class="card-grid">${c.org
      .map(
        (o) => `<article class="card"><p class="org-no">${esc(o.no)}</p>
        <h3>${esc(o.name)}</h3><p class="card-role">${esc(o.title)}</p>
        ${o.model ? `<p><span class="tag model">${esc(o.model)}</span> <span class="tag">${esc(o.mode)}</span></p>` : ""}
        <details><summary>역할</summary><ul>${o.roles.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></details></article>`,
      )
      .join("")}</div>
  </section>
  <section>
    <h2>거버넌스</h2>
    <div class="card-grid">${c.governance
      .map((g) => `<article class="card"><h3>${esc(g.title)}</h3><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></article>`)
      .join("")}</div>
  </section>
  <p class="hint">이 화면의 내용은 저장소의 <code>data/company.json</code>을 고치면 바뀝니다.</p>`;
}

/* ── 데이터 ─────────────────────────────────────────────── */

function viewData() {
  const { schedules, ledger, updatedAt } = store.state;
  return `
  <section>
    <h2>데이터가 있는 곳</h2>
    <p class="prose">일정과 재정장부는 <strong>지금 쓰는 이 브라우저</strong>에만 저장됩니다. 인터넷으로 전송되지 않고 GitHub 저장소에도 올라가지 않습니다.
    그래서 다른 기기나 다른 브라우저에서는 보이지 않고, 브라우저 데이터를 지우면 함께 사라집니다. 백업 파일을 정기적으로 내려받아 두세요.</p>
    <dl class="facts">
      <dt>일정</dt><dd>${schedules.length}건</dd>
      <dt>재정장부</dt><dd>${ledger.length}건</dd>
      <dt>마지막 저장</dt><dd>${updatedAt ? esc(new Date(updatedAt).toLocaleString("ko-KR")) : "없음"}</dd>
    </dl>
  </section>
  <section>
    <h2>백업과 복원</h2>
    <div class="toolbar-actions">
      <button type="button" class="primary" data-action="backup">백업 파일 내려받기</button>
      <label class="button">백업 파일로 복원<input type="file" accept="application/json,.json" data-action="restore" hidden></label>
    </div>
    <p class="hint">복원하면 지금 데이터가 백업 파일 내용으로 모두 바뀝니다. 다른 기기로 옮길 때도 이 두 버튼을 씁니다.</p>
  </section>
  <section>
    <h2>샘플과 초기화</h2>
    <div class="toolbar-actions">
      <button type="button" data-action="load-sample">샘플 데이터 넣기</button>
      <button type="button" class="danger" data-action="clear-all">모든 데이터 지우기</button>
    </div>
    <p class="hint">샘플은 화면 확인용 가상 데이터이며 기존 데이터에 합쳐집니다.</p>
  </section>`;
}

/* ── 입력 폼 ────────────────────────────────────────────── */

function fieldInput(kind, f, rec) {
  const v = esc(rec[f] ?? "");
  const opt = company.options;
  const select = (pairs) =>
    `<select name="${f}">${pairs.map(([val, label]) => `<option value="${esc(val)}" ${val === rec[f] ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>`;
  const withList = (items) =>
    `<input name="${f}" value="${v}" list="list-${f}"><datalist id="list-${f}">${items.map((i) => `<option value="${esc(i)}">`).join("")}</datalist>`;
  if (f === "date") return `<input type="date" name="date" value="${v}" required>`;
  if (f === "time") return `<input type="time" name="time" value="${v}">`;
  if (f === "amount") return `<input type="number" name="amount" value="${v}" min="0" step="1" inputmode="numeric" required>`;
  if (f === "priority") return select(["P0", "P1", "P2"].map((p) => [p, p]));
  if (f === "status") return select(Object.entries(STATUS_LABELS));
  if (f === "type") return select(Object.entries(TYPE_LABELS));
  if (f === "owner") return withList(opt.owners);
  if (f === "paymentMethod") return withList(opt.paymentMethods);
  if (f === "project") return withList(opt.projects);
  if (f === "category") return withList(kind === "schedules" ? company.timeTargets.map((t) => t.category) : opt.ledgerCategories);
  if (f === "notes" || f === "memo") return `<textarea name="${f}" rows="2">${v}</textarea>`;
  return `<input name="${f}" value="${v}" ${f === "title" || f === "item" ? "required" : ""}>`;
}

function openForm(kind, rec) {
  const fields =
    kind === "schedules"
      ? ["title", "date", "time", "category", "owner", "priority", "status", "notes"]
      : ["date", "type", "category", "item", "amount", "paymentMethod", "project", "memo"];
  const dlg = $("#form-dialog");
  dlg.innerHTML = `<form method="dialog" data-kind="${kind}" data-id="${esc(rec.id || "")}">
    <h2>${KIND_LABELS[kind]} ${rec.id ? "수정" : "추가"}</h2>
    ${rec.id ? `<p class="hint">${esc(rec.id)}</p>` : ""}
    <div class="form-grid">${fields.map((f) => `<label class="f-${f}">${FIELD_LABELS[f]}${fieldInput(kind, f, rec)}</label>`).join("")}</div>
    ${kind === "ledger" ? `<p class="hint">계좌번호나 카드번호는 적지 마세요. 결제수단은 종류만 적습니다.</p>` : ""}
    <p class="form-error" role="alert" hidden></p>
    <div class="dialog-actions"><button type="button" data-action="close-dialog">취소</button><button type="submit" class="primary">저장</button></div>
  </form>`;
  dlg.showModal();
}

function submitForm(form) {
  const kind = form.dataset.kind;
  const raw = Object.fromEntries(new FormData(form).entries());
  raw.id = form.dataset.id;
  const result = store.upsert(kind, raw);
  if (!result.ok) {
    const err = $(".form-error", form);
    err.textContent = result.errors.join(" · ");
    err.hidden = false;
    return;
  }
  $("#form-dialog").close();
  if (kind === "schedules") ui.schedule.month = result.value.date.slice(0, 7);
  toast(`${KIND_LABELS[kind]} ${result.value.id} 저장했습니다.`);
  render();
}

/* ── 붙여넣어 가져오기 ──────────────────────────────────── */

function openImport(kind) {
  ui.importer = { kind, preview: null };
  const example =
    kind === "schedules"
      ? "| 제목 | 날짜 | 시간 | 분류 | 담당 | 우선순위 | 상태 | 메모 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| 파일럿 미팅 | 2026-12-18 | 14:00 | 영업·제휴 | 이중협 | P0 | 예정 | |"
      : "날짜,구분,분류,항목,금액,결제수단,프로젝트,메모\n2026-12-01,지출,인프라,도메인 월 환산,1300,카드,플랫폼 풋볼컬러스 유스,";
  const dlg = $("#import-dialog");
  dlg.innerHTML = `<form method="dialog">
    <h2>${KIND_LABELS[kind]} 붙여넣어 가져오기</h2>
    <p class="hint">다른 AI 채팅방에서 받은 JSON, 마크다운 표, CSV, 엑셀에서 복사한 표를 그대로 붙여넣으세요. 첫 줄은 열 이름이어야 합니다.</p>
    <textarea id="import-text" rows="8" placeholder="${esc(example)}" aria-label="가져올 내용"></textarea>
    <div class="toolbar-actions">
      <label class="button">파일에서 읽기<input type="file" accept=".json,.csv,.md,.txt,.tsv" data-action="import-file" hidden></label>
      <button type="button" data-action="import-preview">미리보기</button>
    </div>
    <div id="import-result"></div>
    <div class="dialog-actions">
      <label class="check"><input type="checkbox" id="import-overwrite"> ID가 같은 항목은 덮어쓰기</label>
      <button type="button" data-action="close-dialog">닫기</button>
      <button type="button" class="primary" data-action="import-apply" disabled>가져오기</button>
    </div>
  </form>`;
  dlg.showModal();
}

function previewImport() {
  const { kind } = ui.importer;
  const box = $("#import-result");
  const apply = $('[data-action="import-apply"]');
  let preview;
  try {
    preview = importPreview($("#import-text").value, kind);
  } catch (e) {
    ui.importer.preview = null;
    apply.disabled = true;
    box.innerHTML = `<p class="form-error">내용을 읽지 못했습니다. JSON 형식이 맞는지 확인하세요. (${esc(e.message)})</p>`;
    return;
  }
  ui.importer.preview = preview;
  apply.disabled = preview.valid.length === 0;
  const existing = new Set(store.list(kind).map((r) => r.id));
  const dup = preview.valid.filter((r) => r.id && existing.has(r.id)).length;
  const cols = kind === "schedules" ? ["date", "time", "title", "category", "status"] : ["date", "type", "category", "item", "amount"];
  const cell = (r, f) =>
    f === "status" ? STATUS_LABELS[r.status] : f === "type" ? TYPE_LABELS[r.type] : f === "amount" ? formatWon(r.amount) : r[f];
  box.innerHTML = `
    <p class="import-summary">${esc(preview.format)}로 읽었습니다. 가져올 수 있는 행 <strong>${preview.valid.length}</strong>건${
      dup ? `, 그중 기존 ID와 겹치는 행 ${dup}건` : ""
    }${preview.invalid.length ? `, 문제가 있어 제외되는 행 <strong>${preview.invalid.length}</strong>건` : ""}.</p>
    ${
      preview.valid.length
        ? `<div class="table-wrap preview"><table><thead><tr>${cols.map((f) => `<th>${FIELD_LABELS[f]}</th>`).join("")}</tr></thead>
        <tbody>${preview.valid.map((r) => `<tr>${cols.map((f) => `<td>${esc(cell(r, f))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
        : ""
    }
    ${
      preview.invalid.length
        ? `<ul class="import-errors">${preview.invalid
            .map((c) => `<li>${esc(c.value.title || c.value.item || "(이름 없음)")}: ${esc(c.errors.join(", "))}</li>`)
            .join("")}</ul>`
        : ""
    }`;
}

function applyImport() {
  const { kind, preview } = ui.importer;
  if (!preview?.valid.length) return;
  const r = store.merge(kind, preview.valid, { overwrite: $("#import-overwrite").checked });
  $("#import-dialog").close();
  toast(`추가 ${r.added}건, 덮어쓰기 ${r.updated}건, 건너뜀 ${r.skipped}건`);
  render();
}

/* ── 이벤트 ─────────────────────────────────────────────── */

const actions = {
  add(el) {
    const kind = el.dataset.kind;
    openForm(kind, kind === "schedules" ? { date: el.dataset.date || today, priority: "P1", status: "todo" } : { date: today, type: "expense" });
  },
  edit(el) {
    const rec = store.list(el.dataset.kind).find((r) => r.id === el.dataset.id);
    if (rec) openForm(el.dataset.kind, rec);
  },
  delete(el) {
    // 실수 방지를 위해 두 번 눌러야 지운다.
    if (!el.dataset.armed) {
      el.dataset.armed = "1";
      el.textContent = "한 번 더 누르면 삭제";
      el.classList.add("danger");
      setTimeout(() => {
        if (!el.isConnected) return;
        delete el.dataset.armed;
        el.textContent = "삭제";
        el.classList.remove("danger");
      }, 4000);
      return;
    }
    store.remove(el.dataset.kind, el.dataset.id);
    toast(`${el.dataset.id} 삭제했습니다.`);
    render();
  },
  "close-dialog"(el) {
    el.closest("dialog").close();
  },
  "open-import"(el) {
    openImport(el.dataset.kind);
  },
  "import-preview": previewImport,
  "import-apply": applyImport,
  "copy-md"(el) {
    const kind = el.dataset.kind;
    const rows = kind === "schedules" ? filteredSchedules() : filteredLedger();
    copyText(toMarkdown(kind, rows), `${KIND_LABELS[kind]} ${rows.length}건을 마크다운 표로`);
  },
  "copy-json"(el) {
    const kind = el.dataset.kind;
    const rows = kind === "schedules" ? filteredSchedules() : filteredLedger();
    copyText(toJson(rows), `${KIND_LABELS[kind]} ${rows.length}건을 JSON으로`);
  },
  "sched-status"(el) {
    ui.schedule.status = el.dataset.value;
    render();
  },
  "sched-month"(el) {
    const delta = Number(el.dataset.delta);
    ui.schedule.month = delta ? shiftMonth(ui.schedule.month, delta) : today.slice(0, 7);
    render();
  },
  pilot(el) {
    store.setPilotsWon(store.state.pilotsWon + Number(el.dataset.delta));
    render();
  },
  backup() {
    download(`fc-portal-backup-${today}.json`, store.exportAll());
    toast("백업 파일을 내려받았습니다.");
  },
  async "load-sample"() {
    const sample = await (await fetch("data/sample.json")).json();
    store.merge("schedules", sample.schedules, { overwrite: false });
    store.merge("ledger", sample.ledger, { overwrite: false });
    toast("샘플 데이터를 넣었습니다.");
    render();
  },
  "clear-all"(el) {
    if (!el.dataset.armed) {
      el.dataset.armed = "1";
      el.textContent = "한 번 더 누르면 모두 지워집니다";
      return;
    }
    store.clear();
    toast("모든 데이터를 지웠습니다.");
    render();
  },
};

document.addEventListener("click", (ev) => {
  const el = ev.target.closest("button[data-action]");
  if (el && actions[el.dataset.action]) actions[el.dataset.action](el);
});

document.addEventListener("submit", (ev) => {
  const form = ev.target;
  if (form.closest("#form-dialog")) {
    ev.preventDefault();
    submitForm(form);
  } else if (form.closest("#import-dialog")) ev.preventDefault();
});

document.addEventListener("change", async (ev) => {
  const el = ev.target;
  if (el.dataset.filter && el.tagName === "SELECT") {
    const [group, key] = el.dataset.filter.split(".");
    ui[group][key] = el.value;
    render();
  } else if (el.dataset.action === "restore" && el.files[0]) {
    try {
      const r = store.restoreAll(await el.files[0].text());
      toast(`복원했습니다. 일정 ${r.schedules}건, 재정장부 ${r.ledger}건`);
    } catch {
      toast("백업 파일을 읽지 못했습니다.");
    }
    render();
  } else if (el.dataset.action === "import-file" && el.files[0]) {
    $("#import-text").value = await el.files[0].text();
    previewImport();
  }
});

document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.dataset.filter !== "ledger.q") return;
  ui.ledger.q = el.value;
  const pos = el.selectionStart;
  render();
  const again = $('[data-filter="ledger.q"]');
  again.focus();
  again.setSelectionRange(pos, pos);
});

/* ── 라우팅과 렌더 ──────────────────────────────────────── */

const views = { dashboard: viewDashboard, schedule: viewSchedule, ledger: viewLedger, company: viewCompany, data: viewData };

function render() {
  const route = ROUTES.find((r) => r.id === ui.route) || ROUTES[0];
  $("#tabs").innerHTML = ROUTES.map(
    (r) => `<a href="#/${r.id}" ${r.id === route.id ? 'aria-current="page"' : ""}>${esc(r.label)}</a>`,
  ).join("");
  document.title = `${route.label} | 풋볼컬러스 경영 포털`;
  main.innerHTML = `<h1 class="page-title">${esc(route.label)}</h1>${views[route.id]()}`;
}

function onRoute() {
  const id = location.hash.replace(/^#\/?/, "");
  ui.route = ROUTES.some((r) => r.id === id) ? id : "dashboard";
  render();
  window.scrollTo(0, 0);
}

async function start() {
  try {
    const res = await fetch("data/company.json");
    if (!res.ok) throw new Error(String(res.status));
    company = await res.json();
  } catch {
    main.innerHTML = `<p class="empty">회사 정보를 불러오지 못했습니다. 파일을 직접 열지 말고 <code>npm run dev</code>로 실행하세요.</p>`;
    return;
  }
  window.addEventListener("hashchange", onRoute);
  onRoute();
}

start();

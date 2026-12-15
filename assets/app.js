import { mountLexicon } from "./lexicon.mjs?v=accordion1";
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
import { createStore, STORAGE_KEY } from "./store.mjs?v=direct1";

import { homepage, toolList } from "./home.mjs?v=accordion1";
import { marketTabs, marketBoard, mountResearch, forgetResearch, readReportLink } from "./market.mjs?v=3";
import { vault } from "./vault.mjs";

import { idIssuers, normalizeLedger } from "./core.mjs";
const KIND_LABELS = { schedules: "일정", ledger: "재정장부" };
const WEEKDAYS = ["월", "화", "수", "목", "금", "토", "일"];

const safe = vault(window.localStorage,()=>toast("암호화 저장 실패. 보관 메뉴에서 별도로 백업하세요."));
let store=safe.locked?null:createStore(safe);
let today = new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Seoul"});
const ui = {
  route: "dashboard",
  schedule: { status: "all", month: today.slice(0, 7) },
  ledger: { month: today.slice(0, 7), type: "all", q: "" },
  importer: { kind: "schedules", preview: null },
};
let company = null, workUnits = [];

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
  if(ui.easy)return fresh(kind);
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
  const share = timeShare(weekItems.map(s=>({...s,category:workCategory(s.category)})), company.timeTargets);
  const target = company.northStar.target;
  return `<section>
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
    <h2>이번 주 업무 비중 <small>일정 건수 기준</small></h2>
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
        (!needle || [e.item, e.category, e.project, projectName(e.project), e.memo, e.paymentMethod, e.id].join(" ").toLowerCase().includes(needle)),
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
      <h2>월별 수입과 지출</h2>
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
            <td>${esc(e.paymentMethod)}</td><td>${esc(projectName(e.project))}</td><td>${esc(e.memo)}</td>
            <td class="row-actions"><button type="button" data-action="edit" data-kind="ledger" data-id="${esc(e.id)}">수정</button>
            <button type="button" data-action="delete" data-kind="ledger" data-id="${esc(e.id)}">삭제</button></td></tr>`,
          )
          .join("")}</tbody></table></div>`
        : empty("해당하는 거래가 없습니다.")
    }
  </section>`;
}

/* ── 회사·운영체계 ──────────────────────────────────────── */

function viewData() {
  const { schedules, ledger, updatedAt } = store.state;
  return `
  <section>
    <h2>데이터가 있는 곳</h2>
    <p class="prose">업무·결재·영업 기록, 기존 로컬 일정과 장부는 <strong>지금 쓰는 이 브라우저</strong>에만 저장됩니다. 인터넷으로 전송되지 않고 GitHub 저장소에도 올라가지 않습니다.
    브라우저 데이터를 지우면 이 기록도 사라집니다. 일정·재정장부·공시자료는 Notion에서 조회하며 아래 백업·복원 대상에서 제외됩니다. 백업 파일을 정기적으로 내려받아 두세요.</p>
    <dl class="facts">
      <dt>일정</dt><dd>${schedules.length}건</dd>
      <dt>업무 · 결재 · 영업</dt><dd>${store.state.tasks.length} · ${store.state.docs.length} · ${store.state.deals.length}건</dd><dt>기존 기기 장부</dt><dd>${ledger.length}건</dd>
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
  if (f === "priority") return select(["P0","P1","P2"].map((p,i)=>[p,ui.easy?["급해요","보통이에요","나중에 해요"][i]:p]));
  if (f === "status") return select(Object.entries(STATUS_LABELS));
  if (f === "type") return select(ui.easy?[["income","받은 돈"],["expense","쓴 돈"]]:Object.entries(TYPE_LABELS));
  if (f === "owner") return withList(opt.owners);
  if (f === "paymentMethod") return withList(opt.paymentMethods);
  if (f === "project") return withList(opt.projects);
  if (f === "category") return withList(kind === "schedules" ? [...new Set([...company.portfolio.map(p=>p.name),...company.timeTargets.map(t=>t.category)])] : opt.ledgerCategories);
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
    <h2>${ui.easy?newNames[kind][1]+(rec.id?" · 고치기":""):KIND_LABELS[kind]+(rec.id?" 수정":" 추가")}</h2>
    ${rec.id ? `<p class="hint">${esc(rec.id)}</p>` : ""}
    <div class="form-grid">${fields.map((f) => `<label class="f-${f}">${ui.easy?simpleFields[f]:FIELD_LABELS[f]}${fieldInput(kind, f, rec)}</label>`).join("")}</div>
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
  if (kind === "schedules") {ui.schedule.month = result.value.date.slice(0, 7);ui.schedule.status="all"} else {ui.ledger={month:result.value.date.slice(0,7),type:"all",q:""}}
  toast(`${KIND_LABELS[kind]} ${result.value.id} 저장했습니다.`);
  render();
}

/* ── 붙여넣어 가져오기 ──────────────────────────────────── */

function openImport(kind) {
  ui.importer = { kind, preview: null };
  const example =
    kind === "schedules"
      ? "| 제목 | 날짜 | 시간 | 분류 | 담당 | 우선순위 | 상태 | 메모 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| 파일럿 미팅 | 2026-12-18 | 14:00 | 영업·제휴 | 이중협 | P0 | 예정 | |"
      : "날짜,구분,분류,항목,금액,결제수단,프로젝트,메모\n2026-12-01,지출,인프라,도메인 월 환산,1300,카드,풋볼컬러스 유스,";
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
    if(!window.confirm("가상 일정 5건과 거래 10건을 기존 데이터에 합칩니다. 진행할까요?"))return;const sample = await (await fetch("data/sample.json")).json();
    if(safe.locked)return;store.merge("schedules", sample.schedules, { overwrite: false });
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
      const txt=await el.files[0].text(); if(!window.confirm("복원하면 이 기기의 업무와 장부가 백업 내용으로 교체됩니다. 먼저 별도로 백업했나요?")){el.value="";return} const r=store.restoreAll(txt);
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

import { assignmentUnits, dailyPlan, briefing, taskStaff, taskStep, roleInstructions, taskRoute, workerIndex, intakeIndex, usesLegacyStaff } from "./operations.mjs?v=deep7";
const modules=[
 ["dashboard","대시보드","오늘 할 일","M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
 ["tasks","업무 보드","일 나누기","M3 4h18v16H3zM8 4v16m6-16v16"],
 ["schedule","일정","달력","M3 5h18v16H3zM7 3v4m10-4v4M3 10h18"],
 ["docs","전자결재","허락받기","M6 2h9l4 4v16H5V2zM9 13l2 2 5-5"],
 ["ledger","재정장부","돈 기록하기","M2 5h20v14H2zM2 9h20M6 15h4"],
 ["deals","영업 · CRM","함께할 팀 찾기","M3 4h18v12H9l-6 5zM7 8h10m-10 4h7"],
 ["org","조직도 · 운영","누가 도와줄까?","M9 3h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 8v4m-7 4v-4h14v4"],
 ["tools","사용 도구","쓰는 도구","M3 7h18v13H3zM8 7V4h8v3M3 12h18M10 11v3h4v-3"],
 ["manual","경영·실무사전","경영·실무사전","M12 6Q6 3 2 5v15q6-2 10 0 6-2 10 0V5q-6-2-10 1v14"],
 ["data","보관 · 백업","기록 보관하기","M3 3h18v5H3zM5 8v13h14V8m-9 5h4"]
];
const helpers={
 operations:'한지훈 부사장은 대표의 약속과 각 부서가 맡은 일을 확인해요. 새 일을 맡기려면 아래에서 담당자를 고르세요.',
 dashboard:'오늘 해야 할 일과 허락을 기다리는 일을 한눈에 봐요. 여기서 적은 내용은 회사 내부 화면에도 그대로 보여요.',
 tasks:'경기 기사를 만든다고 해 볼까요? 자료를 모으고, 글을 쓰고, 마지막으로 틀린 부분을 찾아요. 일을 누르면 다음 친구에게 보낼 말을 복사할 수 있어요.',
 schedule:'목록에서 루틴·일정·과제를 따로 보거나 캘린더의 날짜를 눌러 새 약속을 적을 수 있어요.',
 docs:'팀에서 돈을 쓰거나 중요한 글을 올리기 전에 대표에게 먼저 물어봐요. 허락을 받아도 돈이 저절로 나가지는 않아요.',
 ledger:'노션에 적은 거래를 날짜순이나 분야별로 볼 수 있어요. 공시자료에서는 한 달 동안 벌고 쓴 돈을 확인해요.',
 deals:'함께 일하고 싶은 축구팀을 적어 봐요. 다음에 언제 연락하고 무엇을 이야기할지도 정해요.',
 org:'한지훈 부사장이 네 부서의 일을 조율해요. 회사 돈과 예산은 부사장 직속 정수빈 대리가 정리해요. 이름표를 누르면 맡은 일과 다음에 도와줄 사람을 볼 수 있어요.',
 tools:'업무별로 어떤 도구를 쓰는지 살펴보세요. 사업 이름 옆에서 그 일을 맡을 팀을 찾을 수 있어요.',
 manual:'처음이라면 첫 단원부터 읽고 퀴즈를 풀어 보세요. 모르는 말은 검색하거나 A–Z에서 영문 첫 글자로 찾을 수 있어요.',
 data:'백업에는 브라우저 기록만 들어가요. 노션 기록은 따로 보관돼요. 다른 기기로 옮기려면 파일로 저장해 두세요. 비밀번호를 정하면 남이 내 기록을 읽기 어려워져요.'
};
const glossary=[
 ['ERP · 전사적 자원관리','회사의 돈과 일, 필요한 물건을 함께 관리하는 시스템','축구팀의 회비와 유니폼 주문을 한 장부에서 보는 것과 같아요.','ledger'],
 ['그룹웨어','일정과 문서를 나누고 허락을 받는 회사 도구','감독과 코치가 함께 쓰는 달력과 알림장이에요.','schedule'],
 ['기안 · 상신','결정받을 내용을 적고 결재자에게 올리는 일','촬영 장비를 빌릴 이유와 가격을 적어 대표에게 보여줘요.','docs'],
 ['결재와 결제','결재는 허락하는 일, 결제는 돈을 내는 일','대회 참가를 허락받은 뒤 참가비를 내요. 두 가지를 따로 기록해요.','docs'],
 ['반려','요청을 돌려보내 수정이나 재검토를 요구하는 일','버스비가 빠진 계획서에 금액을 더 적어 다시 내요.','docs'],
 ['CRM · 고객 관계 관리','누구와 무슨 이야기를 했고 다음에는 언제 연락할지 관리하는 일','인터뷰를 부탁한 팀과 다음 통화 날짜를 적어요.','deals'],
 ['영업 파이프라인','첫 만남에서 계약까지 진행되는 단계','한 팀은 설명을 듣고 있고, 다른 팀은 계약을 마쳤어요.','deals'],
 ['칸반 보드','일을 진행 순서대로 나눠 보여 주는 판','기사 쪽지를 조사, 작성, 검토, 완료 칸으로 옮겨요.','tasks'],
 ['인수인계','다음 사람에게 맡길 일과 필요한 정보를 전달하는 일','취재한 사람이 글 쓰는 사람에게 질문과 답을 넘겨요.','tasks'],
 ['KPI · 핵심 성과지표','목표에 얼마나 가까워졌는지 보여주는 숫자','이번 달에 새로 등록한 축구팀 수를 세어 봐요.','dashboard'],
 ['파일럿','정식으로 시작하기 전에 작게 해 보는 시험 운영','경기 분석 도구를 한 팀이 먼저 써 봐요.','dashboard'],
 ['예산','쓸 수 있는 돈을 미리 정한 계획','한 달 서버 비용을 5천 원 안으로 정해요.','ledger'],
 ['증빙 · 전표','돈을 쓴 증거와 그 내용을 장부에 남기는 기록','영수증은 증빙이고, 장부에 쓴 교통비 한 건은 전표예요.','ledger'],
 ['마감일','일을 끝내야 하는 마지막 날','토요일 경기에 쓸 명단을 금요일까지 만들어요.','schedule'],
 ['R&R · 역할과 책임','누가 무엇을 맡는지 정해 둔 약속','골키퍼는 골문을, 편집 팀장은 기사 품질을 책임져요.','org'],
 ['백업','기록을 잃어버릴 때를 대비해 따로 복사하는 일','축구 노트를 한 부 더 만들어 안전한 곳에 보관해요.','data'],
 ['COO · 최고운영책임자','대표가 정한 목표에 맞춰 여러 부서의 일과 자원을 조율하는 임원','경기가 두 개 겹치면 누가 어디를 취재할지 정해요.','operations'],
 ['Chief of Staff · 대표비서실장','대표의 시간과 결정할 일을 정리하고 후속 조치를 챙기는 사람','감독이 훈련하는 동안 회의 안건을 모으고 필요한 결정만 물어봐요.','operations']
];
const stages={tasks:['실행','업무 검토','총괄 검토','대표 확인','완료'],docs:['기안','결재 대기','승인','반려'],deals:['발굴','상담','제안','시범 운영','계약','종료']};
const simple={tasks:['일 시작하기','함께 살피기','부서장 확인','대표에게 묻기','끝냈어요'],docs:['쓰기','기다리는 중','허락받음','다시 쓰기'],deals:['팀 찾기','이야기하기','방법 제안','시험해 보기','약속 완료','그만두기']};
const newNames={tasks:['업무 추가','일 적기'],docs:['문서 기안','허락 요청 쓰기'],deals:['영업 기회 추가','팀 적기'],schedules:['일정 추가','약속 적기'],ledger:['거래 추가','돈 기록하기']};
const simpleFields={title:'무슨 약속인가요?',date:'날짜',time:'몇 시인가요?',category:'어떤 종류인가요?',owner:'누가 맡나요?',priority:'얼마나 급한가요?',status:'어디까지 했나요?',notes:'기억할 말',type:'받았나요, 썼나요?',item:'무슨 돈인가요?',amount:'얼마인가요? (원)',paymentMethod:'어떻게 주고받았나요?',project:'어느 일인가요?',memo:'기억할 말'};
const alt=(a,b)=>ui.easy?b:a;
const link=(id)=>'#/'+(ui.easy?'easy/':'')+id;
const label=(id)=>id==='operations'?alt('전사 운영실','한지훈의 업무 나누기'):modules.find(m=>m[0]===id)?.[ui.easy?2:1];
const stateName=(kind,i)=>(ui.easy?simple:stages)[kind][i];
const panel=$('#panel');
const icon=d=>`<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${d}"/></svg>`;
const operate=(action,name,attr='',primary=false)=>`<button type="button" data-do="${action}" ${attr} class="${primary?'primary':''}">${name}</button>`;
const fresh=k=>operate('new','+ '+newNames[k][+ui.easy],`data-k="${k}"`,true);
const staffFor=(r,step=r.stage)=>taskStaff(workUnits[r.team],r,step);
const stepFor=(r,step=r.stage)=>taskStep(workUnits[r.team],r,step);
const routeFor=r=>taskRoute(workUnits[r.team],r);
const facts=(r,k)=>k==='tasks'?r.stage<3?staffFor(r).name:r.stage===3?'이중협':'완료':k==='docs'?r.type:r.contact;
function openPanel(title,body,submit){
 panel.onclick=null;panel.innerHTML=`<form><div class="section-head"><h2 id="panel-title">${esc(title)}</h2>${operate('close','×','aria-label="닫기"')}</div>${body}<p class="form-error" role="alert"></p>${submit?'<button class="primary">저장</button>':''}</form>`;
 const form=$('form',panel);
 form.onsubmit=async e=>{
   e.preventDefault();if(!submit)return;
   const btn=$('button[type=submit],button:not([type])',form);if(btn)btn.disabled=true;
   try{await submit(Object.fromEntries(new FormData(form)),form)}catch(err){$('.form-error',form).textContent=err.message||'저장할 수 없습니다.'}
   finally{if(btn)btn.disabled=false}
 };
 if(!panel.open)panel.showModal();panel.scrollTop=0;
}
function recordButton(k,r){
 const late=r.date<today&&r.stage<(k==='docs'?2:k==='deals'?4:4);
 return `<button class="record" data-do="detail" data-k="${k}" data-id="${esc(r.id)}"><span class="small">${esc(projectName(r.project))} · ${esc(facts(r,k))}</span><strong>${esc(r.title)}</strong><span class="small ${late?'late':''}">${late?'기한 지남 · ':''}${esc(r.date)} ${r.amount?' · '+formatWon(r.amount):''}</span></button>`;
}
function board(k){
 if(k==='tasks'){
   const section=marketBoard(link,esc);
   if(section)return section;
 }
 let items=store.list(k).filter(x=>(!ui.project||ui.project===projectName(x.project))&&(!ui.team||String(x.team)===ui.team)).sort((a,b)=>a.date.localeCompare(b.date));
 return `${k==='tasks'?marketTabs(link):''}<div class="flex bar"><div class="filters">${pick('project',[...new Set([...company.options.projects,...store.list(k).map(x=>projectName(x.project)).filter(Boolean)])],'모든 사업')}${pick('team',workUnits.map(x=>x.name),'모든 부서')}</div>${fresh(k)}</div>
 <p class="note">${ui.easy?({tasks:"일을 누르고 AI에게 보낼 말을 복사해요. 답을 받아 적으면 다음 사람에게 넘길 수 있어요.",docs:"글을 다 쓰고 허락을 요청하세요. 결정은 대표가 직접 기록해요.",deals:"다음에 먼저 연락할 팀부터 보여요. 아직 받지 않은 돈은 장부에 적지 않아요."})[k]:({tasks:'각 업무를 열어 AI별 요청문을 복사하고 받은 결과를 저장합니다. AI에 자동 전송되지 않습니다.',deals:'다음 연락일 순으로 정렬합니다. 예상 금액은 매출과 별도입니다.',docs:'대표가 직접 결정을 기록합니다. 승인된 지출은 지급 후 장부에 한 번만 반영하세요.'})[k]}</p>
 <div class="board kind-${k}">${stages[k].map((s,i)=>{
 const rows=items.filter(x=>x.stage===i);
 return `<div class="lane"><h2>${stateName(k,i)} <small>${rows.length}</small></h2>${rows.map(r=>recordButton(k,r)).join('')||empty('아직 없어요')}${k==='deals'&&rows.length?`<p class="small">합계 ${formatWon(rows.reduce((sum,r)=>sum+r.amount,0))}</p>`:''}</div>`
 }).join('')}</div>`
}
function pick(key,list,all){
 return `<select data-pick="${key}" aria-label="${all}"><option value="">${all}</option>${list.map((a,i)=>`<option value="${key==='team'?i:esc(a)}" ${ui[key]===String(key==='team'?i:a)?'selected':''}>${esc(a)}</option>`).join('')}</select>`
}
function summary(){
 const {tasks,deals,docs,schedules}=store.state;
 const soon=[...tasks.filter(x=>x.stage<4).map(x=>['tasks',x]),...deals.filter(x=>x.stage<4).map(x=>['deals',x]),...docs.filter(x=>x.stage===1).map(x=>['docs',x])].sort((a,b)=>a[1].date.localeCompare(b[1].date));
 return `<a class="chief-link" href="${link('operations')}"><b>${alt('전사 운영실','일을 나눠 볼까요?')}</b><span>${esc(company.executive.name)} 운영부사장 · ${esc(company.executive.model)}</span><strong>${alt('일정 확인 및 업무 배분','일 나누기')} ↗</strong></a><div class="quick">${[['tasks',tasks.filter(x=>x.stage<4).length,'진행 업무','남은 일'],['docs',docs.filter(x=>x.stage===1).length,'결재 대기','허락 기다리는 일'],['deals',deals.filter(x=>x.stage<4).length,'영업 진행','대화 중인 팀'],['schedule',schedules.filter(x=>x.date===today).length,'오늘 일정','오늘 약속']].map(([id,n,a,b])=>`<a href="${link(id)}"><span>${alt(a,b)} ↗</span><strong>${n}</strong></a>`).join('')}</div>
 <section class="focus"><div class="section-head"><h2>${alt('우선 확인할 일','어떤 일부터 할까요?')}</h2>${fresh('tasks')}</div>
 ${soon.slice(0,5).map(([k,r])=>`<button data-do="detail" data-id="${esc(r.id)}" data-k="${k}" class="line"><span>${stateName(k,r.stage)}</span><b>${esc(r.title)}</b><span class="${r.date<today?'late':''}">${esc(r.date)}</span></button>`).join('')||empty(alt('업무나 상담, 결재 요청을 등록하면 기한이 빠른 순으로 표시합니다.','아직 할 일이 없어요. 위의 버튼으로 첫 번째 일을 적어 보세요.'))}</section>`;
}
function cooCard(){
 const p=company.executive;
 return `<a href="${link('operations')}" class="chief">
   <span class="chief-role">${p.model} · ${alt('운영부사장','대표를 돕는 부사장')}</span>
   <b>${p.name}<small>${p.gender} · ${p.age}세</small></b>
   <span>${alt(p.title,'대표의 약속을 살피고 네 부서에 일을 나눠 줘요.')}</span>
   <span class="chief-scope">${esc(alt(p.scope,'예산과 계약, 사진·영상 사용 조건을 살펴요.'))}</span>
   <strong>${alt('전사 운영실 열기','오늘 일 나누기')} ↗</strong>
 </a>`
}
function operations(){
 const p=company.executive;
 const plan=dailyPlan(store.state,company,today);
 const {groups,direct,decisions,follow,meetings,overdue}=plan;
 const notice=alt('포털에 등록한 기록만 집계합니다. 24시간 자동 감시나 외부 캘린더 동기화, AI 자동 실행 기능은 없습니다.','여기 적은 일만 볼 수 있어요. 화면을 닫으면 혼자 일하지 않아요.');
 const queue=(r,k,who)=>`<button class="line" data-do="detail" data-k="${k}" data-id="${esc(r.id)}"><span>${esc(who)}</span><b>${esc(r.title)}</b><span class="${r.date<today?'late':''}">${esc(r.date)}</span></button>`;
 return `<div class="chief-panel">
   <div><a href="${link('org')}">← ${label('org')}</a>
   <h2>${p.name} 운영부사장</h2><p>${esc(p.model)} · ${p.gender} · ${p.age}세 · 가상 인물</p></div>
   <div><b>${alt(p.title,'대표와 네 부서 사이에서 일해요.')}</b>
   <p>${alt('네 부서의 업무를 조율하고 정수빈 대리의 예산·손익 보고를 검토합니다. 계약, 지출, 대외 발표와 제품 출시는 이중협 대표가 결정합니다.','네 부서의 일을 나누고 정수빈 대리가 정리한 회사 돈의 흐름을 살펴요. 중요한 결정은 대표가 해요.')}</p>
   <p>${alt('법무·준법 관리도 맡아 계약 조건과 개인정보·저작권·초상권을 사전 점검합니다. 법률 판단이 필요한 사안은 외부 변호사에게 문의할 내용을 정리해 대표에게 보고합니다.','계약이나 사진·영상을 쓰기 전에 지킬 조건을 살펴요. 법률 판단이 필요하면 변호사에게 물어볼 내용을 정리해요.')}</p>
   ${operate('brief',alt(esc(p.model)+' 운영 요청문 만들기',esc(p.name)+'에게 부탁할 말 보기'))}</div>
 </div>
 <p class="note">${notice}</p>
 <div class="split-ops">
 <section class="focus"><div class="section-head"><h2>${alt('오늘 대표 일정','오늘 대표의 약속')} <small>${meetings.length}건</small></h2>${operate('meeting','+ '+alt('일정','약속'))}</div>
 ${meetings.map(r=>`<button class="line" data-action="edit" data-kind="schedules" data-id="${esc(r.id)}"><span>${esc(r.time||'시간 미정')}</span><b>${esc(r.title)}</b>${r.conflict?'<span class="late">시각 중복</span>':''}</button>`).join('')||empty(alt('오늘 이중협 대표에게 배정된 미완료 일정이 없습니다.','오늘 남은 약속이 없어요.'))}
 </section>
 <section class="focus"><div class="section-head"><h2>${alt('대표 결정 대기','대표가 봐야 할 일')} <small>${decisions.length}건</small></h2><a href="${link('docs')}">${label('docs')} ↗</a></div>
 ${decisions.map(r=>queue(r,r.kind,stateName(r.kind,r.stage))).join('')||empty(alt('결재 대기 문서와 대표 확인 단계의 업무가 없습니다.','허락을 기다리는 일이 없어요.'))}</section></div>
 <div class="section-head dispatch-title"><h2>${alt('담당자별 업무 배분','누구에게 맡길까요?')} <small class="${overdue?'late':''}">${alt('기한 초과','늦은 일')} ${overdue}건</small></h2><a href="${link('tasks')}">${label('tasks')} ↗</a></div>
 <p class="note">${alt('업무에 맞는 담당자를 눌러 배정하세요. 건수는 지금 그 사람이 실행하거나 검토할 업무입니다.','잘하는 일을 보고 한 사람을 골라요. 이름 옆 숫자는 지금 맡은 일이에요.')}</p>
 <section class="direct-delegate">
   <div><h3>${esc(direct.unit.name)}</h3>
   <p>${esc(p.name)} 검토 ${direct.open.length-direct.loads[0]}건 · <span class="${direct.late?'late':''}">기한 초과 ${direct.late}건</span></p></div>
   ${assignmentButton(direct.unit.staff[0],direct.loads[0],direct.team,0)}
   ${direct.open.length?`<details name="unit-work"><summary>${alt('직속 업무 확인·수정','맡은 일 보기')}</summary>${direct.open.map(r=>queue(r,'tasks',facts(r,'tasks'))).join('')}</details>`:''}
 </section>
 <div class="dispatch">${groups.map(({unit,open,loads,late,former},i)=>`<section>
 <div class="dispatch-top"><h3>${esc(unit.name)}</h3><span>${esc(unit.staff[0].name)} 총괄</span></div>
 <p class="dispatch-count">${alt('진행','하는 일')} <b>${open.length}건</b><span class="${late?'late':''}">${alt('기한 초과','늦은 일')} <b>${late}건</b></span></p>
 ${former?`<p class="small">이전 조직 담당자 업무 ${former}건은 아래 업무 목록에서 확인하세요.</p>`:''}
 <div class="dispatch-actions">
 ${unit.staff.map((p,j)=>p.webRole?'':assignmentButton(p,loads[j],i,j)).join('')}
 </div>
 ${open.length?`<details name="unit-work"><summary>${alt('업무 확인·수정','맡은 일 보기')}</summary>${open.map(r=>queue(r,'tasks',facts(r,'tasks'))).join('')}</details>`:''}
 </section>`).join('')}
 ${groups.map(({unit,loads},i)=>unit.webTeam?`<div class="web-delegate" role="group" aria-label="${esc(unit.webTeam.name)} 업무 배정">
   <div><small>${esc(unit.name)} 산하</small><h3>${esc(unit.webTeam.name)}</h3></div>
   ${unit.staff.map((p,j)=>p.webRole?assignmentButton(p,loads[j],i,j):'').join('')}
 </div>`:'').join('')}
 </div>
 <section class="focus ops-follow"><div class="section-head"><h2>${alt('오늘까지 후속 연락','연락할 팀')} <small>${follow.length}건</small></h2><a href="${link('deals')}">${label('deals')} ↗</a></div>
 ${follow.map(r=>queue(r,'deals',stateName('deals',r.stage))).join('')||empty(alt('기한이 도래한 연락이 없습니다.','오늘 연락할 팀이 없어요.'))}</section>`
}
function briefDialog(){
 const plan=dailyPlan(store.state,company,today);
 const {name,model}=company.executive;
 openPanel(name+' · '+model,`<p>전사 업무를 조율하고 법률 위험을 사전 점검하는 요청문입니다. 내용을 확인한 뒤 ${esc(model)}에 직접 붙여넣으세요.</p>
 <label><input type="checkbox" name="titles"> 업무·결재 제목 포함</label>
 <p class="small">개인 일정의 제목·메모, 거래처명과 장부 내역은 가져오지 않습니다. 선택한 제목에 민감한 내용이 없는지 확인하세요.</p>
 <textarea aria-label="운영 요청문" rows="13" id="coo-copy" readonly></textarea>
 ${operate('copyBrief','요청문 복사','',true)}`);
 const include=$('[name=titles]',panel),ta=$('#coo-copy',panel),btn=$('[data-do=copyBrief]',panel);
 const preview=()=>{ta.value=briefing(plan,company,include.checked);btn.textContent='요청문 복사'};
 include.onchange=preview;preview();
 btn.onclick=async()=>{await copyText(ta.value,'운영 요청문을');btn.textContent='복사 완료'};
}

// Group old labels for display and filtering, keeping original stored records intact.
const legacyProjects=new Map([
 ...['SPOT','FCR','유스미디어','플랫폼 풋볼컬러스 유스','풋볼컬러스 유스 플랫폼','풋볼컬러스 유스 (미디어)','SPOT · 풋볼컬러스 유스','FCR (Elo 랭킹)','플랫폼'].map(s=>[s,'풋볼컬러스 유스']),
 ...['DEEP','마스터클래스','FCR·DEEP'].map(s=>[s,'풋볼컬러스 DEEP']),
 ...['Touchline','Touchline Studio','Highlight Maker','Match Devider','Match Divider','터치라인 스튜디오','하이라이트 메이커','매치 디바이더','영상 도구'].map(s=>[s,'풋볼컬러스 TECH'])
]);
function projectName(value){
 return legacyProjects.get(value)||(['AICC','lee.cord','FC AI COACH'].includes(value)?'이전 사업':value);
}
function workCategory(value){return projectName(value)}
function assignmentButton(p,count,t,i){
 return operate('delegate',`<b>${esc(p.name)}</b><span>${esc(p.specialty)}</span><small>${count}건</small>`,`data-team="${t}" data-i="${i}" aria-label="${esc(p.name)} · ${esc(p.specialty)} 업무 배정 · 진행 ${count}건"`);
}
function rolesList(){
 return `<div class="roles-list">${company.portfolio.map((p,i)=>`<article>
  <div><small>0${i+1}　${esc(p.type)}</small><h3>${esc(p.name)}</h3></div>
  <div><b>${esc(company.units[p.team].name)}</b>${p.partner!=null?' · '+esc(company.units[p.partner].name)+' 협업':''}
  <p>${esc(alt(p.responsibility,p.easy))}</p><p class="small role-tools"><b>사용 도구</b>${p.tools.map(t=>`<span>${esc(t)}</span>`).join('')}</p></div>
  ${operate('project-task',alt('업무 추가','일 적기'),`data-i="${i}" aria-label="${esc(p.name)} ${alt('업무 추가','일 적기')}"`)}</article>`).join('')}</div>`;
}
function toolsView(){
 return `<div class="office-tools">${toolList(company.toolGroups,esc)}</div><h2>사업과 역할</h2>${rolesList()}`;
}
function personCard(p,t,i){
 const info=[p.nationality,p.gender,p.age+'세'].filter(Boolean).join(' · ');
 const title=[p.title,p.rank,workUnits[t].showSpecialties?p.specialty:''].filter(Boolean).join(' · ');
 return `<button type="button" aria-haspopup="dialog" data-do="person" data-team="${t}" data-i="${i}" data-model="${esc(p.model)}" class="person p${i}">
   <b>${esc(p.name)}</b><small>${esc(p.model)}</small><span>${esc(title)}</span><span>${esc(info)}</span>
 </button>`;
}
function unitChart(unit,t){
 const groups=new Map();
 unit.staff.forEach((p,i)=>{
   if(p.webRole||(!i&&!unit.showSpecialties))return;
   if(!groups.has(p.group))groups.set(p.group,[]);
   groups.get(p.group).push(personCard(p,t,i));
 });
 const classes=[unit.webTeam&&'web-parent',unit.showSpecialties&&'specialties'].filter(Boolean).join(' ');
 return `<section class="${classes}">
   <h2>${esc(unit.name)}<small>${unit.staff.length}명</small></h2>
   ${unit.showSpecialties?'':personCard(unit.staff[0],t,0)}
   ${[...groups].map(([group,cards])=>`<h3>${esc(group)}</h3>${cards.join('')}`).join('')}
 </section>`;
}
function webGroup(unit,t){
 if(!unit.webTeam)return '';
 const team=unit.webTeam;
 return `<div class="web-group" role="group" aria-label="${esc(team.name)}">
   <div class="web-intro"><small>${esc(unit.name)} 산하</small><h3>${esc(team.name)}</h3><p>${esc(alt(team.scope,team.easy))}</p></div>
   ${unit.staff.map((p,i)=>p.webRole?personCard(p,t,i):'').join('')}
 </div>`;
}
function org(){
 const total=workUnits.reduce((n,u)=>n+u.staff.length,1);
 const jump=(id,text)=>operate('org-jump',text,`data-target="${id}"`);
 return `<div class="org-page">
 <div class="org-overview">
   <div class="org-intro">
     <p>${alt(`이중협 대표 외 ${total}명은 가상의 AI 직원입니다. 이름을 눌러 역할을 확인하고 업무를 등록하세요.`,`대표 외 ${total}명은 AI에게 붙여 준 가상 인물이에요. 이름표를 눌러 보세요.`)}</p>
     <nav aria-label="조직도 바로가기">
       ${jump('org-roles','사업과 역할 ↓')}
       ${ui.easy?'':jump('org-rules','운영 원칙 ↓')}
     </nav>
   </div>
   <div class="org"><b>${esc(company.ceo)} <span>대표이사 · 최종 결정</span></b>
     <div class="executive-row">
       ${cooCard()}
       <div class="direct-report" role="group" aria-label="운영부사장 직속">
         <h3>운영부사장 직속</h3>
         ${personCard(company.directReport,company.units.length,0)}
       </div>
     </div>
     <div class="tree">
       ${company.units.map(unitChart).join('')}
       ${company.units.map(webGroup).join('')}
     </div>
   </div>
 </div>
 ${ui.easy?`<section class="org-block">${easyOrg()}</section>`:''}
 <section class="org-block" aria-labelledby="org-roles">
   <div class="section-head"><h2 id="org-roles" tabindex="-1">사업과 역할</h2><a href="${link('tools')}">사용 도구 ↗</a></div>
   ${rolesList()}
 </section>
 ${ui.easy?'':`<section class="org-block" aria-labelledby="org-rules">
   <div class="section-head"><h2 id="org-rules" tabindex="-1">운영 원칙</h2>${jump('main','맨 위로 ↑')}</div>
   <dl class="org-rules">${company.governance.map(g=>`<div><dt>${esc(g.title)}</dt><dd>${esc(g.items.join(' '))}</dd></div>`).join('')}</dl>
 </section>`}
 </div>`
}
function manual(){return '<div id="lexicon"><p role="status">용어를 불러오는 중입니다.</p></div>'}
function selectField(name,label,values,value,idx=false){
 const easyTypes={"지출결의서":"돈 쓰기","콘텐츠 게재":"사진이나 글 올리기","계약 검토":"약속 내용 살피기","제품 출시":"새 서비스 열기","일반 품의":"다른 부탁"};
 return `<label>${label}<select name="${name}">${values.map((v,i)=>`<option value="${idx?i:esc(v)}" ${String(idx?i:v)===String(value)?'selected':''}>${esc(name==='project'?projectName(v)+(v!==projectName(v)?' (기존 기록)':''):ui.easy && name==='type'?easyTypes[v]:v)}</option>`).join('')}</select></label>`
}
function input(name,label,v='',attrs=''){
 return `<label>${label}<input name="${name}" value="${esc(v)}" ${attrs}></label>`
}
const area=(key,label,value='',rows=3)=>`<label>${label}<textarea name="${key}" rows="${rows}">${esc(value)}</textarea></label>`;
const stamp=()=>new Date().toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
function putRow(k,r,event,extras={}){
 const row={...r, log:[...r.log,stamp()+' · '+event]};
 store.workspace({[k]:[row,...store.list(k).filter(v=>v.id!==row.id)],...extras});
 panel.close();render();toast(event);
}
function editRow(k,old={},preset={}){
 const task=k==='tasks',deal=k==='deals',doc=k==='docs';
 const project=company.options.projects.includes(ui.project)?ui.project:company.options.projects[0];
 const r={date:today,team:ui.team!==''?Number(ui.team):deal?0:company.portfolio.find(p=>p.name===project)?.team??0,project,stage:0,log:[],replies:[],amount:0,...old,...preset};
 const intake=(t,name)=>intakeIndex(workUnits[t],company.portfolio.find(p=>p.name===name&&p.team===t));
 if(task){
   if(!old.id){r.flow='specialist';r.roster=workUnits[r.team].roster}
   r.worker=r.worker==null&&!old.id?intake(r.team,r.project):workerIndex(workUnits[r.team],r.worker);
 }
 const legacy=task&&usesLegacyStaff(workUnits[r.team],r);
 const workers=(t,worker)=>{
   const unit=workUnits[t];
   const names=unit.staff.map(p=>p.name+' · '+p.specialty+' · '+p.model);
   if(legacy&&t===r.team){
     worker=names.length;
     names.push(staffFor(r,0).name+' · 기존 담당 및 검토 순서 유지');
   }
   return selectField('worker',alt('실행 담당','누가 맡을까요?'),names,worker,true);
 };
 const sameOwner=d=>r.team===Number(d.team)&&Number(d.worker)===(legacy?workUnits[r.team].staff.length:r.worker);
 const changed=d=>!sameOwner(d)||['title','notes','source','project'].some(key=>(r[key]||'')!==d[key]);
 const assignment=d=>{
   const team=Number(d.team),same=sameOwner(d);
   const worker=same?r.worker:Number(d.worker);
   const flow=same?r.flow:'specialist';
   const delegated=d.routeMode==null?r.delegated===true&&!changed(d):d.routeMode==='1';
   return {team,worker,roster:same?r.roster:workUnits[team].roster,flow,delegated:flow==='specialist'&&delegated};
 };
 const fields=`${input("title",deal?alt("구단 · 거래처","어떤 팀인가요?"):doc?alt("문서 제목","무엇을 허락받을까요?"):alt("업무명","어떤 일을 할까요?"),r.title,'required maxlength="120"')}
 <div class="form-grid">${selectField('project',alt('사업','어느 일인가요?'),[...new Set([...company.options.projects,r.project])],r.project)}${selectField('team',alt('주관 부서','어느 팀이 맡나요?'),workUnits.map(u=>u.name),r.team,true)}</div>
 ${task?`<div id="workers">${workers(r.team,r.worker)}</div>
 ${r.flow==='specialist'&&r.stage===0?selectField('routeMode',alt('완료 경로','누구까지 확인할까요?'),['대표 확인 (기본)','검토 후 완료 · 사전 위임된 내부 업무만'],r.delegated?1:0,true):''}
 <div class="route-preview" role="status"></div>
 <p class="small">계약·지출·대외 공개·출시·원본 변경은 대표 결정이 필요합니다. 업무 완료 기록은 결재를 대신하지 않습니다.</p>`:''}
 ${doc?selectField('type',alt('문서 양식','무슨 부탁인가요?'),['지출결의서','콘텐츠 게재','계약 검토','제품 출시','일반 품의'],r.type):''}
 ${deal?input("contact",alt("담당자 또는 부서","누구와 이야기하나요?"),r.contact,'maxlength="80"')+selectField('stage',alt('영업 단계','어디까지 했나요?'),ui.easy?simple.deals:stages.deals,r.stage,true):''}
 <div class="form-grid">${input("date",deal?'다음 연락일':alt('처리 기한','언제까지 할까요?'),r.date,'type="date" required')}
 ${task?selectField('priority',alt('우선순위','얼마나 급한가요?'),['P1 · 보통','P0 · 긴급','P2 · 나중'],r.priority):input("amount",deal?'예상 금액 (원)':'요청 금액 (원)',r.amount,'type="number" min="0" max="999999999999" step="1" required')}</div>
 ${area('notes',deal?alt('상담 기록 · 다음 행동','다음에 무슨 이야기를 할까요?'):task?alt('목표 · 참고 자료 · 완료 조건','무엇을 만들면 끝나나요?'):alt('사유 · 사용처 · 증빙 정보','왜 필요한가요?'),r.notes)}
 ${task?area('source','참고 링크 또는 이전 작업 결과',r.source,2):''}
 <p class="small">이 브라우저에만 저장합니다. 민감한 개인정보는 입력하지 마세요.</p>`;
 openPanel(old.id?'수정':newNames[k][+ui.easy],fields,(d)=>{
   if(!d.title.trim())throw Error('제목을 적어주세요.');
   if(doc&&d.type==='지출결의서'&&Number(d.amount)<1)throw Error('지출 금액을 입력하세요.');
   if(doc&&!d.notes.trim())throw Error('요청하는 이유를 적어주세요.');
   const row={...r,...d,id:r.id||crypto.randomUUID(),team:Number(d.team),stage:deal?Number(d.stage):r.stage,amount:Number(d.amount||0)};
   if(task){
     Object.assign(row,assignment(d));
     delete row.routeMode;
   }
   if(task&&r.id&&r.stage>0&&changed(d)){
     if(!confirm('담당자나 업무 내용이 바뀌어 기존 결과가 지워지고 실행 단계로 돌아갑니다. 수정할까요?'))return;
     row.stage=0;row.replies=[];
   }
   if(doc&&r.stage===3)row.stage=0;
   putRow(k,row,(old.id?'수정':task&&ui.route==='operations'?'전사 운영실 배정 · '+workUnits[row.team].staff[row.worker].name:'등록')+' · '+(task?stepFor(row):stateName(k,row.stage)));
 });
 const teamSelect=$('[name=team]',panel),projectSelect=$('[name=project]',panel);
 let assigned=preset.worker!=null||ui.team!=='';
 const preview=()=>{
   const choice=assignment(Object.fromEntries(new FormData($('form',panel))));
   const route=routeFor(choice).map(i=>i<3?staffFor(choice,i).name:stepFor(choice,i));
   $('.route-preview',panel).textContent=(choice.flow==='specialist'?'':'기존 경로 · ')+route.join(' → ');
 };
 const pickIntake=()=>{
   const t=Number(teamSelect.value);
   $('#workers',panel).innerHTML=workers(t,intake(t,projectSelect.value));
   preview();
 };
 if(task){
   teamSelect.onchange=()=>{assigned=true;pickIntake()};
   $('#workers',panel).onchange=()=>{assigned=true;preview()};
   const mode=$('[name=routeMode]',panel);
   if(mode)mode.onchange=preview;
   if(old.id&&r.delegated&&!mode){
     for(const key of ['title','notes','source','project'])$('[name='+key+']',panel).oninput=preview;
   }
   preview();
 }
 if(!old.id&&!deal)projectSelect.onchange=()=>{
   if(task&&assigned)return;
   const p=company.portfolio.find(p=>p.name===projectSelect.value);
   teamSelect.value=String(p?.team??0);
   if(task)pickIntake();
 };
}
function promptFor(r,step){
 const unit=workUnits[r.team],p=staffFor(r,step),owner=staffFor(r,0);
 const biz=company.portfolio.find(b=>b.name===projectName(r.project));
 const route=routeFor(r),next=route[route.indexOf(step)+1];
 const scope=p===unit.supervisor?p.group:unit.name+' / '+p.group;
 return [`[풋볼컬러스 / ${scope}] ${p.name}${p.rank?' '+p.rank:''} · ${p.model} ${p.title}`,
   '업무 '+r.title,'프로젝트 '+projectName(r.project)+' / 기한 '+r.date+' / '+(r.priority||'P1'),
   biz&&'사업 역할 '+biz.work,biz&&'사용 도구 '+biz.tools.join(', '),
   '담당 범위 '+p.roles,'실행 담당 '+owner.name+' / 결과물 '+owner.deliverable,
   '요청 사항 '+(r.notes||'미기재'),r.source&&'참고 자료 '+r.source,
   ...r.replies.slice(0,step).map((v,i)=>stepFor(r,i)+' 결과\n'+v),
   ['근거와 미확인 사항을 구분하고 요청한 결과물을 작성하세요.',
    '앞선 결과를 근거와 대조해 검토하세요. 수정할 부분과 완료 조건 충족 여부를 밝혀 주세요.',
    '부서 책임자로서 사업 영향과 위험을 검토하고 보완점과 대표가 결정할 내용을 정리하세요.'][step],
   '부서 간 인계 기준 — '+owner.handoff,
   next===4?'사전 위임 범위에서 내부 완료가 가능한지 확인하세요. 추가 결정이 필요하면 완료를 보류하세요.':
     '다음 확인자 '+(next===3?company.ceo:staffFor(r,next).name)+'에게 전달할 내용을 정리하세요.',
   '개인정보는 제외하고 실제 확인과 제안을 구분하세요. 승인 없는 발송·게시·계약·비용 집행·원본 변경·배포는 하지 마세요.'
 ].filter(Boolean).join('\n\n');
}
function relatedWork(r){
 const owner=staffFor(r,0);
 const linked=store.list('tasks').filter(x=>x.id===r.parentId||x.parentId===r.id);
 const choices=workUnits.map((u,t)=>`<optgroup label="${esc(u.name)}">${u.staff.map((p,i)=>p.name===owner.name?'':`<option value="${t}/${i}">${esc(p.name)} · ${esc(p.specialty)}</option>`).join('')}</optgroup>`).join('');
 return `<details class="handoff" name="record-section">
  <summary>협업·후속 업무${linked.length?' · 연결 '+linked.length+'건':''}</summary>
  ${linked.map(x=>operate('detail',(x.id===r.parentId?'원 업무':'후속')+' · '+esc(x.title)+' · '+esc(facts(x,'tasks')),`data-k="tasks" data-id="${esc(x.id)}"`)).join('')}
  <p class="small">${esc(owner.handoff)}</p>
  <label>후속 담당자<select name="handoff"><option value="">담당자를 선택하세요</option>${choices}</select></label>
  <p class="small">원 업무의 담당자와 진행 상태는 유지합니다. 전달할 자료는 새 업무에 직접 적어 주세요.</p>
  ${operate('handoff','후속 업무 작성')}
 </details>`;
}
function dealOwner(stage){
 return ['최유나','최유나','서진우','오지은','오지은','서진우'][stage];
}
function detail(k,r){
 const task=k==='tasks',deal=k==='deals',doc=k==='docs',s=r.stage;
 const canEdit=(!doc||s===0||s===3)&&(!task||s<4);
 const line=`<p class="note">${esc(projectName(r.project))} · ${workUnits[r.team].name} · ${task?esc(staffFor(r,0).group)+' · ':''}${task?stepFor(r):stateName(k,s)}<br>${deal?'다음 연락':'기한'} ${esc(r.date)}　${task?esc(r.priority):formatWon(r.amount)} ${doc?esc(r.type):esc(r.contact)}</p><p class="pre">${esc(r.notes)}</p>`;
 let content='';
 if(task){
   const route=routeFor(r),next=route[route.indexOf(s)+1];
   content=`<div class="steps">${route.filter(i=>i<4).map(i=>{
     const p=i===3?{name:company.ceo,model:'대표'}:staffFor(r,i);
     return `<span class="${s===i?'now':''}">${esc(p.model)}<br>${esc(p.name)}</span>`;
   }).join('')}</div>
   ${route.includes(3)?'':'<p class="small">사전 위임된 내부 업무 · 검토 후 완료</p>'}
   ${r.replies.map((v,i)=>`<details name="record-section"><summary>${stepFor(r,i)} 결과</summary><p class="pre">${esc(v)}</p></details>`).join('')}`;
   if(s<3){
     const label=next===4?'검토 저장 · 내부 완료':next===3?'대표 확인으로 이동':staffFor(r,next).name+'에게 넘길 준비';
     content+=`<h3>${staffFor(r).model}에 전달할 요청문</h3><textarea readonly rows="5" id="prompt">${esc(promptFor(r,s))}</textarea>${operate("copy","요청문 복사")}<p class="small">복사한 내용을 해당 AI 채팅에 붙여넣으세요. 답을 받아 아래에 저장하면 다음 단계에서 불러옵니다.</p>${area('reply',staffFor(r).model+' 작업 결과',r.replies[s])}<div class="flex">${operate("draft","결과 임시저장")}${operate("advance",label,'',true)}</div>`;
   }
   if(next===4&&s===1)content+=operate('escalate','내부 완료 보류 · 대표 확인 경로로 전환');
   if(s===3)content+=operate('advance','대표 확인 · 완료 처리','',true);
   if(s>0)content+=operate('back',s===4?'다시 열기':'이전 단계로 돌려보내기');
   content+=relatedWork(r)+operate('docfrom','이 업무로 결재 문서 작성');
 }
 if(deal)content=operate('taskfrom','후속 업무 만들기','',true)+operate('schedule','달력에 다음 연락 추가');
 if(doc){
   if(s===0)content=operate('send','대표에게 결재 올리기','',true);
   if(s===1)content=area("decision","대표 검토 의견 (반려 시 필수)")+'<div class="flex">'+operate('allow','대표 승인','',true)+operate('reject','반려')+operate('recall','회수')+'</div>';
   if(s===3)content='<p>수정 후 다시 결재를 올릴 수 있습니다.</p>';
   if(s===2&&r.type==='지출결의서')content=r.fin?`<p>로컬 보관함에 기록 · Notion 미반영 · ${esc(r.fin)}${store.list('ledger').some(e=>e.id===r.fin&&e.memo.includes(r.id))?'':' (거래 삭제됨)'}</p>`:operate('pay','실제 지급한 금액을 로컬 보관함에 기록','',true);
 }
 openPanel(r.title,line+content+`<details name="record-section"><summary>처리 기록</summary>${r.log.map(l=>'<p class="small">'+esc(l)+'</p>').join('')}</details><div class="flex">${canEdit?operate('change','수정'):''}${doc&&(s===1||s===2)?'':operate('remove','삭제')}</div>`);
 panel.onclick=async e=>{
  const el=e.target.closest('[data-do]');if(!el)return;
  const action=el.dataset.do;
  const change=(stage,msg,extra)=>putRow(k,{...r,stage,...extra},msg);
  const reply=$('[name=reply]',panel)?.value.trim(),decision=$('[name=decision]',panel)?.value.trim();
  const fail=m=>$('.form-error',panel).textContent=m;
  switch(action){
   case 'copy':await copyText($('#prompt',panel).value,'요청문을');el.textContent='복사 완료';break;
   case 'escalate':{
    const replies=r.replies.slice(0,1);
    if(reply)replies.push(reply);
    change(s,'내부 완료 보류 · 대표 확인 경로로 전환',{delegated:false,replies});break;
   }
   case 'handoff':{
    const selected=$('[name=handoff]',panel).value;
    if(!selected)return fail('후속 담당자를 선택하세요.');
    if(s<3&&reply!==(r.replies[s]||'').trim())return fail('먼저 입력 중인 결과를 임시저장하세요.');
    const [team,worker]=selected.split('/').map(Number);
    editRow('tasks',{}, {team,worker,project:r.project,parentId:r.id,priority:r.priority,
      title:('후속 · '+r.title).slice(0,120),source:'원 업무 — '+staffFor(r,0).name+' / '+r.title});
    break;
   }
   case 'advance':case 'draft':{
    if(s<3&&!reply)return fail('AI 작업 결과를 먼저 적어주세요.');
    const replies=r.replies.slice(0,s);if(s<3)replies.push(reply);
    const route=routeFor(r),next=action==='draft'?s:route[route.indexOf(s)+1];
    change(next,next===4&&s===1?'검토 저장 · 사전 위임 내부 완료':'결과 저장 · '+stepFor(r,next),{replies});break;
   }
   case 'back':{
    const route=routeFor(r),previous=route[route.indexOf(s)-1];
    change(previous,'이전 단계 · '+stepFor(r,previous),{replies:r.replies.slice(0,previous+1)});break;
   }
   case 'send':change(1,'대표 결재 대기');break;
   case 'recall':change(0,'기안 회수');break;
   case 'allow':change(2,'대표 승인 · '+(decision||'의견 없음'));break;
   case 'reject':if(!decision)return fail('다시 작성할 이유를 적어주세요.');change(3,'반려 · '+decision);break;
   case 'pay':openPanel('지급 기록',`<p>${esc(r.title)} · ${formatWon(r.amount)}</p>${input('date','실제 지급일',today,'type="date" required max="'+today+'"')}${selectField('category','분류',company.options.ledgerCategories,'기타')}${selectField('paymentMethod','결제수단',company.options.paymentMethods)}<label><input type="checkbox" required> 실제 지급했고 이 기기 장부에 아직 적지 않았습니다. Notion에는 자동 등록되지 않습니다.</label>`,d=>{
     const id=idIssuers.ledger([...store.list('ledger'),...store.list('docs').filter(x=>x.fin).map(x=>({id:String(x.fin)}))],d.date);
     const rec=normalizeLedger({...d,id,type:'expense',amount:r.amount,item:r.title,project:r.project,memo:'승인 문서 '+r.id});
     if(!rec.ok)throw Error(rec.errors.join(', '));
     putRow(k,{...r,fin:id},'지출 기록 · '+id,{ledger:[...store.list('ledger'),rec.value]});
     ui.ledger.month=d.date.slice(0,7);
   });break;
   case 'docfrom':editRow('docs',{}, {title:r.title,project:r.project,team:r.team,type:'일반 품의',notes:[r.notes,...r.replies].join('\n')});break;
   case 'taskfrom':{
    const owner=dealOwner(s);
    editRow('tasks',{}, {title:r.title+' 후속 연락',date:r.date,project:r.project,team:0,worker:company.units[0].staff.findIndex(p=>p.name===owner),notes:r.notes});
    break;
   }
   case 'schedule':panel.close();openForm('schedules',{date:r.date,title:r.title+' 연락',owner:dealOwner(s),notes:r.notes,priority:'P1',status:'todo',category:'영업·제휴'});break;
   case 'change':editRow(k,r);break;
   case 'remove':if(!el.dataset.yes){el.dataset.yes='1';el.textContent='다시 누르면 삭제됩니다';return}
    store.workspace({[k]:store.list(k).filter(x=>x.id!==r.id)});panel.close();render();toast('삭제했습니다.');break;
  }
 }
}
function protect(){
 const fresh=!safe.protected;
 openPanel(fresh?'개인 보관함 잠금 설정':'개인 보관함 열기',
 `<p>${fresh?'기존 기록도 이 비밀번호로 암호화됩니다. 새로고침하거나 공식 홈페이지로 나가면 잠깁니다. 비밀번호를 잊으면 복구할 수 없습니다.':'이 기기에서 설정한 비밀번호를 입력하세요.'}</p>
 ${input('secret','비밀번호','','type="password" minlength="10" required autocomplete="'+(fresh?'new':'current')+'-password"')}
 ${fresh?input('again','비밀번호 다시 입력 (10자 이상)','','type="password" minlength="10" required autocomplete="new-password"'):''}
 <button type="submit" class="primary">${fresh?'암호화하고 잠그기':'잠금 해제'}</button>`,
 async d=>{
   if(fresh){
     if(d.secret!==d.again)throw Error('비밀번호가 서로 다릅니다.');
     await safe.enable(d.secret,JSON.stringify(store.state));panel.close();await lock();
   }else{
     try{await safe.unlock(d.secret)}catch{throw Error('비밀번호를 확인하세요.')}
     store=createStore(safe);panel.close();render();
   }
 })
}
function wipe(){
 document.querySelectorAll('dialog').forEach(d=>{d.close();d.innerHTML='';d.onclick=null});
 ui.ledger.q='';ui.importer.preview=null;$('#toast').hidden=true;main.replaceChildren()
}
async function lock(){
 if(!(await safe.close())){toast('저장 실패. 먼저 백업 파일을 내려받으세요.');return}
 forgetResearch();store=null;wipe();render();
}
function startAssignment(team,worker){
 const p=workUnits[team].staff[worker];
 const business=company.portfolio.find(b=>b.team===team&&b.intake===p.name)||company.portfolio.find(b=>b.team===team);
 return editRow('tasks',{}, {team,worker,project:p.webRole?'전사공통':business?.name||'전사공통'});
}
document.addEventListener('click',async e=>{
 const el=e.target.closest('button[data-do]');if(!el)return;
 const {do:a,k,id,team,i}=el.dataset;
 if(a==='org-jump'){
   const target=document.getElementById(el.dataset.target);
   if(!target)return;
   target.focus({preventScroll:true});
   if(target===main)window.scrollTo(0,0);
   else target.scrollIntoView({block:'start'});
   return;
 }
 if(a==='close')return panel.close();
 if(a==='brief')return briefDialog();
 if(a==='meeting')return openForm('schedules',{date:today,owner:company.ceo,category:'경영·AI관리',priority:'P1',status:'todo'});
 if(a==='project-task'){
   const p=company.portfolio[+i];
   return editRow('tasks',{}, {team:p.team,worker:intakeIndex(company.units[p.team],p),project:p.name});
 }
 if(a==='delegate')return startAssignment(+team,+i);
 if(a==='protect')return protect();
 if(a==='lock')return lock();
 if(a==='new')return ['schedules','ledger'].includes(k)?actions.add({dataset:{kind:k}}):editRow(k);
 if(a==='detail')return detail(k,store.list(k).find(x=>x.id===id));
 if(a==='person'){
   const u=workUnits[team],p=u.staff[i];
   const txt=roleInstructions(u,p);
   const dept=[u.name,p.group].join(' / ');
   const info=[p.title,p.rank,u.showSpecialties?p.specialty:'',p.nationality,p.gender,p.age+'세'].filter(Boolean).join(' · ');
   openPanel(p.name+' · '+p.model,`<div class="org-profile">
     <p>${esc(dept)}</p><p>${esc(info)}</p>
     <dl><dt>담당 업무</dt><dd>${esc(p.roles)}</dd>
     <dt>결과물</dt><dd>${esc(p.deliverable)}</dd>
     <dt>업무 검토</dt><dd>${esc(p.reviewer)}</dd>
     <dt>협업과 인계</dt><dd>${esc(p.handoff)}</dd></dl>
     <label>역할 요청문<textarea readonly rows="6">${esc(txt)}</textarea></label>
   </div>
   <div class="profile-actions">${operate('profile','역할 요청문 복사')}${operate('assign',p.name+'에게 업무 등록','',true)}</div>`);
   panel.onclick=async ev=>{
     if(ev.target.dataset.do==='profile'){await copyText(txt,'요청문을');ev.target.textContent='복사 완료'}
     if(ev.target.dataset.do==='assign')startAssignment(+team,+i);
   }
 }
});
document.addEventListener('change',e=>{const key=e.target.dataset.pick;if(key){ui[key]=e.target.value;render()}});
window.addEventListener('beforeunload',e=>{if(safe.busy){e.preventDefault();e.returnValue=''}});
window.addEventListener('storage',e=>{if(e.key===STORAGE_KEY||e.key===null){
 if(safe.busy){toast('다른 창에서 변경했습니다. 현재 작업을 먼저 백업하세요.');return}
 location.reload()
}});
function easyHome(){
 return `<div class="lesson"><div><h2>축구 기사 한 편을 만들어요</h2><p>취재부터 발행까지, 네 단계를 따라가 보세요. 아래에서 진짜 일을 시작할 수도 있어요.</p></div><img src="./assets/kick.webp" alt=""></div>
 <div class="walk">${[['1','자료 모으기','이소은이 경기 기록과 인터뷰를 정리해요.'],['2','기사 쓰기','마테오가 자료를 보고 글을 쓰고 이름과 점수를 맞춰 봐요.'],['3','확인하기','엘레나 로시가 틀린 곳이나 빠진 내용이 있는지 살펴봐요.'],['4','허락받기','대표가 사진과 인터뷰를 공개해도 되는지 확인해요.']].map(([n,t,d])=>`<div><b>${n}</b><h3>${t}</h3><p>${d}</p></div>`).join('')}</div>
 <div class="choices">${modules.slice(1).map(([id,,l,d],i)=>`<a href="${link(id)}">${icon(d)}<b>${l}</b><span>→</span></a>`).join('')}</div>`
}
function dataView(){
 return `<section class="notice"><h2>${safe.protected?'비밀번호 잠금 사용 중':'비밀번호 잠금이 꺼져 있습니다'}</h2>
 <p>화면은 누구나 열 수 있습니다. 이 브라우저를 함께 쓰거나 같은 주소의 다른 페이지에서 접근할 수 있으므로 민감한 자료는 넣지 마세요. 백업 파일은 비밀번호 없이 읽을 수 있습니다.</p>
 <div>${safe.protected?operate('lock','지금 잠그기'):operate('protect','개인 기록 잠금 설정','',true)}</div></section>`+viewData()+`<details id="legacy-ledger" class="guide" ${$('#legacy-ledger')?.open?'open':''}><summary>기존 기기 장부 관리</summary><p>이곳의 거래는 기기 안에만 저장됩니다. Notion 재정장부와 공시자료에 반영되지 않습니다.</p>${viewLedger()}</details>`
}
function easyOrg(){
 return `<h2>어떤 일을 맡길까요?</h2><div class="walk">${company.units.map(u=>`<div><h3>${esc(u.name)}</h3><p>${esc(u.easy)}</p></div>`).join('')}</div>`
}
function easyData(){
 return `<section class="focus"><h2>1. 내 기록 잠그기</h2><p>함께 쓰는 기기에서는 비밀번호를 정해 두세요. 잊으면 다시 찾을 수 없어요.</p><br>${safe.protected?operate("lock","잠그기"):operate("protect","비밀번호 정하기")}</section>
 <section class="focus"><h2>2. 내 기록 복사하기</h2><p>아래 버튼을 누르면 이 기기에 저장된 기록만 파일로 저장돼요. 파일에는 비밀번호가 없어요. 다른 사람에게 보내지 마세요.</p><br><button class="primary" data-action="backup">기록 파일 받기</button></section>
 <section class="focus"><h2>3. 다른 기기로 옮기기</h2><p>새 기기에서 회사 내부의 보관 메뉴를 열고 복사한 파일을 고르세요. 원래 있던 기록이 바뀌니 주의해요.</p><a href="#/data">보관 메뉴로 가기 →</a></section>`
}
function simpleGuide(k){
 const index={tasks:7,docs:3,deals:6,schedule:1,ledger:11,org:14}[k];
 if(index==null)return '';
 const [a,b,c]=glossary[index];
 return `<details class="guide"><summary>${a} · 예시 보기</summary><p>${b}</p><p>${c}</p></details>`
}
function tabLine(){
 const a=$('#tabs [aria-current]');if(!a)return;
 const bar=$('#tabs i');bar.style.width=a.offsetWidth+'px';bar.style.transform='translateX('+a.offsetLeft+'px)'
}
window.addEventListener('resize',tabLine);
document.fonts.ready.then(tabLine);
const views={operations,dashboard:()=>ui.easy?easyHome()+summary():summary()+viewDashboard(),schedule:viewSchedule,ledger:ledgerFrame,org,tools:toolsView,manual,data:()=>ui.easy?easyData():dataView(),tasks:()=>board('tasks'),deals:()=>board('deals'),docs:()=>board('docs')};
const syncOrigin='https://fc-notion-sync.wndguq2934.workers.dev';
function scheduleFrame(){
 const calendar=ui.scheduleView==='calendar';
 return `<section class="sync-source schedule-source">
 <div role="group" aria-label="일정 보기"><button type="button" data-view="list" aria-pressed="${!calendar}">Notion 일정목록</button><button type="button" data-view="calendar" aria-pressed="${calendar}">캘린더</button></div>
 <p>두 화면은 같은 노션 원본을 사용합니다. 변경 사항은 저장 즉시 반영됩니다.</p>
 </section>
 <iframe class="sync-frame schedule-frame${calendar?' calendar-frame':''}" src="${syncOrigin}/schedule#${calendar?'calendar':'list'}" title="${calendar?'캘린더':'Notion 일정목록'}" referrerpolicy="no-referrer" allow="clipboard-write 'src'; camera 'none'; microphone 'none'; geolocation 'none'"></iframe>
 <p class="sync-help">등록된 브라우저에서 1분마다 동기화됩니다. 날짜가 없는 항목은 Notion 일정목록에서 확인하세요.</p>`;
}
function sendScheduleView(){
 const frame=$('.schedule-frame');
 if(frame?.contentWindow)frame.contentWindow.postMessage('fc:'+ui.scheduleView,syncOrigin);
}
main.addEventListener('click',e=>{
 const b=e.target.closest('.schedule-source button[data-view]');
 if(!b||ui.route!=='schedule'||b.getAttribute('aria-pressed')==='true')return;
 ui.scheduleView=b.dataset.view;
 const frame=$('.schedule-frame'),calendar=ui.scheduleView==='calendar';
 document.querySelectorAll('.schedule-source button[data-view]').forEach(el=>el.setAttribute('aria-pressed',String(el===b)));
 frame.title=b.textContent;
 frame.classList.toggle('calendar-frame',calendar);
 history.replaceState(null,'',link('schedule')+(calendar?'/calendar':''));
 const switcher=$('.pagehead a');
 if(switcher)switcher.href='#/'+(ui.easy?'':'easy/')+'schedule'+(calendar?'/calendar':'');
 sendScheduleView();
});
const ledgerViews = {
 list: 'Notion 목록',
 fields: '분야별',
 disclosure: '공시자료'
};
function ledgerPath(view) {
 return 'ledger'+(view==='list'?'':'/'+view);
}
function ledgerFrame(){
 // The Pages shell and the private Worker deploy independently. This marker
 // controls navigation only. The Worker verifies identity on every request.
 const ready=document.documentElement.dataset.financeBridge==='v2';
 const view=ui.ledgerView, report=view==='disclosure';
 const src=syncOrigin+'/'+(report?'disclosure':'ledger#'+view);
 const title=report?'공시자료 · 모의 전자공시':'Notion 재정장부 · '+ledgerViews[view];
 const buttons=Object.entries(ledgerViews).map(([key,name])=>
   `<a href="${link(ledgerPath(key))}" ${key===view?'aria-current="page"':''}>${name}</a>`
 ).join('');
 if(!ready){
   const message=view==='list'?'분야별 보기와 공시자료는 계정 인증 연결을 준비하고 있습니다.':
     ledgerViews[view]+'는 계정 인증 연결을 준비하고 있습니다. 기존 장부는 Notion 목록에서 확인할 수 있습니다.';
   return `<section class="sync-source ledger-source"><nav aria-label="재정장부 보기">${buttons}</nav>
     <p role="status">${message}</p></section>`+(view==='list'?
     `<iframe class="sync-frame ledger-frame" src="${syncOrigin}/ledger" title="${title}" referrerpolicy="no-referrer" allow="camera 'none'; microphone 'none'; geolocation 'none'"></iframe>
      <p class="sync-help">기존 기기의 거래 내역은 보관 · 백업에서 확인할 수 있습니다.</p>`:
     `<p class="note"><a href="${link('ledger')}">Notion 목록으로 돌아가기</a></p>`);
 }
 return `<section class="sync-source ledger-source">
 <nav aria-label="재정장부 보기">${buttons}</nav>
 <p>${report?'Notion 장부로 만든 내부 검토용 모의 공시입니다. 외부로 제출되지 않습니다.':'등록된 기기에서 패스키 없이 전표를 최신순으로 조회할 수 있습니다.'}</p>
 </section>
 <iframe class="sync-frame ledger-frame" src="${src}" title="${title}" referrerpolicy="no-referrer" allow="camera 'none'; microphone 'none'; geolocation 'none'"></iframe>
 <p class="sync-help">${report?'등록 기기에서 대표 패스키로 인증해 주세요. 인증은 15분간 유지됩니다.':'전표 추가·수정은 ‘패스키로 편집’을 누른 뒤 진행해 주세요. 저장하면 Notion 원본에 반영됩니다.'} <a href="${src}" rel="noopener noreferrer" target="_blank">새 탭에서 열기 ↗</a></p>`;
}
function connectedView(){
 return ui.route==='schedule'?scheduleFrame():views[ui.route]();
}
function render(){
 const home=ui.route==='company';
 const mode=home?0:ui.easy?2:1;
 const nav=[...document.querySelectorAll('#tabs a')];
 nav.forEach((a,i)=>{if(i===mode)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
 nav[1].href='#/dashboard';
 nav[2].href='#/easy';
 tabLine();
 $('#endcap').innerHTML=home?'<button class="pill dark" data-jump="contact">제휴 문의 <span>↗</span></button>':safe.protected?(safe.locked?operate('protect','잠금 해제'):operate('lock','잠그기')):operate('protect','잠금 설정');
 document.title=(home?'Football Colors':label(ui.route))+' | 풋볼컬러스';
 main.className=home?'landing':ui.easy?'easy':'office';
 if(home){main.innerHTML=homepage(company,esc);return}
 if(safe.locked){main.innerHTML=`<div class="locked"><img src="assets/icon.svg" width="64" alt=""><h1>개인 기록이 잠겨 있습니다</h1><p>이 기기의 보관함을 열어 주세요.</p>${operate('protect','비밀번호 입력','',true)}</div>`;return}
 main.innerHTML=`<div class="shell"><aside><div class="rail-stack"><h2>${alt('업무 공간','쉬운 회사 생활')}</h2><nav class="rail" aria-label="업무 메뉴">${modules.map(([id,a,b,path])=>`<a href="${link(id)}" ${(id===ui.route||id==='org'&&ui.route==='operations')?'aria-current="page"':''}>${icon(path)}${alt(a,b)}</a>`).join('')}</nav>
 <p class="local">${safe.protected?'암호화 저장':'잠금 미설정'}<br>브라우저 보관함 기준</p></div></aside>
 <div class="canvas"><div class="pagehead"><h1>${label(ui.route)}</h1><span>${today.replaceAll('-','.')}　·　<a href="#/${ui.easy?'':'easy/'}${ui.route}">${alt('쉽게 보기','업무용 보기')} ↗</a></span></div>
 ${ui.easy?`<p class="tip">${helpers[ui.route]}</p>${simpleGuide(ui.route)}`:ui.route==='dashboard'?`<p class="note">${safe.protected?'브라우저 보관함 요약입니다. 노션 기록은 일정과 재정장부 메뉴에서 확인하세요.':'이 요약에는 브라우저 기록만 표시됩니다. 노션 기록은 일정과 재정장부 메뉴에서 확인하세요.'}</p>`:''}
 ${connectedView()}</div></div>`;
 if(ui.route==='tasks'){
   if(main.querySelector('.market-section'))$('.pagehead a').href=location.hash.replace(/^#\/(easy\/)?tasks\//,ui.easy?'#/tasks/':'#/easy/tasks/');
   const root=main.querySelector('[data-research]');
   if(root)mountResearch(root);
 }
 if(ui.route==='manual')mountLexicon($('#lexicon'),{esc,link,label});
 if(ui.route==='ledger')$('.pagehead a').href='#/'+(ui.easy?'':'easy/')+ledgerPath(ui.ledgerView);
 if(ui.route==='schedule'){
   $('.schedule-frame')?.addEventListener('load',sendScheduleView);
   if(ui.scheduleView==='calendar')$('.pagehead a').href+='/calendar';
 }
 $('.rail [aria-current]')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
async function onRoute(){
 today=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'});
 readReportLink();
 const parts=location.hash.replace(/^#\/?/,'').split('/');
 const easy=parts[0]==='easy',id=easy?parts[1]||'dashboard':parts[0];
 if(!Object.hasOwn(views,id)&&safe.protected&&!safe.locked){
  if(!await safe.close()){toast('저장을 마치지 못했습니다. 기록을 먼저 백업하세요.');return}
  store=null;
 }
 if(id!=='tasks')forgetResearch();
 wipe();
 const view=parts[easy?2:1];
 ui.ledgerView=id==='ledger'&&Object.hasOwn(ledgerViews,view)?view:'list';
 ui.scheduleView=id==='schedule'&&view==='calendar'?'calendar':'list';ui.easy=easy;ui.route=Object.hasOwn(views,id)?id:'company';ui.team='';ui.project='';
 render();window.scrollTo(0,0);main.focus({preventScroll:true})
}
$('#tabs').onkeydown=e=>{
 const a=[...document.querySelectorAll('#tabs a')],i=a.indexOf(e.target);
 const next={ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2}[e.key];
 if(next!=null){e.preventDefault();a[next].focus()}
};

async function start() {
  try {
    const res = await fetch('data/company.json?v=deep7');
    if (!res.ok) throw new Error(String(res.status));
    company = await res.json();
    workUnits = assignmentUnits(company);
    company.options.projects = [...company.portfolio.map(p=>p.name),'전사공통'];
  } catch {
    main.innerHTML = `<p class="empty">회사 정보를 불러오지 못했습니다. 파일을 직접 열지 말고 <code>npm run dev</code>로 실행하세요.</p>`;
    return;
  }
  window.addEventListener("hashchange", onRoute);
  onRoute();
}

start();

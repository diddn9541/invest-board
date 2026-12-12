/* 누적형 투자 게시판 — 미니멀 노트형 UI
   data.json
   - issues[]  : 날짜별 아침 글 (최신순, 맨 앞에 추가)
   - notes[]   : 위키형 노트. 같은 주제는 새 글 대신 versions[] 에 버전을 추가
       { id, type: ticker|study|calendar|review|goal, title, tags[], updated, paras[](본문 평문), sections[]|terms[]|items[](원문 보존), versions[{v,date,change,by}], related[] }
   - type=goal 노트는 goals[]{id,title,category,due(YYYY-MM-DD, KST),due_label,confirmed,status(대기|진행|완료),result,why,good,bad,source{label,url}} 를 가지며 '목표' 탭에 체크리스트로 보입니다.
   - reads[] : 읽을거리 카드. {date(KST 노출일), published, title, url(https), source, lang(ko|en), topic, summary, why, minutes, note, kind(분석|인터뷰|스레드|리포트|편지|에세이|블로그), insight(핵심 통찰 한 줄, 필수), title_ko(영어 글의 한국어 제목), ko_points[3~5줄 한국어 정리, 영어 글은 필수]}. 아침글 아래 '오늘의 읽을거리'와 '읽을거리' 탭에 보입니다. reads 가 없어도 동작합니다.
   - reads[].ko_full = {dek, blocks[{t:p|h|q|n, x, who?, en?}], takeaways[1~3]} (칼럼형 한국어 해설, 2026-12-07). 본문 {{표시|glossary term}} 은 탭하면 풀이가 펼쳐집니다. 자세한 규칙은 tools/README_UPDATE.md.
   - 예전 키 issues/tickers/study/calendar/bots/org 는 호환용으로 그대로 둡니다. notes 가 없으면 tickers/study 로 노트를 만듭니다. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // 탭 = 글 종류. 각 탭에는 그 종류의 글만 보입니다.
  const MAIN_TABS = [
    { id: "morning", label: "아침글" },
    { id: "reads", label: "읽을거리" },
    { id: "ticker", label: "종목" },
    { id: "study", label: "공부" },
    { id: "calendar", label: "일정" },
    { id: "goal", label: "목표" },
    { id: "review", label: "복기" },
  ];
  const TAB_IDS = MAIN_TABS.map((t) => t.id);
  // 해시태그 줄에 보이지 않을 태그(탭 이름과 겹치는 것)
  const HIDDEN_TAGS = ["아침글"];

  let DATA = null;
  let ENTRIES = []; // 목록에 보이는 모든 글 (아침글 + 노트)
  const ui = { query: "", tag: "전체", kind: "전체", rview: "list" };

  // ---------- 날짜 ----------
  function dot(iso) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[1]}.${m[2]}.${m[3]}` : String(iso || "");
  }
  function shortDot(iso) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[2]}.${m[3]}` : String(iso || "");
  }
  // meta.updated: "YYYY-MM-DD" 또는 "YYYY-MM-DDTHH:MM"(KST)
  function boardUpdatedLabel(iso) {
    const t = String(iso || "").trim();
    const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) return "";
    let s = `마지막 업데이트 ${m[1]}.${m[2]}.${m[3]}`;
    if (m[4]) s += ` ${m[4]}:${m[5]}`;
    return s;
  }
  function mdToIso(md, year) {
    const iso = String(md || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[0];
    const m = String(md || "").match(/(\d{1,2})\/(\d{1,2})/);
    return m ? `${year}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : `${year}-01-01`;
  }
  function firstSentence(s) {
    const m = String(s || "").match(/^.*?[.!?](?=\s|$)/);
    return m ? m[0] : String(s || "");
  }
  function kindLabel(kind) {
    const t = MAIN_TABS.find((x) => x.id === kind);
    return t ? t.label : "";
  }
  // 목록 회색 줄. 아침글은 날짜만, 한 번도 안 고친 노트는 "12.04 작성", 그 외는 "12.04 업데이트 · N번 수정".
  function listMeta(e) {
    const d = shortDot(e.date);
    if (e.kind === "morning" || !e.version) return d;
    if (Number(e.version) <= 1) return d + " 작성";
    return d + " 업데이트 · " + e.version + "번 수정";
  }
  // 본문 상단. 아침글은 날짜만, 노트는 "마지막 업데이트 12.04 · N번 수정"(한 번만 쓴 노트는 날짜만 붙임).
  function postMeta(e) {
    const d = shortDot(e.date);
    if (e.kind === "morning" || !e.version) return d;
    if (Number(e.version) <= 1) return "마지막 업데이트 " + d;
    return "마지막 업데이트 " + d + " · " + e.version + "번 수정";
  }

  // ---------- 데이터 -> 글 ----------
  const TICKER_TAGS = { iren: "IREN", nbis: "NBIS", crwv: "CoreWeave", tsla: "TSLA", pltr: "PLTR", macro: "매크로" };

  function fallbackNotes(d) {
    const year = (d.meta && d.meta.updated ? d.meta.updated.slice(0, 4) : "2026");
    const notes = [];
    (d.tickers || []).forEach((t) => {
      const tag = TICKER_TAGS[t.id] || t.name;
      const sections = [{ heading: "현재 논지", text: t.thesis }];
      if (t.holding) sections.push({ heading: "구분", text: t.holding });
      if ((t.checkpoints || []).length) sections.push({ heading: "핵심 체크포인트", items: t.checkpoints });
      if ((t.breaks || []).length) sections.push({ heading: "논지가 깨지는 조건", items: t.breaks });
      const versions = (t.timeline || []).map((r, i) => ({ v: i + 1, date: mdToIso(r.date, year), change: `${r.event} — ${r.view}`, by: r.source }));
      notes.push({ id: "note-" + t.id, type: "ticker", title: `${tag} 투자 논리`, tags: [tag], updated: versions.length ? versions[versions.length - 1].date : year + "-01-01", sections, versions, related: [] });
    });
    if ((d.study || []).length) {
      const versions = d.study.map((s, i) => ({ v: i + 1, date: mdToIso(s.added, year), change: `용어 추가: ${s.term}`, by: s.source }));
      notes.push({ id: "note-study", type: "study", title: "공부 노트: 용어와 개념", tags: ["공부"], updated: versions.map((v) => v.date).sort().pop(), terms: d.study, versions, related: [] });
    }
    if ((d.calendar || []).length) {
      notes.push({ id: "note-calendar", type: "calendar", title: "다음 일정", tags: ["일정"], updated: (d.meta && d.meta.updated) || "", items: d.calendar, versions: [], related: [] });
    }
    return notes;
  }

  // 예전 구조(tickers[].timeline, study[])에만 새 기록이 추가된 경우 notes 에 자동 반영
  function syncLegacy(d, notes) {
    const year = (d.meta && d.meta.updated ? d.meta.updated.slice(0, 4) : "2026");
    const out = notes.map((n) => ({ ...n, versions: (n.versions || []).slice() }));
    (d.tickers || []).forEach((t) => {
      const n = out.find((x) => x.id === "note-" + t.id);
      if (!n) return;
      const have = new Set(n.versions.map((v) => `${mdToIso(v.date, year)}|${String(v.change || "").split(" — ")[0]}`));
      (t.timeline || []).forEach((r) => {
        const key = `${mdToIso(r.date, year)}|${r.event}`;
        if (!have.has(key)) {
          const nv = n.versions.length ? Math.max(...n.versions.map((v) => Number(v.v) || 0)) + 1 : 1;
          n.versions.push({ v: nv, date: mdToIso(r.date, year), change: `${r.event} — ${r.view}`, by: r.source });
          if (n.versions[n.versions.length - 1].date > (n.updated || "")) n.updated = mdToIso(r.date, year);
        }
      });
      // 현재 논지가 바뀌었으면 노트 본문도 따라감
      if (t.thesis && n.sections && n.sections.length && n.sections[0].heading === "현재 논지") {
        n.sections = n.sections.map((s, i) => (i === 0 ? { ...s, text: t.thesis } : s));
      }
    });
    const st = out.find((x) => x.id === "note-study");
    if (st && Array.isArray(d.study)) {
      const known = new Set((st.terms || []).map((x) => x.term));
      const added = d.study.filter((x) => !known.has(x.term));
      if (added.length) {
        st.terms = d.study;
        const byDate = {};
        added.forEach((x) => { const dt = mdToIso(x.added, year); (byDate[dt] = byDate[dt] || []).push(x.term); });
        Object.keys(byDate).sort().forEach((dt) => {
          const same = st.versions.find((v) => v.date === dt);
          if (same) same.change += ", " + byDate[dt].join(", ");
          else {
            const nv = st.versions.length ? Math.max(...st.versions.map((v) => Number(v.v) || 0)) + 1 : 1;
            st.versions.push({ v: nv, date: dt, change: "용어 추가: " + byDate[dt].join(", ") });
          }
          if (dt > (st.updated || "")) st.updated = dt;
        });
      }
    }
    const cal = out.find((x) => x.id === "note-calendar");
    if (cal && Array.isArray(d.calendar)) cal.items = d.calendar;
    return out;
  }

  function buildEntries(d) {
    const out = [];
    const morning = d.issues || d.morning || [];
    morning.forEach((m) => {
      const paras = [{ heading: "결론", text: m.headline }];
      (m.decisions || []).forEach((x) => paras.push({ heading: "결정이 필요한 것 · " + x.title, text: x.detail }));
      (m.watch || []).forEach((x) => paras.push({ heading: "주목할 것 · " + x.title, text: x.detail }));
      if ((m.changed || []).length) paras.push({ heading: "어제와 달라진 판단", items: m.changed });
      out.push({
        id: "morning:" + m.date,
        kind: "morning",
        title: m.title || `${m.label || dot(m.date)} ${firstSentence(m.headline)}`,
        date: m.date,
        version: null,
        tags: m.tags && m.tags.length ? m.tags : ["아침글"],
        sections: paras,
        sources: m.sources || [],
        versions: [],
        related: m.related || [],
      });
    });
    let notes = Array.isArray(d.notes) && d.notes.length ? d.notes : fallbackNotes(d);
    notes = syncLegacy(d, notes);
    notes.forEach((n) => {
      const vs = n.versions || [];
      out.push({
        id: n.id,
        kind: n.type || "ticker",
        title: n.title,
        date: n.updated || (vs.length ? vs[vs.length - 1].date : ""),
        version: vs.length ? Math.max(...vs.map((v) => Number(v.v) || 0)) : null,
        tags: n.tags || [],
        sections: n.sections || [],
        terms: n.terms || null,
        items: n.items || null,
        paras: n.paras || null,
        goals: n.goals || null,
        journal: n.journal || null,
        watchlist: n.watchlist || null,
        scenarios: n.scenarios || null,
        versions: vs,
        related: n.related || [],
      });
    });
    return out;
  }

  function findEntry(id) {
    return ENTRIES.find((e) => e.id === id);
  }

  function entryText(e) {
    return JSON.stringify(e).toLowerCase();
  }

  // ---------- 라우팅 ----------
  // #/                 아침글
  // #/t/<tab>          상단 탭: morning | reads | ticker | study | calendar | goal | review
  // #/p/<id>           본문
  // 예전 주소: #today #archive #bots -> 아침글, #tickers -> 종목, #study, #calendar, #/t/all -> 아침글
  function parseRoute() {
    const h = decodeURIComponent((location.hash || "").replace(/^#/, ""));
    const legacy = { today: "morning", archive: "morning", tickers: "ticker", study: "study", calendar: "calendar", bots: "morning" };
    if (legacy[h]) return { view: "list", tab: legacy[h] };
    const parts = h.split("/").filter(Boolean);
    if (parts[0] === "p" && parts[1]) return { view: "post", id: parts.slice(1).join("/") };
    if (parts[0] === "r" && parts[1]) return { view: "read", id: parts.slice(1).join("/") };
    if (parts[0] === "i" && parts[1]) return { view: "theme", id: parts.slice(1).join("/") };
    if (parts[0] === "t" && parts[1] && TAB_IDS.includes(parts[1])) return { view: "list", tab: parts[1] };
    return { view: "list", tab: "morning" };
  }

  function tabHref(tab) {
    return tab === "morning" ? "#/" : "#/t/" + tab;
  }

  // ---------- 상단 ----------
  function renderTop(route, entry) {
    const title = (DATA.meta && DATA.meta.title) || "누적형 투자 게시판";
    let active = route.tab;
    if (route.view === "post" && entry) active = TAB_IDS.includes(entry.kind) ? entry.kind : "morning";
    if (route.view === "read" || route.view === "theme") active = "reads";
    const updated = boardUpdatedLabel(DATA.meta && DATA.meta.updated);
    $("#top").innerHTML = `
      <h1 class="site-title"><a href="#/">${esc(title)}</a></h1>
      ${updated ? `<p class="site-updated">${esc(updated)}</p>` : ""}
      <nav class="main-tabs" aria-label="게시판 탭">
        ${MAIN_TABS.map((t) => `<a href="${tabHref(t.id)}" class="${t.id === active ? "on" : ""}">${esc(t.label)}</a>`).join("")}
      </nav>`;
    revealActiveTab();
  }

  // 활성 탭이 탭 줄 가운데 오도록 가로로만 스크롤(세로 스크롤에는 영향 없음)
  function revealActiveTab() {
    const nav = document.querySelector(".main-tabs");
    const on = nav && nav.querySelector("a.on");
    if (!on) return;
    const left = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
    nav.scrollLeft = Math.max(0, left);
  }

  // ---------- 좌우 스와이프로 상단 탭 전환 ----------
  // 가로로 60px 넘게, 세로 이동의 1.5배보다 크게 움직였을 때만 전환(세로 스크롤은 그대로).
  // 가로 스크롤되는 요소(탭 줄, 칩 줄, 표, pre/code)나 입력창에서 시작한 스와이프는 무시. 글 본문(#/p/...)에서는 동작 안 함.
  const SWIPE_MIN_DX = 60;
  const SWIPE_RATIO = 1.5;
  const SWIPE_MAX_MS = 1000;
  let swipeDir = 0; // 다음 렌더 때 슬라이드 애니메이션 방향(1: 왼쪽으로 스와이프=다음 탭, -1: 이전 탭)

  function inHorizontalScroller(el) {
    for (let n = el; n && n !== document.body && n.nodeType === 1; n = n.parentElement) {
      const tag = n.tagName;
      if (tag === "PRE" || tag === "CODE" || tag === "TABLE" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (n.classList && (n.classList.contains("main-tabs") || n.classList.contains("chips"))) return true;
      if (n.scrollWidth > n.clientWidth + 1) {
        const ox = getComputedStyle(n).overflowX;
        if (ox === "auto" || ox === "scroll") return true;
      }
    }
    return false;
  }

  function initSwipe() {
    let sx = 0, sy = 0, st = 0, tracking = false;
    document.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1 || !DATA) { tracking = false; return; }
      const t = e.touches[0];
      sx = t.clientX; sy = t.clientY; st = Date.now();
      tracking = !inHorizontalScroller(e.target);
    }, { passive: true });
    document.addEventListener("touchcancel", () => { tracking = false; }, { passive: true });
    document.addEventListener("touchend", (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t || Date.now() - st > SWIPE_MAX_MS) return;
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) <= SWIPE_MIN_DX || Math.abs(dx) <= SWIPE_RATIO * Math.abs(dy)) return;
      const route = parseRoute();
      if (route.view !== "list") return; // 글 본문에서는 동작 안 함
      const i = MAIN_TABS.findIndex((x) => x.id === route.tab);
      const j = i + (dx < 0 ? 1 : -1);
      if (i < 0 || j < 0 || j >= MAIN_TABS.length) return;
      swipeDir = dx < 0 ? 1 : -1;
      location.hash = tabHref(MAIN_TABS[j].id);
    }, { passive: true });
  }


  // ---------- 목표 (할 일 체크리스트) ----------
  const GOAL_DONE = "완료";
  function todayKst() {
    return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  }
  function daysUntil(iso) {
    const a = Date.parse(todayKst() + "T00:00:00Z");
    const b = Date.parse(String(iso) + "T00:00:00Z");
    return Math.round((b - a) / 86400000);
  }
  function goalBadge(g) {
    const n = daysUntil(g.due);
    if (g.status === GOAL_DONE) return `<span class="g-badge done">완료</span>`;
    if (n < 0) return `<span class="g-badge late">기한 지남 ${-n}일</span>`;
    if (n === 0) return `<span class="g-badge now">D-Day</span>`;
    const txt = g.confirmed === false ? `D-${n} 이내` : `D-${n}`;
    return `<span class="g-badge${n <= 3 ? " now" : n <= 14 ? " soon" : ""}">${txt}</span>`;
  }
  function safeUrl(u) {
    return /^https?:\/\//i.test(String(u || "")) ? String(u) : "";
  }
  function goalHtml(g) {
    const done = g.status === GOAL_DONE;
    const u = safeUrl(g.source && g.source.url);
    return `<li class="goal${done ? " is-done" : ""}">
      <div class="g-top"><span class="g-box" aria-hidden="true">${done ? "☑" : "☐"}</span>${goalBadge(g)}<span class="g-cat">${esc(g.category)}</span><span class="g-status">${esc(g.status || "대기")}</span>${g.confirmed === false ? `<span class="g-unc">날짜 미확정</span>` : ""}</div>
      <div class="g-title">${esc(g.title)}</div>
      <div class="g-due">${esc(g.due_label || dot(g.due))}</div>
      ${done && g.result ? `<p class="g-res"><span class="k">결과</span>${esc(g.result)}</p>` : ""}
      ${g.why ? `<p class="g-why"><span class="k">왜 보나</span>${esc(g.why)}</p>` : ""}
      ${g.good ? `<p class="g-sig good"><span class="k">좋은 신호</span>${esc(g.good)}</p>` : ""}
      ${g.bad ? `<p class="g-sig bad"><span class="k">나쁜 신호</span>${esc(g.bad)}</p>` : ""}
      ${!done && g.result ? `<p class="g-res"><span class="k">중간 결과</span>${esc(g.result)}</p>` : ""}
      ${u ? `<p class="g-src">출처: <a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(g.source.label || u)}</a></p>` : ""}
    </li>`;
  }
  function allGoals() {
    const out = [];
    ENTRIES.filter((e) => e.kind === "goal").forEach((e) => (e.goals || []).forEach((g) => out.push(g)));
    return out;
  }
  function goalListsHtml(goals) {
    const open = goals.filter((g) => g.status !== GOAL_DONE).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    const done = goals.filter((g) => g.status === GOAL_DONE).sort((a, b) => (a.due < b.due ? 1 : a.due > b.due ? -1 : 0));
    return `
      <ul class="goals">${open.map(goalHtml).join("")}</ul>
      ${open.length ? "" : `<p class="empty">진행할 목표가 없습니다.</p>`}
      ${done.length ? `<details class="goals-done"><summary>완료한 목표 ${done.length}건</summary><ul class="goals">${done.map(goalHtml).join("")}</ul></details>` : ""}`;
  }
  function goalTabHtml() {
    const base = allGoals();
    const cats = ["전체"];
    base.forEach((g) => g.category && !cats.includes(g.category) && cats.push(g.category));
    if (!cats.includes(ui.tag)) ui.tag = "전체";
    let list = base;
    if (ui.tag !== "전체") list = list.filter((g) => g.category === ui.tag);
    const q = ui.query.trim().toLowerCase();
    if (q) list = list.filter((g) => JSON.stringify(g).toLowerCase().includes(q));
    const intro = ENTRIES.filter((e) => e.kind === "goal").flatMap((e) => e.paras || []);
    const openN = base.filter((g) => g.status !== GOAL_DONE).length;
    return `
      <div class="g-intro">${intro.map((t) => `<p>${esc(t)}</p>`).join("")}<p class="g-count">진행할 목표 ${openN}건 · 완료 ${base.length - openN}건</p></div>
      <input class="search" id="search" type="search" placeholder="검색" value="${esc(ui.query)}" autocomplete="off" />
      ${cats.length > 2 ? `<div class="tags">${cats.map((t) => `<a href="javascript:void 0" data-tag="${esc(t)}" class="${t === ui.tag ? "on" : ""}">${t === "전체" ? "전체" : "#" + esc(t)}</a> `).join("")}</div>` : ""}
      ${goalListsHtml(list)}`;
  }


  // ---------- 읽을거리 ----------
  const READ_TOPICS = ["AI 판도", "네오클라우드", "반도체", "거시", "기업"];
  const READ_KINDS = ["분석", "인터뷰", "스레드", "리포트", "편지", "에세이", "블로그"];
  const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
  function allReads() {
    return ((DATA && DATA.reads) || []).filter((x) => x && x.title && /^https?:\/\//i.test(String(x.url || "")));
  }
  function weekdayOf(iso) {
    const t = Date.parse(String(iso) + "T00:00:00Z");
    return isNaN(t) ? "" : WEEKDAY[new Date(t).getUTCDay()];
  }
  // 읽음 표시(이 기기에만 저장)
  function isRead(id) {
    try { return !!localStorage.getItem("ib_read_" + id); } catch (_) { return false; }
  }
  function markRead(id) {
    try { localStorage.setItem("ib_read_" + id, "1"); } catch (_) {}
  }
  function findRead(id) {
    return allReads().find((x) => x.id === id);
  }
  // 한국어 본문의 '작은따옴표' 쌍을 ‘ ’ 로 (영어 원문에는 쓰지 않음)
  const tq = (s) => String(s == null ? "" : s).replace(/'([^'\n]{1,80}?)'/g, "\u2018$1\u2019");
  const escK = (s) => esc(tq(s));
  function nl2br(t) {
    return escK(t).replace(/\n/g, "<br>");
  }
  // 출처 이름만 짧게: "Dario Amodei (Anthropic CEO) 본인 에세이" → "Dario Amodei"
  function srcShort(s) {
    return String(s || "").split(" (")[0].trim();
  }
  // ---- 본문 블록 ----
  // ko_full.blocks = [{t:"p"|"h"|"q"|"n", x, who?, en?}]. 예전 형식(one_line/background/claims…)도 읽기만은 되게 변환.
  function koBlocks(f) {
    if (Array.isArray(f.blocks) && f.blocks.length) return f.blocks;
    const b = [];
    (f.background || []).forEach((t) => b.push({ t: "p", x: t }));
    (f.claims || []).forEach((c) => { b.push({ t: "h", x: c.h }); b.push({ t: "p", x: String(c.p || "").replace(/\n/g, " ") }); });
    (f.quotes || []).forEach((q) => b.push({ t: "q", x: q.ko, who: "", en: q.en }));
    if (f.analogy) b.push({ t: "p", x: f.analogy });
    (f.counter || []).forEach((t) => b.push({ t: "p", x: t }));
    return b;
  }
  function koDek(f) {
    return f.dek || f.one_line || "";
  }
  function koMinutes(f) {
    const chars = koBlocks(f).reduce((s, b) => s + String(b.x || "").length, 0) + koDek(f).length;
    return Math.max(2, Math.round(chars / 450));
  }
  // 본문 글 안의 {{표시|용어사전 키}} → 탭하면 풀이가 펼쳐지는 용어
  function inlineHtml(text, glossary) {
    const gl = glossary || [];
    let out = "", last = 0, m;
    const re = /\{\{([^}|]+)(?:\|([^}]+))?\}\}/g;
    const raw = tq(text);
    while ((m = re.exec(raw))) {
      out += escK(raw.slice(last, m.index));
      const shown = m[1].trim(), key = (m[2] || m[1]).trim();
      const g = gl.find((t) => t.term === key);
      out += g
        ? `<button type="button" class="gl" aria-expanded="false" data-gl>${escK(shown)}</button><span class="gl-note" hidden>(${escK(g.easy)})</span>`
        : escK(shown);
      last = m.index + m[0].length;
    }
    return out + escK(raw.slice(last));
  }
  function blockHtml(b, gl) {
    const x = b.x || "";
    if (b.t === "h") return `<h3>${escK(x)}</h3>`;
    if (b.t === "q")
      return `<figure class="pq"><blockquote>${escK(x)}</blockquote>${b.who || b.en ? `<figcaption>${b.who ? `— ${escK(b.who)}` : ""}${b.en ? `<span class="en" lang="en">${esc(b.en)}</span>` : ""}</figcaption>` : ""}</figure>`;
    if (b.t === "n") return `<p class="ed-note">${inlineHtml(x, gl)}</p>`;
    return `<p>${inlineHtml(x, gl)}</p>`;
  }

  // ---------- 읽을거리 카드(목록) ----------
  function readCardHtml(x) {
    const full = !!(x.ko_full && x.id);
    const en = x.lang === "en";
    const title = en && x.title_ko ? x.title_ko : x.title;
    const lead = x.insight || x.summary || "";
    const read = full && isRead(x.id);
    const meta = [escK(srcShort(x.source)), x.kind ? escK(x.kind) : "", x.minutes ? `${escK(x.minutes)}분` : "", full ? "" : "원문 ↗"].filter(Boolean).join(" · ");
    const inner = `<h4 class="r-title">${escK(title)}</h4>${lead ? `<p class="r-insight">${escK(lead)}</p>` : ""}<p class="r-meta">${meta}${read ? `<span class="r-done"> · 읽음</span>` : ""}</p>`;
    return full
      ? `<li class="read${read ? " is-read" : ""}"><a class="r-link" href="#/r/${esc(encodeURIComponent(x.id))}">${inner}</a></li>`
      : `<li class="read"><a class="r-link" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${inner}</a></li>`;
  }

  // ---------- 읽을거리 상세(#/r/<id>) : 칼럼처럼 읽히는 한 편의 글 ----------
  function readDetailHtml(x) {
    if (!x) return `<p class="empty">읽을거리를 찾을 수 없습니다.</p><a class="back" href="#/t/reads">← 읽을거리</a>`;
    const f = x.ko_full;
    const en = x.lang === "en";
    const gl = x.glossary || [];
    const goals = allGoals();
    const more = []
      .concat(
        (x.related_goals || [])
          .map((gid) => goals.find((g) => g.id === gid))
          .filter(Boolean)
          .map((g) => `<a href="#/t/goal">${escK(g.title)}</a>`)
      )
      .concat((x.related_study_terms || []).map((t) => `<a href="#/p/note-study">${escK(t)}</a>`));
    const kicker = [x.kind, x.topic].filter(Boolean).map(esc).join(" · ");
    const by = [esc(x.source || ""), x.published ? escK(dot(x.published)) : "", x.minutes ? `원문 ${escK(x.minutes)}분` : "", f ? `한국어로 약 ${koMinutes(f)}분` : ""].filter(Boolean).join(" · ");
    const body = f ? koBlocks(f).map((b) => blockHtml(b, gl)).join("") : "";
    const close = f && f.takeaways && f.takeaways.length ? `<div class="rd-close">${f.takeaways.map((t) => `<p>${escK(t)}</p>`).join("")}</div>` : "";
    const glossHtml = gl.length ? `<dl class="rd-gloss"><dt class="rd-label">말풀이</dt>${gl.map((g) => `<dd><b>${escK(g.term)}</b> ${escK(g.easy)}</dd>`).join("")}</dl>` : "";
    return `<a class="back" href="#/t/reads">← 읽을거리</a>
      <article class="read-detail">
        ${kicker ? `<p class="rd-kicker">${kicker}</p>` : ""}
        <h2 class="rd-title">${escK(x.title_ko || x.title)}</h2>
        ${f ? `<p class="rd-dek">${escK(koDek(f))}</p>` : ""}
        <p class="rd-by">${by}</p>
        ${en && x.title_ko ? `<p class="rd-orig-title" lang="en">원제 · ${esc(x.title)}</p>` : ""}
        ${x.note ? `<p class="rd-note-top">${escK(x.note)}</p>` : ""}
        <div class="rd-body">${body}</div>
        ${close}
        <footer class="rd-foot">
          ${glossHtml}
          ${more.length ? `<p class="rd-more">이어서 보기 · ${more.join(" · ")}</p>` : ""}
          <p class="rd-src"><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">원문 읽기 ↗</a></p>
          <p class="rd-disc">원문을 읽고 한국어로 풀어 쓴 해설이에요. 투자 조언이 아니에요.</p>
        </footer>
      </article>`;
  }

  // 아침글 바로 아래: 그 날짜의 읽을거리 카드
  function readsForDayHtml(date) {
    const list = allReads().filter((x) => x.date === date);
    if (!list.length) return "";
    return `<section class="section reads-day"><h3>오늘의 읽을거리</h3>
      <p class="reads-sub">AI 업계의 흐름을 읽는 데 도움이 되는 글 ${list.length}편이에요. 투자 조언이 아니에요.</p>
      <ul class="reads">${list.map(readCardHtml).join("")}</ul>
      <p class="reads-more"><a href="#/t/reads">지난 읽을거리 모두 보기 →</a></p></section>`;
  }

  // 쌓인 통찰: 읽은 글의 '그래서 남는 것'을 최신순으로 모아 보기
  // ---------- 쌓인 통찰: 테마별 '지금까지의 결론' 노트 ----------
  // data.insight_themes[] = {id,title,one_line,view,view_updated,changes[{date,text}],evidence[{id,text,reads[],key,status,superseded_by?,note?}]}
  // 글이 100편, 1000편이 되어도 화면에는 테마 몇 개의 결론만 먼저 보이고, 근거는 테마를 열었을 때 핵심 3~5개만, 나머지는 접어 둔다.
  const ST_LABEL = { strengthened: "강화됨", superseded: "뒤집힘" };
  function monthDay(iso) {
    const m = String(iso || "").match(/^\d{4}-(\d{2})-(\d{2})/);
    return m ? `${Number(m[1])}월 ${Number(m[2])}일` : String(iso || "");
  }
  function themes() {
    return Array.isArray(DATA && DATA.insight_themes) ? DATA.insight_themes : [];
  }
  function evReads(e) {
    return (e.reads || []).map(findRead).filter(Boolean);
  }
  function evDate(e) {
    return evReads(e).reduce((m, r) => (r.date > m ? r.date : m), "");
  }
  function evSourceHtml(e) {
    const rs = evReads(e);
    const links = rs.map((r) => {
      const label = `${esc(srcShort(r.source))} ${esc(shortDot(r.date))}`;
      return r.id && r.ko_full ? `<a href="#/r/${esc(encodeURIComponent(r.id))}">${label}</a>` : `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });
    return links.join(", ");
  }
  function evItemHtml(e, th, opts) {
    const st = e.status === "strengthened" ? `<span class="ev-st">강화됨 · 글 ${(e.reads || []).length}편이 같은 방향</span>` : "";
    let sup = "";
    if (e.status === "superseded") {
      const to = (th.evidence || []).find((x) => x.id === e.superseded_by);
      sup = `<p class="ev-sup"><span class="ev-st">뒤집힘</span> ${e.note ? escK(e.note) + " " : ""}${to ? `지금은 이렇게 봐요. ${escK(to.text)}` : ""}</p>`;
    }
    const themeTag = opts && opts.withTheme ? `<a class="ev-th" href="#/i/${esc(encodeURIComponent(th.id))}">${esc(th.title)}</a> · ` : "";
    return `<li class="ev${e.status === "superseded" ? " is-super" : ""}"><p class="ev-text">${escK(e.text)}</p>${sup}<p class="ev-src">${themeTag}${evSourceHtml(e)}${st ? " · " + st : ""}</p></li>`;
  }
  function themeLast(th) {
    return th.view_updated || evDateMax(th);
  }
  function evDateMax(th) {
    return (th.evidence || []).reduce((m, e) => (evDate(e) > m ? evDate(e) : m), "");
  }
  // 최근 7일에 '결론이 바뀐' 기록
  function weekChangesHtml() {
    const today = todayKst();
    const from = new Date(Date.parse(today + "T00:00:00Z") - 6 * 86400000).toISOString().slice(0, 10);
    const rows = [];
    themes().forEach((th) => (th.changes || []).forEach((c) => c.date >= from && c.date <= today && rows.push({ th, c })));
    rows.sort((a, b) => (a.c.date < b.c.date ? 1 : a.c.date > b.c.date ? -1 : 0));
    if (!rows.length) return "";
    const li = (r) => `<li><span class="wk-d">${esc(shortDot(r.c.date))}</span><a class="wk-t" href="#/i/${esc(encodeURIComponent(r.th.id))}">${esc(r.th.title)}</a><span class="wk-x">${escK(r.c.text)}</span></li>`;
    const head = rows.slice(0, 3), rest = rows.slice(3);
    return `<section class="wk"><h3 class="wk-h">이번 주 바뀐 생각</h3><ul>${head.map(li).join("")}</ul>${rest.length ? `<details class="wk-more"><summary>${rest.length}개 더 보기</summary><ul>${rest.map(li).join("")}</ul></details>` : ""}</section>`;
  }
  // 검색: 근거 문장·출처 글 제목·테마 결론을 훑는다
  function insightSearchHtml(q) {
    const hits = [];
    themes().forEach((th) =>
      (th.evidence || []).forEach((e) => {
        const hay = (e.text + " " + (e.note || "") + " " + th.title + " " + th.view + " " + evReads(e).map((r) => `${r.title} ${r.title_ko || ""} ${r.source || ""}`).join(" ")).toLowerCase();
        if (hay.includes(q)) hits.push({ th, e });
      })
    );
    const shown = ui.query.trim();
    if (!hits.length) return `<p class="empty">‘${esc(shown)}’에 맞는 통찰이 없어요.</p>`;
    return `<p class="reads-sub">‘${esc(shown)}’ 근거 ${hits.length}개</p><ul class="ev-list">${hits.map((h) => evItemHtml(h.e, h.th, { withTheme: true })).join("")}</ul>`;
  }
  function insightThemesHtml() {
    const q = ui.query.trim().toLowerCase();
    if (q) return insightSearchHtml(q);
    const ths = themes();
    const placed = new Set();
    ths.forEach((th) => (th.evidence || []).forEach((e) => (e.reads || []).forEach((r) => placed.add(r))));
    const loose = allReads().filter((x) => x.ko_full && x.id && !placed.has(x.id));
    const totalEv = ths.reduce((s, th) => s + (th.evidence || []).length, 0);
    if (!ths.length)
      return `<p class="empty">아직 정리된 테마가 없어요.</p>`;
    return `${weekChangesHtml()}
      <p class="reads-sub">읽은 글 ${allReads().length}편에서 남은 근거 ${totalEv}개를 테마 ${ths.length}개로 묶었어요. 테마마다 ‘지금까지의 결론’이 맨 위에 있어요.</p>
      <ul class="th-list">${ths
        .slice()
        .sort((a, b) => (themeLast(a) < themeLast(b) ? 1 : themeLast(a) > themeLast(b) ? -1 : 0))
        .map(
          (th) => `<li class="th"><a href="#/i/${esc(encodeURIComponent(th.id))}"><h4 class="th-title">${esc(th.title)}</h4><p class="th-one">${escK(th.one_line)}</p><p class="th-meta">근거 ${(th.evidence || []).length}개 · ${esc(shortDot(themeLast(th)))} 갱신</p></a></li>`
        )
        .join("")}</ul>
      ${loose.length ? `<p class="reads-sub loose">아직 테마에 넣지 못한 글 ${loose.length}편: ${loose.map((x) => `<a href="#/r/${esc(encodeURIComponent(x.id))}">${escK(x.title_ko || x.title)}</a>`).join(" · ")}</p>` : ""}`;
  }
  // 테마 한 편(#/i/<id>)
  function themeDetailHtml(th) {
    if (!th) return `<p class="empty">테마를 찾을 수 없어요.</p><a class="back" href="#/t/reads">← 쌓인 통찰</a>`;
    const evs = th.evidence || [];
    const keys = evs.filter((e) => e.key && e.status !== "superseded");
    const more = evs.filter((e) => !(e.key && e.status !== "superseded")).sort((a, b) => (a.status === "superseded") - (b.status === "superseded") || (evDate(a) < evDate(b) ? 1 : -1));
    const changes = (th.changes || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    return `<a class="back" href="#/t/reads">← 쌓인 통찰</a>
      <article class="read-detail theme-detail">
        <p class="rd-kicker">쌓인 통찰 · 테마</p>
        <h2 class="rd-title">${esc(th.title)}</h2>
        <p class="th-viewlabel">지금까지의 결론 · ${esc(monthDay(th.view_updated))} 고침</p>
        <p class="th-view">${escK(th.view)}</p>
        <h3 class="th-h">핵심 근거</h3>
        <ul class="ev-list">${keys.map((e) => evItemHtml(e, th)).join("")}</ul>
        ${more.length ? `<details class="ev-more"><summary>근거 더 보기 (${more.length})</summary><ul class="ev-list">${more.map((e) => evItemHtml(e, th)).join("")}</ul></details>` : ""}
        ${changes.length ? `<footer class="rd-foot"><p class="rd-label">결론이 바뀐 기록</p>${changes.map((c) => `<p class="th-chg"><span>${esc(shortDot(c.date))}</span> ${escK(c.text)}</p>`).join("")}</footer>` : ""}
      </article>`;
  }

  function readsTabHtml() {
    const base = allReads();
    const topics = ["전체"];
    READ_TOPICS.forEach((t) => base.some((x) => x.topic === t) && topics.push(t));
    base.forEach((x) => x.topic && !topics.includes(x.topic) && topics.push(x.topic));
    if (!topics.includes(ui.tag)) ui.tag = "전체";
    const kinds = ["전체"];
    READ_KINDS.forEach((k) => base.some((x) => x.kind === k) && kinds.push(k));
    if (!kinds.includes(ui.kind)) ui.kind = "전체";
    let list = base;
    if (ui.tag !== "전체") list = list.filter((x) => x.topic === ui.tag);
    if (ui.kind !== "전체") list = list.filter((x) => x.kind === ui.kind);
    const q = ui.query.trim().toLowerCase();
    if (q) list = list.filter((x) => JSON.stringify(x).toLowerCase().includes(q));
    const days = [];
    list.forEach((x) => !days.includes(x.date) && days.push(x.date));
    days.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    const today = todayKst();
    const view = ui.rview === "insights" ? "insights" : "list";
    const body =
      view === "insights"
        ? insightThemesHtml()
        : `${days
            .map((day) => {
              const items = list.filter((x) => x.date === day);
              return `<section class="reads-group"><h3 class="reads-date">${escK(shortDot(day))} ${weekdayOf(day)}${day === today ? " · 오늘" : ""}</h3><ul class="reads">${items.map(readCardHtml).join("")}</ul></section>`;
            })
            .join("")}
      ${days.length ? "" : `<p class="empty">읽을거리가 없습니다.</p>`}`;
    return `
      <p class="reads-intro">뉴스 기사 말고, 흐름을 읽게 해 주는 글만 골라 둬요. 영어 글은 한국어 해설로 읽을 수 있어요. 투자 조언이 아니에요.</p>
      <div class="seg" role="tablist"><a href="javascript:void 0" data-rview="list" class="${view === "list" ? "on" : ""}">글 목록</a><a href="javascript:void 0" data-rview="insights" class="${view === "insights" ? "on" : ""}">쌓인 통찰</a></div>
      <input class="search" id="search" type="search" placeholder="${view === "insights" ? "통찰 검색 (예: 칩, 계약, 수출)" : "검색"}" value="${esc(ui.query)}" autocomplete="off" />
      ${view === "list" && topics.length > 2 ? `<div class="tags">${topics.map((t) => `<a href="javascript:void 0" data-tag="${esc(t)}" class="${t === ui.tag ? "on" : ""}">${t === "전체" ? "전체" : escK(t)}</a> `).join("")}</div>` : ""}
      ${view === "list" && kinds.length > 2 ? `<div class="tags kinds">${kinds.map((k) => `<a href="javascript:void 0" data-kind="${escK(k)}" class="${k === ui.kind ? "on" : ""}">${k === "전체" ? "모든 종류" : escK(k)}</a> `).join("")}</div>` : ""}
      ${body}`;
  }

  // ---------- 목록 ----------
  function tabEntries(tab) {
    return ENTRIES.filter((e) => e.kind === tab);
  }

  function hashTagsFor(tab, list) {
    const tags = [];
    list.forEach((e) => (e.tags || []).forEach((t) => !tags.includes(t) && !HIDDEN_TAGS.includes(t) && tags.push(t)));
    const order = ["IREN", "NBIS", "CoreWeave", "TSLA", "PLTR", "매크로", "공부", "일정", "판단일지", "관찰목록", "시나리오"];
    tags.sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return ["전체", ...tags];
  }

  function listHtml(tab) {
    if (tab === "goal") return goalTabHtml();
    if (tab === "reads") return readsTabHtml();
    const base = tabEntries(tab);
    const tags = hashTagsFor(tab, base);
    if (!tags.includes(ui.tag)) ui.tag = "전체";
    let list = base;
    if (ui.tag !== "전체") list = list.filter((e) => (e.tags || []).includes(ui.tag));
    const q = ui.query.trim().toLowerCase();
    if (q) list = list.filter((e) => entryText(e).includes(q));
    list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    return `
      <input class="search" id="search" type="search" placeholder="검색" value="${esc(ui.query)}" autocomplete="off" />
      ${
        tags.length > 2
          ? `<div class="tags">${tags
              .map((t) => `<a href="javascript:void 0" data-tag="${esc(t)}" class="${t === ui.tag ? "on" : ""}">${t === "전체" ? "전체" : "#" + esc(t)}</a> `)
              .join("")}</div>`
          : ""
      }
      <ul class="list">
        ${list
          .map((e) => {
            return `<li><a class="row" href="#/p/${encodeURIComponent(e.id)}">
              <div class="row-main">
                <div class="row-title">${esc(e.title)}</div>
                <div class="row-meta">${esc(listMeta(e))}</div>
              </div>
            </a></li>`;
          })
          .join("")}
      </ul>
      ${list.length ? "" : `<p class="empty">글이 없습니다.</p>`}`;
  }

  // ---------- 본문 ----------
  function sectionsHtml(e) {
    if (e.paras && e.paras.length) {
      return `<ol class="paras">${e.paras.map((t) => `<li><p class="p-text">${esc(t)}</p></li>`).join("")}</ol>`;
    }
    const blocks = [];
    (e.sections || []).forEach((s) => blocks.push(s));
    if (e.terms) blocks.push({ heading: "용어", terms: e.terms });
    if (e.items) blocks.push({ heading: "일정", calendar: e.items });
    return `<ol class="paras">${blocks
      .map((s) => {
        let inner = "";
        if (s.heading) inner += `<div class="p-head">${esc(s.heading)}</div>`;
        if (s.text) inner += `<p class="p-text">${esc(s.text)}</p>`;
        if (s.items) inner += `<ul class="items">${s.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
        if (s.terms)
          inner += `<dl class="terms">${s.terms
            .map(
              (t) => `<dt>${esc(t.term)}</dt><dd>${esc(t.meaning)}<br /><span class="why">왜 중요한가: ${esc(t.why)}</span><span class="src">추가 ${esc(t.added)} · 출처: ${esc(t.source)}</span></dd>`
            )
            .join("")}</dl>`;
        if (s.calendar)
          inner += `<table class="plain"><thead><tr><th>날짜</th><th>일정</th><th>보는 이유</th></tr></thead><tbody>${s.calendar
            .map((c) => `<tr><td class="nowrap">${esc(c.when)}</td><td>${esc(c.what)}</td><td>${esc(c.why)}</td></tr>`)
            .join("")}</tbody></table>`;
        return `<li>${inner}</li>`;
      })
      .join("")}</ol>`;
  }

  // ---------- 복기 노트 (판단 일지 / 관찰 목록 / 시나리오) ----------
  function linksHtml(links) {
    if (!links || !links.length) return "";
    return ` <span class="lk">${links
      .map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`)
      .join(" · ")}</span>`;
  }
  function kv(label, value, links) {
    if (!value && !(links && links.length)) return "";
    return `<p class="kv"><span class="k">${esc(label)}</span><span class="val">${esc(value || "")}${linksHtml(links)}</span></p>`;
  }
  function reviewHtml(e) {
    if (e.journal) {
      const j = e.journal;
      const cnt = { "맞음": 0, "틀림": 0, "진행중": 0 };
      j.forEach((x) => { if (cnt[x.result] !== undefined) cnt[x.result] += 1; });
      const summary = `채점 요약: 판단 ${j.length}건 가운데 맞음 ${cnt["맞음"]}건, 틀림 ${cnt["틀림"]}건, 진행중 ${cnt["진행중"]}건입니다.`;
      return `<ol class="paras">
        ${(e.paras || []).map((t) => `<li><p class="p-text">${esc(t)}</p></li>`).join("")}
        <li><p class="p-text"><strong>${esc(summary)}</strong></p></li>
        ${j
          .map(
            (x) => `<li>
              <div class="p-head">${esc(dot(x.date))} · ${esc(x.subject)}</div>
              ${kv("판단", x.judgment)}
              ${kv("근거", x.basis)}
              ${kv("확인 시점", x.check)}
              ${kv("결과", `${x.result}${x.outcome ? " — " + x.outcome : ""}`, x.links)}
            </li>`
          )
          .join("")}
      </ol>`;
    }
    if (e.watchlist) {
      return `<ol class="paras">
        ${(e.paras || []).map((t) => `<li><p class="p-text">${esc(t)}</p></li>`).join("")}
        ${e.watchlist
          .map(
            (x) => `<li>
              <div class="p-head">${esc(x.condition)}</div>
              ${kv("최신 수치", x.latest, x.links)}
              ${kv("조건 도달", x.reached)}
            </li>`
          )
          .join("")}
      </ol>`;
    }
    if (e.scenarios) {
      return `<ol class="paras">
        ${(e.paras || []).map((t) => `<li><p class="p-text">${esc(t)}</p></li>`).join("")}
        ${e.scenarios
          .map(
            (x) => `<li>
              <div class="p-head">${esc(x.event)}${x.when ? ` <span class="when">${esc(x.when)}</span>` : ""}</div>
              ${kv("기존 논지", x.thesis)}
              ${kv("실제 결과", x.result)}
              ${kv("좋은 경우", x.good)}
              ${kv("보통 경우", x.base)}
              ${kv("나쁜 경우", x.bad)}
              ${x.source ? `<p class="kv src">${esc(x.source)}${linksHtml(x.links)}</p>` : linksHtml(x.links)}
            </li>`
          )
          .join("")}
      </ol>`;
    }
    return null;
  }

  function postHtml(e, route) {
    const backTab = tabHref(TAB_IDS.includes(e.kind) ? e.kind : "morning");
    const versions = (e.versions || []).slice().sort((a, b) => {
      const da = String(a.date || "");
      const db = String(b.date || "");
      if (da < db) return 1;
      if (da > db) return -1;
      return (Number(b.v) || 0) - (Number(a.v) || 0);
    });
    const related = (e.related || []).map(findEntry).filter(Boolean);
    return `
      <a class="back" href="${backTab}">← 목록</a>
      <article>
        <h2 class="post-title">${esc(e.title)}</h2>
        <div class="post-meta"><span>${esc(postMeta(e))}</span>${(e.tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join("")}</div>
        <div class="post-body">
          ${e.goals ? `<div class="g-intro">${(e.paras || []).map((t) => `<p>${esc(t)}</p>`).join("")}</div>${goalListsHtml(e.goals)}` : reviewHtml(e) || sectionsHtml(e)}
          ${e.sources && e.sources.length ? `<p class="src">출처: ${e.sources.map(esc).join(" / ")}</p>` : ""}
        </div>
      </article>
      ${e.kind === "morning" ? readsForDayHtml(e.date) : ""}
      ${
        versions.length
          ? `<section class="section"><h3>수정 기록</h3><ul class="history">${versions
              .map(
                (v) => `<li><span class="d">${esc(shortDot(v.date))}</span><span class="c">${esc(v.change)}${v.by ? ` <span class="by">(${esc(v.by)})</span>` : ""}</span></li>`
              )
              .join("")}</ul></section>`
          : ""
      }
      ${
        related.length
          ? `<section class="section"><h3>같이 보면 좋은 글</h3><ul class="related">${related
              .map((r) => `<li><a href="#/p/${encodeURIComponent(r.id)}"><span class="k">${esc(kindLabel(r.kind))}</span><span class="t">${esc(r.title)}</span></a></li>`)
              .join("")}</ul></section>`
          : ""
      }`;
  }

  function render(keepFocus) {
    const route = parseRoute();
    const entry = route.view === "post" ? findEntry(route.id) : null;
    renderTop(route, entry);
    document.body.classList.toggle("paper", route.view === "read" || route.view === "theme" || (route.view === "list" && route.tab === "reads"));
    const main = $("#main");
    if (route.view === "read") {
      const rd = findRead(route.id);
      main.innerHTML = readDetailHtml(rd);
      if (rd) { markRead(rd.id); document.title = `${rd.title_ko || rd.title} - ${(DATA.meta && DATA.meta.title) || "누적형 투자 게시판"}`; }
    } else if (route.view === "theme") {
      const th = themes().find((t) => t.id === route.id);
      main.innerHTML = themeDetailHtml(th);
      if (th) document.title = `${th.title} - ${(DATA.meta && DATA.meta.title) || "누적형 투자 게시판"}`;
    } else if (route.view === "post") {
      main.innerHTML = entry ? postHtml(entry, route) : `<p class="empty">글을 찾을 수 없습니다.</p><a class="back" href="#/">← 목록</a>`;
    } else {
      main.innerHTML = listHtml(route.tab);
    }
    if (swipeDir) {
      main.classList.remove("slide-from-right", "slide-from-left");
      void main.offsetWidth;
      main.classList.add(swipeDir > 0 ? "slide-from-right" : "slide-from-left");
      swipeDir = 0;
    }
    const m = DATA.meta || {};
    const base = m.title || "누적형 투자 게시판";
    if (route.view !== "read" && route.view !== "theme") document.title = entry ? `${entry.title} - ${base}` : base;
    if (keepFocus) {
      const s = $("#search");
      if (s) { s.focus(); const n = s.value.length; try { s.setSelectionRange(n, n); } catch (_) {} }
    } else {
      window.scrollTo(0, 0);
    }
  }

  // ---------- 시작 ----------
  async function init() {
    initSwipe();
    // 링크를 가로로 끌다가 링크 끌어놓기(드래그)로 넘어가 화면이 사라지는 일을 막는다
    document.addEventListener("dragstart", (e) => { if (e.target && e.target.closest && e.target.closest("a")) e.preventDefault(); });
    document.addEventListener("click", (e) => {
      const gb = e.target.closest("[data-gl]");
      if (gb) {
        const note = gb.nextElementSibling;
        if (note && note.classList.contains("gl-note")) {
          const open = note.hasAttribute("hidden");
          if (open) note.removeAttribute("hidden"); else note.setAttribute("hidden", "");
          gb.setAttribute("aria-expanded", String(open));
        }
        return;
      }
      const t = e.target.closest("[data-tag]");
      if (t) {
        ui.tag = t.dataset.tag;
        render();
        return;
      }
      const k = e.target.closest("[data-kind]");
      if (k) {
        ui.kind = k.dataset.kind;
        render();
        return;
      }
      const v = e.target.closest("[data-rview]");
      if (v) {
        ui.rview = v.dataset.rview;
        render();
      }
    });
    document.addEventListener("input", (e) => {
      if (e.target.id === "search") {
        ui.query = e.target.value;
        render(true);
      }
    });
    window.addEventListener("hashchange", () => {
      if (!DATA) return;
      ui.tag = "전체";
      ui.kind = "전체";
      render();
    });

    try {
      const res = await fetch("./data.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("data.json " + res.status);
      DATA = await res.json();
    } catch (err) {
      $("#main").innerHTML = `<p class="empty">데이터를 불러오지 못했습니다. ${esc(err.message)}</p>`;
      return;
    }
    ENTRIES = buildEntries(DATA);
    render();

    if ("serviceWorker" in navigator) {
      // 새 버전 배포 시 설치된 앱도 자동으로 새로고침(한 번만)
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloaded) return; reloaded = true; location.reload();
      });
      const reg = () => navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((r) => {
        r.update().catch(() => {});
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") r.update().catch(() => {});
        });
      }).catch(() => {});
      if (document.readyState === "complete") reg();
      else window.addEventListener("load", reg);
    }
  }

  init();
})();

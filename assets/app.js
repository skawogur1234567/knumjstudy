const root = document.querySelector("#content");
const page = document.body.dataset.page;
const labels = { present: "출석", absent: "결석", excused: "공결" };
const dates = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "UTC" });
const percent = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 1 });

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function link(label, href, className) {
  const node = element("a", label, className);
  node.href = href;
  return node;
}

function date(value) {
  return dates.format(new Date(value + "T00:00:00Z"));
}

async function load(name) {
  const response = await fetch(`./data/${name}.json`, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Data request failed: ${response.status}`);
  return response.json();
}

function renderNotices(notices) {
  const ordered = [...notices].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.date.localeCompare(a.date));
  const items = page === "index" ? ordered.slice(0, 3) : ordered;
  if (!items.length) {
    root.append(element("p", "등록된 공지가 없습니다.", "empty"));
    return;
  }

  const stack = element("div", undefined, "stack");
  for (const item of items) {
    const entry = element("details");
    entry.id = item.id;
    const summary = element("summary");
    if (item.pinned) summary.append(element("span", "중요", "pill"));
    const time = element("time", date(item.date), "meta");
    time.dateTime = item.date;
    summary.append(element("strong", item.title), " ", time);
    entry.append(summary, element("p", item.body, "detail"));
    stack.append(entry);
  }
  root.append(stack);
}

function rate(present, counted) {
  return counted ? percent.format(present / counted) : "—";
}

function table(headings, rows, title) {
  const wrapper = element("div", undefined, "table-wrap");
  const grid = element("table");
  grid.setAttribute("aria-label", title);
  const head = grid.createTHead().insertRow();
  for (const heading of headings) {
    const cell = element("th", heading);
    cell.scope = "col";
    head.append(cell);
  }
  const body = grid.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const value of row) line.insertCell().append(value);
  }
  wrapper.append(grid);
  return wrapper;
}

function renderAttendance({ demo, members, sessions }) {
  const ordered = [...sessions].sort((a, b) => b.date.localeCompare(a.date));
  if (demo) root.append(element("p", "아래 출석부는 가상의 멤버와 기록으로 구성된 예시입니다.", "helper"));
  const totals = members.map(member => {
    const records = ordered.map(session => session.records[member.id]?.status);
    return {
      member,
      present: records.filter(status => status === "present").length,
      absent: records.filter(status => status === "absent").length,
      excused: records.filter(status => status === "excused").length
    };
  });
  const present = totals.reduce((sum, entry) => sum + entry.present, 0);
  const absent = totals.reduce((sum, entry) => sum + entry.absent, 0);
  const metrics = element("div", undefined, "metrics");
  for (const [label, value] of [["등록 회차", ordered.length], ["등록 멤버", members.length], ["전체 출석률", rate(present, present + absent)]]) {
    const card = element("div", undefined, "metric");
    card.append(element("span", label, "meta"), element("strong", value));
    metrics.append(card);
  }

  const cumulative = element("section", undefined, "panel");
  cumulative.append(element("h2", "멤버별 누적 출석률"),
    element("p", "출석률은 출석 ÷ (출석 + 결석)으로 계산합니다. 공결과 미기록은 집계에서 제외합니다.", "helper"));
  cumulative.append(members.length ? table(["멤버", "출석", "결석", "공결", "누적 출석률"],
    totals.map(({ member, present, absent, excused }) => [
      member.name, String(present), String(absent), String(excused), rate(present, present + absent)
    ]), "멤버별 누적 출석률") : element("p", "등록된 멤버가 없습니다.", "empty"));

  const history = element("section", undefined, "panel");
  history.append(element("h2", "회차별 출석 기록"));
  if (ordered.length) {
    const controls = element("div", undefined, "controls");
    const label = element("label", "회차 선택");
    const select = element("select");
    for (const session of ordered) select.append(element("option", `${date(session.date)} · ${session.title}`));
    label.append(select);
    controls.append(label);
    const records = element("div");
    records.setAttribute("aria-live", "polite");
    function showSession() {
      const session = ordered[select.selectedIndex];
      records.replaceChildren(members.length ? table(["멤버", "상태", "결석·공결 사유"], members.map(member => {
        const record = session.records[member.id];
        const status = record?.status;
        const reason = status === "absent" || status === "excused" ? record.reason || "—" : "—";
        return [member.name, element("span", labels[status] ?? "미기록", `pill ${labels[status] ? status : ""}`), reason];
      }), "선택한 회차의 출석 기록") : element("p", "등록된 멤버가 없습니다.", "empty"));
    }
    select.addEventListener("change", showSession);
    showSession();
    history.append(controls, records);
  } else {
    history.append(element("p", "등록된 출석 기록이 없습니다.", "empty"));
  }
  root.append(metrics, cumulative, history);
}

function resourcePath(path) {
  const segments = path.split("/");
  if (segments.shift() !== "files" || !segments.length || segments.some(part => !part || part === "." || part === ".." || part.includes("\\"))) return null;
  return "./files/" + segments.map(encodeURIComponent).join("/");
}

async function loadResources() {
  const metadata = await load("resources");
  let paths;
  try {
    paths = await load("resource-files");
  } catch {
    // A plain local preview serves the unprocessed Jekyll template.
    return metadata;
  }

  const byPath = new Map(metadata.map(item => [item.file, item]));
  return paths.map(file => {
    const name = file.split("/").at(-1);
    const dot = name.lastIndexOf(".");
    return byPath.get(file) ?? {
      file,
      title: dot > 0 ? name.slice(0, dot) : name,
      category: dot > 0 ? name.slice(dot + 1).toUpperCase() : "파일"
    };
  });
}

function renderResources(items) {
  const ordered = [...items].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title, "ko"));
  if (!ordered.length) {
    root.append(element("p", "등록된 자료가 없습니다.", "empty"));
    return;
  }
  const controls = element("div", undefined, "controls");
  const label = element("label", "자료 검색");
  const search = element("input");
  search.type = "search";
  search.placeholder = "제목, 설명 또는 분류";
  label.append(search);
  controls.append(label);
  const stack = element("div", undefined, "stack");
  stack.setAttribute("aria-live", "polite");
  function showResources() {
    const query = search.value.trim().toLocaleLowerCase("ko-KR");
    const visible = ordered.filter(item => [item.title, item.description, item.category].join(" ").toLocaleLowerCase("ko-KR").includes(query));
    stack.replaceChildren();
    if (!visible.length) stack.append(element("p", "검색 조건에 맞는 자료가 없습니다.", "empty"));
    for (const item of visible) {
      const row = element("article", undefined, "resource");
      const copy = element("div");
      copy.append(element("p", (item.date ? `${item.category} · ${date(item.date)}` : item.category), "meta"), element("strong", item.title),
        element("p", item.description, "helper"));
      row.append(copy);
      const path = resourcePath(item.file);
      if (path) {
        const download = link("다운로드 ↓", path, "button");
        download.download = "";
        download.setAttribute("aria-label", `${item.title} 다운로드`);
        row.append(download);
      }
      stack.append(row);
    }
  }
  search.addEventListener("input", showResources);
  showResources();
  root.append(controls, stack);
}

async function loadSchedule() {
  const sessions = await load("schedule");
  let paths;
  try {
    paths = await load("schedule-records");
  } catch {
    // Plain local previews do not process the Jekyll index.
    return sessions;
  }

  const records = new Map();
  for (const path of paths) {
    const match = /^records\/(\d{4}-\d{2}-\d{2})\.(txt|md)$/i.exec(path);
    if (!match) continue;
    const day = match[1];
    const calendarDate = new Date(day + "T00:00:00Z");
    if (Number.isNaN(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== day) continue;
    if (!records.has(day) || match[2].toLowerCase() === "txt") records.set(day, path);
  }

  const merged = sessions.map(session => {
    const recordFile = records.get(session.date);
    if (!recordFile) return session;
    records.delete(session.date);
    return { ...session, recordFile };
  });
  for (const [date, recordFile] of records) merged.push({ date, title: "스터디 기록", recordFile });
  return merged;
}

function appendRecordFile(card, content, file) {
  const body = element("p", "기록을 불러오는 중입니다.", "schedule-record");
  content.append(element("h3", "스터디 기록"), body);
  async function showRecord() {
    if (!card.open) return;
    card.removeEventListener("toggle", showRecord);
    try {
      const response = await fetch("./" + file, { cache: "no-cache" });
      if (!response.ok) throw new Error(`Record request failed: ${response.status}`);
      let text = (await response.text()).trim();
      if (/\.md$/i.test(file)) {
        text = text.replace(/^#{1,6}[ \t]+/gm, "").replace(/^(?:-|\*)[ \t]+/gm, "• ");
      }
      body.textContent = text || "작성된 기록이 없습니다.";
    } catch (error) {
      console.warn(error);
      body.textContent = "기록을 불러오지 못했습니다.";
    }
  }
  card.addEventListener("toggle", showRecord);
}

function appendScheduleList(container, heading, items, ordered = false) {
  if (!items?.length) return;
  const list = element(ordered ? "ol" : "ul");
  for (const item of items) list.append(element("li", item));
  container.append(element("h3", heading), list);
}

function scheduleCard(session, past, next) {
  const card = element("details", undefined, "schedule-card");
  card.open = next;
  const summary = element("summary");
  if (next) summary.append(element("span", "다음 모임", "pill"), " ");
  const title = element("strong", session.title);
  const when = element("time", [date(session.date), session.time].filter(Boolean).join(" "), "meta");
  when.dateTime = session.date;
  summary.append(title, " ", when);
  card.append(summary);

  const content = element("div", undefined, "schedule-body");
  if (session.location) content.append(element("p", session.location, "helper"));
  appendScheduleList(content, "발표 순서", session.presentations, true);
  appendScheduleList(content, "토론 주제", session.topics);
  appendScheduleList(content, "준비할 것", session.preparation);
  if (past) appendScheduleList(content, "진행 내용", session.recap);
  if (session.recordFile) appendRecordFile(card, content, session.recordFile);

  const materials = element("ul", undefined, "schedule-links");
  for (const item of session.resources ?? []) {
    const href = resourcePath(item.file);
    if (!href) continue;
    const li = element("li");
    li.append(link(item.title, href));
    materials.append(li);
  }
  if (materials.childElementCount) content.append(element("h3", "관련 자료"), materials);
  if (!content.childElementCount) content.append(element("p",
    past ? "등록된 진행 내용이 없습니다." : "세부 일정이 등록되면 여기에 표시됩니다.", "helper"));
  card.append(content);
  return card;
}

function renderSchedule(sessions) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", dateStyle: "short" }).format(new Date());
  const upcoming = [];
  const past = [];
  const ordered = [...sessions].sort((a, b) =>
    a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
  for (const session of ordered) {
    if (session.date < today || session.recap?.length || session.recordFile) past.unshift(session);
    else upcoming.push(session);
  }

  for (const [heading, entries, isPast, empty] of [
    ["예정 일정", upcoming, false, "등록된 예정 일정이 없습니다."],
    ["지난 스터디", past, true, "등록된 지난 스터디가 없습니다."]
  ]) {
    const section = element("section", undefined, "schedule-section");
    const title = element("h2", heading);
    const stack = element("div", undefined, "stack");
    for (const [index, session] of entries.entries()) {
      stack.append(scheduleCard(session, isPast, !isPast && index === 0));
    }
    if (!entries.length) stack.append(element("p", empty, "empty"));
    section.append(title, stack);
    root.append(section);
  }
}

const source = {
  index: ["notices", renderNotices],
  notices: ["notices", renderNotices],
  attendance: ["attendance", renderAttendance],
  schedule: [loadSchedule, renderSchedule],
  resources: [loadResources, renderResources]
};

try {
  const [dataset, render] = source[page];
  const data = await (typeof dataset === "function" ? dataset() : load(dataset));
  root.replaceChildren();
  render(data);
} catch (error) {
  console.error(error);
  const message = element("p", "데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", "empty");
  message.setAttribute("role", "alert");
  root.replaceChildren(message);
} finally {
  root.setAttribute("aria-busy", "false");
}

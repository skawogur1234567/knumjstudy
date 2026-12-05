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

async function contentFiles() {
  try {
    return await load("content-files");
  } catch {
    // Live Preview serves the index template without a Jekyll build.
    return [];
  }
}

async function readContent(file) {
  const href = "./" + file.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(href, { cache: "no-cache" });
  if (!response.ok) throw new Error(`File request failed: ${response.status}`);
  return (await response.text()).trim();
}

function validDay(day) {
  const value = new Date(day + "T00:00:00Z");
  return !Number.isNaN(value.getTime()) && value.toISOString().slice(0, 10) === day;
}

async function loadNotices() {
  const [existing, paths] = await Promise.all([load("notices"), contentFiles()]);
  if (page === "index" && paths.includes("home.txt")) {
    const [heading, ...intro] = (await readContent("home.txt")).split(/\r?\n/);
    if (heading) document.querySelector(".hero-home h1").textContent = heading;
    if (intro.join("\n").trim()) document.querySelector(".hero-home h1 + p").textContent = intro.join("\n").trim();
  }

  const files = paths.filter(file => /^notices\/[^/]+\.txt$/i.test(file));
  const notices = await Promise.allSettled(files.map(async file => {
    const name = file.slice("notices/".length, -4);
    const prefix = /^(\d{4}-\d{2}-\d{2})(?:[-_].+)?$/.exec(name);
    const text = await readContent(file);
    if (!prefix || !validDay(prefix[1])) return { id: file, title: name, body: text };

    const [heading, ...body] = text.split(/\r?\n/);
    return { id: file, date: prefix[1], title: heading || name, body: body.join("\n").trim() };
  }));
  return [...notices.flatMap(result => {
    if (result.status === "fulfilled") return [result.value];
    console.warn(result.reason);
    return [];
  }), ...existing];
}

async function loadAttendance() {
  const [existing, paths] = await Promise.all([load("attendance"), contentFiles()]);
  const statuses = new Map([["출석", "present"], ["결석", "absent"], ["공결", "excused"]]);
  const files = paths.filter(file => /^attendance\/\d{4}-\d{2}-\d{2}\.txt$/i.test(file));
  const loaded = await Promise.all(files.map(async file => {
    const day = file.slice(11, 21);
    if (!validDay(day)) return null;
    const [title, ...lines] = (await readContent(file)).split(/\r?\n/);
    const entries = new Map();
    for (const line of lines) {
      const [name, status, ...reason] = line.split("|").map(value => value.trim());
      if (name && statuses.has(status)) entries.set(name, { status: statuses.get(status), reason: reason.join(" | ") });
    }
    return entries.size ? { date: day, title: title.trim() || "스터디", entries } : null;
  }));
  const imported = loaded.filter(Boolean);
  if (!imported.length) return existing;

  // New real records replace the original example, while actual history stays available.
  const members = existing.demo ? [] : [...existing.members];
  const sessions = existing.demo ? [] : [...existing.sessions];
  const ids = new Map(members.map(member => [member.name, member.id]));
  const usedIds = new Set(members.map(member => member.id));
  for (const session of imported) {
    const records = Object.create(null);
    for (const [name, record] of session.entries) {
      if (!ids.has(name)) {
        let id = "file:" + name;
        while (usedIds.has(id)) id += ":";
        usedIds.add(id);
        ids.set(name, id);
        members.push({ id, name });
      }
      records[ids.get(name)] = record;
    }
    const oldIndex = sessions.findIndex(item => item.date === session.date);
    const entry = { date: session.date, title: session.title, records };
    if (oldIndex < 0) sessions.push(entry);
    else sessions[oldIndex] = entry;
  }
  return { demo: false, members, sessions };
}

function renderNotices(notices) {
  const ordered = [...notices].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title, "ko"));
  const items = page === "index" ? ordered.slice(0, 3) : ordered;
  if (!items.length) {
    root.append(element("p", "등록된 공지가 없습니다.", "empty"));
    return;
  }

  const stack = element("div", undefined, "stack");
  for (const item of items) {
    const entry = element("details");
    entry.id = item.id;
    const summary = element("summary", undefined, "notice-summary");
    if (item.pinned) summary.append(element("span", "중요", "pill"));
    summary.append(element("strong", item.title));
    if (item.date) {
      const time = element("time", date(item.date), "meta");
      time.dateTime = item.date;
      summary.append(time);
    }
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

function resourcePath(path, folder = "files") {
  const segments = path.split("/");
  if (segments.shift() !== folder || !segments.length || segments.some(part => !part || part === "." || part === ".." || part.includes("\\"))) return null;
  return `./${folder}/` + segments.map(encodeURIComponent).join("/");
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

async function loadBriefings() {
  const paths = await contentFiles();
  return paths.filter(file => file.startsWith("briefings/")).flatMap(file => {
    const name = file.split("/").at(-1);
    const dot = name.lastIndexOf(".");
    if (dot <= 0 || /^readme\.md$/i.test(name)) return [];

    const stem = name.slice(0, dot);
    const prefix = /^(\d{4}-\d{2}-\d{2}|\d{6})[ _-]+(.+)$/.exec(stem);
    const stamp = prefix?.[1];
    const day = stamp?.length === 6
      ? `20${stamp.slice(0, 2)}-${stamp.slice(2, 4)}-${stamp.slice(4)}`
      : stamp;
    const dated = day && validDay(day);
    return [{
      file,
      title: dated ? prefix[2] : stem,
      category: name.slice(dot + 1).toUpperCase(),
      date: dated ? day : undefined
    }];
  });
}

function resourceGroup(file) {
  const [name, ...folders] = file.split("/").reverse();
  const prefix = /^(\d{6})(?=$|[_. \-]|PT|토론)/i.exec(name)?.[1];
  if (!prefix || !validDay(`20${prefix.slice(0, 2)}-${prefix.slice(2, 4)}-${prefix.slice(4)}`)) return null;
  const suffix = name.slice(6);
  const sections = folders.map(folder => folder.toLowerCase());
  const type = sections.includes("pt") || /(?:^|[_ .-])PT(?=$|[_ .-])/i.test(suffix)
    ? "PT 자료"
    : sections.includes("discussion") || suffix.includes("토론") ? "토론 자료" : "기타 자료";
  return { prefix, type };
}

function resourceRow(item, folder) {
  const row = element("article", undefined, "resource");
  const copy = element("div");
  const meta = [item.category, item.date ? date(item.date) : ""].filter(Boolean).join(" · ");
  copy.append(element("p", meta, "meta"), element("strong", item.title));
  if (item.description) copy.append(element("p", item.description, "helper"));
  row.append(copy);
  const path = resourcePath(item.file, folder);
  if (path) {
    const download = link("다운로드 ↓", path, "button");
    download.download = "";
    download.setAttribute("aria-label", `${item.title} 다운로드`);
    row.append(download);
  }
  return row;
}

function renderResources(items) {
  const briefings = page === "briefings";
  const ordered = [...items].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title, "ko"));
  if (!ordered.length) {
    root.append(element("p", briefings ? "등록된 보도자료가 없습니다." : "등록된 자료가 없습니다.", "empty"));
    return;
  }
  const controls = element("div", undefined, "controls");
  const label = element("label", "자료 검색");
  const search = element("input");
  search.type = "search";
  search.placeholder = briefings ? "날짜, 제목, 파일 형식" : "날짜, 제목, PT, 토론";
  label.append(search);
  controls.append(label);
  const stack = element("div", undefined, "stack");
  stack.setAttribute("aria-live", "polite");

  function showResources() {
    const query = search.value.trim().toLocaleLowerCase("ko-KR");
    const groups = new Map();
    const loose = [];
    for (const item of ordered) {
      const group = briefings ? null : resourceGroup(item.file);
      const terms = [item.title, item.description, item.category, item.file, group?.type].join(" ");
      if (!terms.toLocaleLowerCase("ko-KR").includes(query)) continue;
      if (!group) {
        loose.push(item);
        continue;
      }
      if (!groups.has(group.prefix)) groups.set(group.prefix, []);
      groups.get(group.prefix).push({ item, type: group.type });
    }

    stack.replaceChildren();
    for (const prefix of [...groups.keys()].sort().reverse()) {
      const entries = groups.get(prefix);
      const details = element("details", undefined, "resource-group");
      details.open = Boolean(query);
      const summary = element("summary");
      summary.append(element("strong", prefix), element("span", `자료 ${entries.length}개`, "meta"));
      details.append(summary);
      for (const type of ["PT 자료", "토론 자료", "기타 자료"]) {
        const matches = entries.filter(entry => entry.type === type);
        if (!matches.length) continue;
        const section = element("section", undefined, "stack resource-subgroup");
        section.append(element("h3", type));
        for (const { item } of matches) section.append(resourceRow(item));
        details.append(section);
      }
      stack.append(details);
    }
    for (const item of loose) stack.append(resourceRow(item, briefings ? "briefings" : "files"));
    if (!groups.size && !loose.length) stack.append(element("p", "검색 조건에 맞는 자료가 없습니다.", "empty"));
  }

  search.addEventListener("input", showResources);
  showResources();
  root.append(controls, stack);
}

async function loadSchedule() {
  const [sessions, paths] = await Promise.all([load("schedule"), contentFiles()]);
  const additions = new Map();
  for (const path of paths) {
    const match = /^(plans|records)\/(\d{4}-\d{2}-\d{2})\.(txt|md)$/i.exec(path);
    if (!match || !validDay(match[2])) continue;
    const [, folder, day, extension] = match;
    const key = folder.toLowerCase() === "plans" ? "planFile" : "recordFile";
    if (!additions.has(day)) additions.set(day, {});
    const files = additions.get(day);
    if (!files[key] || extension.toLowerCase() === "txt") files[key] = path;
  }

  const merged = sessions.map(session => {
    const files = additions.get(session.date);
    if (!files) return session;
    additions.delete(session.date);
    return { ...session, ...files };
  });
  for (const [date, files] of additions) {
    merged.push({ date, title: files.planFile ? "스터디 일정" : "스터디 기록", ...files });
  }
  return merged;
}

function appendRecordFile(card, content, file, heading) {
  const body = element("p", "기록을 불러오는 중입니다.", "schedule-record");
  content.append(element("h3", heading), body);
  async function showRecord() {
    if (!card.open) return;
    card.removeEventListener("toggle", showRecord);
    try {
      let text = await readContent(file);
      if (/\.md$/i.test(file)) {
        text = text.replace(/^#{1,6}[ \t]+/gm, "").replace(/^(?:-|\*)[ \t]+/gm, "• ");
      }
      body.textContent = text || "작성된 기록이 없습니다.";
    } catch (error) {
      console.warn(error);
      body.textContent = "기록을 불러오지 못했습니다.";
    }
  }
  if (card.open) showRecord();
  else card.addEventListener("toggle", showRecord);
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
  if (session.planFile) appendRecordFile(card, content, session.planFile, "모임 안내");
  if (session.recordFile) appendRecordFile(card, content, session.recordFile, "스터디 기록");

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
  index: [loadNotices, renderNotices],
  notices: [loadNotices, renderNotices],
  attendance: [loadAttendance, renderAttendance],
  schedule: [loadSchedule, renderSchedule],
  resources: [loadResources, renderResources],
  briefings: [loadBriefings, renderResources]
};

try {
  const [loadPage, render] = source[page];
  const data = await loadPage();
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

import {subjectNames, validate, buildSearch, fromDataCite, fromDaily, rankedPapers, reviewModel, paperUrl} from "./study-engine.js";

const byId = id => document.getElementById(id);
const form = byId("study-form");
const output = byId("review");
const status = byId("status");
const tools = byId("tools");
const parameters = new URLSearchParams(location.search);
let activeRequest;
let currentBrief = "";

function element(tag, text = "", classes = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    if (classes) node.className = classes;
    return node;
}

function link(url, title) {
    const node = element("a", title);
    node.href = url;
    return node;
}

function studyInput() {
    return validate({
        topic: byId("topic").value.trim(), subject: byId("subject").value,
        category: byId("category").value.trim(), days: Number(byId("days").value),
        exact: byId("exact").checked,
    });
}

async function json(url, signal) {
    const options = {signal: AbortSignal.any([signal, AbortSignal.timeout(22000)])};
    const response = await fetch(url, options);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
}

async function daily(signal) {
    const manifest = await json("data/papers.json", signal);
    const files = manifest.weeks?.slice(0, 3) ?? [];
    const pages = await Promise.allSettled(files.map(week => json(`data/weeks/${week.start}.json`, signal)));
    const successful = pages.filter(page => page.status === "fulfilled");
    return {
        records: successful.flatMap(page => page.value.map(fromDaily)),
        incomplete: successful.length !== files.length,
    };
}

async function indexed(input, now, recent, signal) {
    const result = await json(buildSearch(input, now, recent), signal);
    if (!Array.isArray(result.data)) throw new Error("Unexpected DataCite response");
    return {records: result.data.map(fromDataCite), capped: Number(result.meta?.total) > result.data.length};
}

function displayTitle(paper) {
    return paper.title.replace(/\s+/g, " ").trim();
}

function linksList(section, records) {
    const list = element("ul");
    for (const paper of records) {
        const item = element("li");
        item.append(link(paperUrl(paper), displayTitle(paper)), " · " + paper.date);
        list.append(item);
    }
    section.append(list);
}

function section(title, note) {
    const node = element("section");
    node.append(element("h2", title));
    if (note) node.append(element("p", note, "muted"));
    output.append(node);
    return node;
}

function render(model, scope) {
    output.append(element("p", scope, "notice"));
    if (!model.count) return;
    const topics = section("Recurring themes", "Themes are shared phrases in paper titles. Each is linked to papers in the sample.");
    if (model.groups.length) {
        const deck = element("div", "", "groups");
        for (const group of model.groups) {
            const card = element("article", "", "card");
            card.append(element("h3", group.label), element("small", `${group.members.length} papers in the sample`));
            linksList(card, group.members.slice(0, 3));
            deck.append(card);
        }
        topics.append(deck);
    } else {
        topics.append(element("p", "The selected results have too few repeated title phrases for a theme map."));
    }
    linksList(section("Newest matching papers"), model.recent);
    const evidence = section("Recent results and methods", "These entries link to the abstract evidence below.");
    for (const [title, items] of [["Reported results", model.results], ["Described methods", model.methods]]) {
        if (!items.length) continue;
        evidence.append(element("h3", title));
        const list = element("ul");
        for (const paper of items) {
            const row = element("li");
            row.append(link("#evidence-" + encodeURIComponent(paper.id), displayTitle(paper)));
            list.append(row);
        }
        evidence.append(list);
    }
    if (!model.results.length && !model.methods.length) evidence.append(element("p", "The sampled abstracts did not yield an explicit result or method statement."));
    const questions = section("Questions and limitations raised by authors", "The reading list shows the associated abstract evidence.");
    if (model.questions.length) linksList(questions, model.questions);
    else questions.append(element("p", "The sampled abstracts did not yield an explicit question or limitation."));
    const reading = section("Reading list and abstract evidence", "Follow a paper link for its hypotheses, proof details, and full abstract.");
    const list = element("ol", "", "papers");
    for (const paper of model.reading) {
        const li = element("li", "", "card");
        li.id = "evidence-" + paper.id;
        const title = element("h3");
        title.append(link(paperUrl(paper), displayTitle(paper)));
        li.append(title, element("small", [paper.date, paper.authors.slice(0, 5).join(", "), paper.categories.join(", ")].filter(Boolean).join(" · ")));
        li.append(element("small", paper.evidence.label, "pill"));
        if (paper.evidence.excerpt) li.append(element("blockquote", paper.evidence.excerpt));
        list.append(li);
    }
    reading.append(list);
}

function markdown(model, input, scope) {
    const clean = value => value.replace(/([\\\[\]_*])/g, "\\$1").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const cite = p => `[${clean(displayTitle(p))}](${paperUrl(p)}) · ${p.date}`;
    const lines = [
        `# Literature brief — ${clean(input.topic)}`,
        "",
        `Subject — ${subjectNames[input.subject]}${input.category ? " / " + input.category : ""}`,
        "",
        scope, "", "## Recurring themes", "",
        ...(model.groups.length ? model.groups.flatMap(group => [
            `### ${group.label}`, "",
            ...group.members.slice(0, 3).map(paper => "- " + cite(paper)), "",
        ]) : ["No recurring title phrase was identified.", ""]),
        "## Newest matching papers", "",
        ...model.recent.map(p => "- " + cite(p)),
        "", "## Recent results and methods", "",
        ...model.results.map(p => "- Reported result — " + cite(p)),
        ...model.methods.map(p => "- Described method — " + cite(p)),
        "", "## Questions and limitations raised by authors", "",
        ...(model.questions.length ? model.questions.map(p => "- " + cite(p)) : ["No explicit question or limitation was identified in the sampled abstracts."]),
        "", "## Reading list and abstract evidence", "",
    ];
    for (const paper of model.reading) {
        lines.push("- " + cite(paper));
        if (paper.evidence.excerpt) lines.push("  - " + paper.evidence.label + " — " + clean(paper.evidence.excerpt));
    }
    return lines.join("\n") + "\n";
}

function syncUrl(input) {
    const url = new URL(location.href);
    url.search = new URLSearchParams({
        q: input.topic, subject: input.subject, category: input.category,
        days: String(input.days), exact: input.exact ? "1" : "0",
    });
    if (location.origin !== "null") history.replaceState(null, "", url);
    const direct = new URL("https://arxiv.org/search/");
    direct.search = new URLSearchParams({query: input.topic, searchtype: "all", abstracts: "show", order: "-date"});
    byId("arxiv-search").href = direct;
}

async function search() {
    activeRequest?.abort();
    output.replaceChildren();
    tools.hidden = true;
    currentBrief = "";
    let input;
    try {
        input = studyInput();
    } catch (problem) {
        status.textContent = problem.message;
        return;
    }
    const request = new AbortController();
    activeRequest = request;
    syncUrl(input);
    const now = new Date();
    status.textContent = "Searching arXiv metadata and its daily feed…";
    const found = await Promise.allSettled([
        indexed(input, now, false, request.signal),
        indexed(input, now, true, request.signal),
        daily(request.signal),
    ]);
    if (request.signal.aborted) return;

    const [relevance, recent, feed] = found;
    const working = found.filter(result => result.status === "fulfilled");
    if (!working.length) {
        status.textContent = "Metadata sources are temporarily unavailable. Try again or continue on arXiv.";
        tools.hidden = false;
        byId("export").hidden = true;
        return;
    }
    const papers = rankedPapers(working.flatMap(result => result.value.records), input, now);
    const model = reviewModel(papers, input);
    const limitations = [];
    if (relevance.status === "rejected" || recent.status === "rejected") limitations.push("Part or all of the DataCite search was unavailable.");
    if (feed.status === "rejected" || feed.value?.incomplete) limitations.push("Part or all of the daily arXiv feed was unavailable.");
    if (working.some(result => result.value.capped)) limitations.push("DataCite returned a bounded sample. Narrow the topic or continue on arXiv for more results.");
    const range = [new Date(now.getTime() - input.days * 86_400_000).toISOString().slice(0, 10), now.toISOString().slice(0, 10)].join(" to ");
    const scope = `Search window ${range} UTC. This is an abstract-based reading brief. Author-reported findings and questions need full-text verification.` + (limitations.length ? " " + limitations.join(" ") : "");
    status.textContent = model.count
        ? `${model.count.toLocaleString()} unique matching papers · ${subjectNames[input.subject]}`
        : "No papers matched this keyword, subject and date range in the available records.";
    render(model, scope);
    currentBrief = model.count ? markdown(model, input, scope) : "";
    tools.hidden = false;
    byId("export").hidden = !currentBrief;
}

form.addEventListener("submit", event => {
    event.preventDefault();
    void search();
});

byId("export").addEventListener("click", () => {
    if (!currentBrief) return;
    const blob = new Blob([currentBrief], {type: "text/markdown;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const download = link(url, "");
    download.download = "arxiv-reading-brief.md";
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});

for (const [field, parameter] of Object.entries({topic: "q", subject: "subject", category: "category", days: "days"})) {
    if (parameters.has(parameter)) byId(field).value = parameters.get(parameter);
}
byId("exact").checked = parameters.get("exact") === "1";
if (byId("topic").value && form.checkValidity()) void search();

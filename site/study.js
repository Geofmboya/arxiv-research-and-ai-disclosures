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
    const response = await fetch(url, {signal});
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

const summaryKinds = [
    {
        label: "Main finding",
        match: /\b(?:we (?:prove|show|establish|classify|determine|compute|demonstrate|obtain|find)|(?:results?|findings?) (?:show|indicate)|were identified|we (?:recover|characterize)|giving \w+ .*?families)\b/i,
    },
    {
        label: "Approach",
        match: /\b(?:we (?:use|apply|introduce|develop|propose|construct|evaluate)|our (?:method|approach)|using (?:a|the))\b/i,
    },
    {
        label: "Scope or limitation",
        match: /\b(?:remains open|open problem|open question|future work|limitation of|we restrict|under the assumption)\b/i,
    },
];

function summarize(paper) {
    const abstract = paper.abstract
        .replace(/<\/?(?:p|br|i|em|b|strong)\b[^>]*>/gi, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!abstract) return [];
    const sentences = (typeof Intl.Segmenter === "function"
        ? Array.from(new Intl.Segmenter("en", {granularity: "sentence"}).segment(abstract), part => part.segment.trim())
        : abstract.split(/(?<=[.!?])\s+(?=[A-Z])/)).filter(text => text.split(/\s+/).length >= 4);
    if (!sentences.length) sentences.push(abstract);
    const selected = [];
    const used = new Set();
    function add(label, text) {
        if (!text || used.has(text)) return;
        const parts = text.split(/\s+/);
        const limit = label === "Main finding" ? 38 : 30;
        selected.push({label, text: parts.length > limit ? parts.slice(0, limit).join(" ") + "…" : text});
        used.add(text);
    }

    const first = sentences[0];
    const others = sentences.slice(1);
    const prioritized = summaryKinds.map(kind => ({
        label: kind.label,
        text: others.find(sentence => kind.match.test(sentence)),
    }));
    // Avoid labeling the same passage as both the finding and the method.
    if (prioritized.some(row => row.text)) {
        add("Scope", first);
        for (const row of prioritized) {
            add(row.label, row.text);
            if (selected.length >= 3) break;
        }
    } else {
        const firstKind = summaryKinds.find(kind => kind.match.test(first));
        add(firstKind?.label ?? "Scope", first);
        add("Further detail", others[0]);
    }
    return selected;
}

function pdfUrl(paper) {
    return paperUrl(paper).replace("arxiv.org/abs/", "arxiv.org/pdf/");
}

function paperCard(paper) {
    const item = element("li", "", "card");
    const title = element("h3");
    title.append(link(paperUrl(paper), displayTitle(paper)));
    const sources = element("p", "", "tools");
    sources.append(link(paperUrl(paper), "arXiv record"), link(pdfUrl(paper), "Read PDF"));
    const authors = paper.authors.slice(0, 5).join(", ") + (paper.authors.length > 5 ? " and others" : "");
    item.append(title, element("small", [paper.date, authors, paper.categories.join(", ")].filter(Boolean).join(" · ")), sources);
    const summary = summarize(paper);
    if (summary.length) {
        item.append(element("p", "Summary from the abstract", "pill"));
        for (const part of summary) {
            const row = element("p");
            row.append(element("strong", part.label + " "), part.text);
            item.append(row);
        }
    } else {
        item.append(element("p", "Abstract unavailable in the search metadata. Open the arXiv record to check for a summary.", "muted"));
    }
    return item;
}

function paperResults(papers) {
    const results = section("Papers and summaries", "Every match links to its arXiv record and PDF. Summaries use selected passages from the authors’ abstracts.");
    const list = element("ol", "", "papers");
    const pager = element("div", "", "tools");
    const previous = element("button", "Previous papers");
    const next = element("button", "Next papers");
    const counter = element("small");
    const pageSize = 10;
    let page = 0;

    function showPage() {
        const start = page * pageSize;
        const end = Math.min(start + pageSize, papers.length);
        list.replaceChildren(...papers.slice(start, end).map(paperCard));
        counter.textContent = `Papers ${start + 1}–${end} of ${papers.length}`;
        previous.disabled = page === 0;
        next.disabled = end === papers.length;
    }

    previous.type = next.type = "button";
    previous.addEventListener("click", () => { page -= 1; showPage(); });
    next.addEventListener("click", () => { page += 1; showPage(); });
    if (papers.length > pageSize) {
        pager.append(previous, counter, next);
        results.append(pager);
    }
    results.append(list);
    showPage();
}

function render(model, scope, papers) {
    output.append(element("p", scope, "notice"));
    if (!model.count) return;
    paperResults(papers);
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
    const evidence = section("Recent results and methods", "Open each arXiv record for the authors’ full abstract.");
    for (const [title, items] of [["Reported results", model.results], ["Described methods", model.methods]]) {
        if (!items.length) continue;
        evidence.append(element("h3", title));
        const list = element("ul");
        for (const paper of items) {
            const row = element("li");
            row.append(link(paperUrl(paper), displayTitle(paper)));
            list.append(row);
        }
        evidence.append(list);
    }
    if (!model.results.length && !model.methods.length) evidence.append(element("p", "The sampled abstracts did not yield an explicit result or method statement."));
    const questions = section("Questions and limitations raised by authors");
    if (model.questions.length) linksList(questions, model.questions);
    else questions.append(element("p", "The sampled abstracts did not yield an explicit question or limitation."));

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
        "", "## Reading list and abstract summaries", "",
    ];
    for (const paper of model.reading) {
        lines.push("- " + cite(paper) + " · [PDF](" + pdfUrl(paper) + ")");
        for (const part of summarize(paper)) lines.push("  - " + part.label + " — " + clean(part.text));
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

function widerSearch(input, now, records) {
    const days = [90, 365, 730, 1825].find(range => range > input.days);
    if (!days) return;
    const wider = rankedPapers(records, {...input, days}, now).slice(0, 5);
    const node = section(wider.length ? "Matches outside your selected dates" : "Try a wider date range");
    if (wider.length) {
        const list = element("ol", "", "papers");
        list.append(...wider.map(paperCard));
        node.append(list);
    }
    const url = new URL(location.href);
    url.searchParams.set("days", String(days));
    const labels = {365: "Last year", 730: "Last two years", 1825: "Last five years"};
    node.append(link(url, "Search " + labels[days].toLowerCase()));
}

function showProgress(found, input, now) {
    const pending = 3 - found.filter(Boolean).length;
    const working = found.filter(result => result?.status === "fulfilled");
    const records = working.flatMap(result => result.value.records);
    const papers = rankedPapers(records, input, now);

    if (pending && !papers.length) {
        status.textContent = `Searching arXiv metadata… ${3 - pending} of 3 searches finished.`;
        return;
    }

    output.replaceChildren();
    if (!working.length) {
        status.textContent = "Metadata sources are temporarily unavailable. Try again or continue on arXiv.";
        return;
    }

    const model = reviewModel(papers, input);
    const limitations = [];
    const [relevance, recent, feed] = found;
    if (relevance?.status === "rejected" || recent?.status === "rejected") limitations.push("Part or all of the DataCite search was unavailable.");
    if (feed?.status === "rejected" || feed?.value?.incomplete) limitations.push("Part or all of the daily arXiv feed was unavailable.");
    if (working.some(result => result.value.capped)) limitations.push("DataCite returned a bounded sample. Narrow the topic or continue on arXiv for more results.");
    const range = [new Date(now.getTime() - input.days * 86_400_000).toISOString().slice(0, 10), now.toISOString().slice(0, 10)].join(" to ");
    const scope = `Search window ${range} UTC. This is an abstract-based reading brief. Author-reported findings and questions need full-text verification.` + (limitations.length ? " " + limitations.join(" ") : "");
    status.textContent = model.count
        ? `${model.count.toLocaleString()} unique matching papers · ${subjectNames[input.subject]}` + (pending ? ` · ${pending} searches still running` : "")
        : "No papers matched this keyword, subject and date range in the available records.";
    render(model, scope, papers);
    if (!model.count) widerSearch(input, now, records);
    currentBrief = model.count ? markdown(model, input, scope) : "";
    byId("export").hidden = !currentBrief || pending > 0;
}

async function search() {
    activeRequest?.abort();
    output.replaceChildren();
    tools.hidden = true;
    byId("export").hidden = true;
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
    const now = new Date();
    const found = Array(3).fill(undefined);
    const deadline = setTimeout(() => request.abort(), 15000);
    function record(i, result) {
        if (activeRequest !== request) return;
        found[i] = result;
        showProgress(found, input, now);
    }

    try {
        syncUrl(input);
        tools.hidden = false;
        status.textContent = "Searching arXiv metadata and its daily feed…";
        await Promise.all([
            indexed(input, now, false, request.signal),
            indexed(input, now, true, request.signal),
            daily(request.signal),
        ].map((promise, index) => promise.then(
            value => record(index, {status: "fulfilled", value}),
            () => record(index, {status: "rejected"}),
        )));
    } catch (error) {
        if (activeRequest === request) {
            console.error("Could not build reading brief", error);
            status.textContent = "The reading brief could not be built. Try again or continue on arXiv.";
            byId("export").hidden = true;
            activeRequest = undefined;
        }
        request.abort();
    } finally {
        clearTimeout(deadline);
    }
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

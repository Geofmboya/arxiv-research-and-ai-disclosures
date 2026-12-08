"use strict";

const byId = id => document.getElementById(id);
const query = byId("query");
const subject = byId("subject");
const week = byId("week");
const statusFilter = byId("status");
const results = byId("results");
const list = byId("papers");
const pageSize = 25;

function element(tag, text, styles) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (styles) node.className = styles;
    return node;
}

function link(url, text) {
    const node = element("a", text);
    node.href = url;
    return node;
}

function item(paper, review) {
    const row = element("li");
    const title = element("h3");
    title.append(link("https://arxiv.org/abs/" + paper.id + paper.version, paper.title));
    const listing = paper.primary_category ? "Primary " + paper.primary_category : paper.categories.join(", ");
    row.append(title, element("p", paper.authors.join(", "), "muted"),
        element("p", [paper.published_utc.slice(0, 10), paper.id + paper.version, listing].join(" · "), "muted"));

    if (review) {
        const exact = paper.id + review.version;
        const source = review.pdf_page
            ? "https://arxiv.org/pdf/" + exact + "#page=" + review.pdf_page
            : "https://arxiv.org/abs/" + exact;
        const note = element("p");
        note.append(element("span", review.status + " · " + review.version, "tag"),
            " " + review.note + " ", link(source, "Reviewed source"));
        if (paper.version && review.version !== paper.version) {
            note.append(" · Earlier version reviewed.");
        }
        row.append(note);
    } else if (paper.metadata_hints.length) {
        row.append(element("span", "AI terms in " + paper.metadata_hints.join(", ") + " · Review needed", "tag hint"));
    } else {
        row.append(element("span", "Full text awaiting review", "tag"));
    }
    return row;
}

async function getJson(path) {
    const response = await fetch(path, {cache: "no-cache"});
    if (!response.ok) throw new Error("Unable to load " + path + " (HTTP " + response.status + ")");
    return response.json();
}

function subjectGroup(category) {
    const archive = category.split(".")[0];
    const otherSubjects = ["cs", "econ", "eess", "math", "q-bio", "q-fin", "stat"];
    return otherSubjects.includes(archive) ? archive : "physics";
}

async function start() {
    const [index, reviews] = await Promise.all([getJson("data/papers.json"), getJson("data/reviews.json")]);
    const total = index.weeks.reduce((sum, window) => sum + window.count, 0);
    const checked = index.last_checked_utc ? new Date(index.last_checked_utc).toLocaleString() : "";
    byId("updated").textContent = checked
        ? `arXiv last checked ${checked} in your local time · ${total.toLocaleString()} indexed papers`
        : "The first scheduled refresh is pending.";
    for (const window of index.weeks) {
        const option = element("option", window.start);
        option.value = window.start;
        week.append(option);
    }

    let papers = [];
    let page = 0;
    let requestId = 0;

    function render() {
        const words = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
        const matching = papers.filter(paper => {
            const reviewed = Object.hasOwn(reviews, paper.id);
            const metadataMention = paper.metadata_hints.length > 0;
            const searchable = [paper.id + paper.version, paper.title, ...paper.authors, ...paper.categories].join(" ").toLowerCase();

            return (subject.value === "" || paper.categories.some(code => subjectGroup(code) === subject.value)) &&
                (statusFilter.value === "" ||
                    (statusFilter.value === "reviewed" && reviewed) ||
                    (statusFilter.value === "pending" && !reviewed) ||
                    (statusFilter.value === "hint" && metadataMention)) &&
                words.every(word => searchable.includes(word));
        });
        const pages = Math.ceil(matching.length / pageSize);
        page = Math.max(0, Math.min(page, pages - 1));
        const rows = matching.slice(page * pageSize, (page + 1) * pageSize);
        list.replaceChildren(...rows.map(paper => item(paper, reviews[paper.id])));
        list.hidden = rows.length === 0;
        results.textContent = matching.length ? `${matching.length.toLocaleString()} matching papers this week` : "No matching papers this week.";
        byId("pages").hidden = pages <= 1;
        byId("page").textContent = `Page ${page + 1} of ${pages}`;
        byId("previous").disabled = page === 0;
        byId("next").disabled = page + 1 >= pages;
    }

    async function loadWeek() {
        const request = ++requestId;
        const date = week.value;
        page = 0;
        if (!date) {
            render();
            return;
        }
        list.hidden = true;
        byId("pages").hidden = true;
        results.textContent = "Loading this week’s papers…";
        for (const control of [query, subject, statusFilter]) control.disabled = true;
        try {
            const rows = await getJson(`data/weeks/${date}.json`);
            if (request !== requestId) return;
            papers = rows;
            render();
        } catch {
            if (request === requestId) {
                papers = [];
                results.textContent = "This week’s papers could not be loaded.";
            }
        } finally {
            if (request === requestId) {
                for (const control of [query, subject, statusFilter]) control.disabled = false;
            }
        }
    }

    for (const control of [query, subject, statusFilter]) {
        control.addEventListener("input", () => { page = 0; render(); });
    }
    week.addEventListener("input", loadWeek);
    function move(step) {
        page += step;
        render();
        results.focus();
    }
    byId("previous").addEventListener("click", () => move(-1));
    byId("next").addEventListener("click", () => move(1));
    await loadWeek();
}

start().catch(() => {
    byId("updated").textContent = "The index could not be loaded. Open the GitHub Pages URL or serve the site folder over HTTP.";
});

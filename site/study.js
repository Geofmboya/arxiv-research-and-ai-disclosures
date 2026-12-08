import {subjectNames, validate, buildSearch, fromDataCite, fromDaily, rankedPapers, reviewModel, paperUrl} from "./study-engine.js";

const byId = id => document.getElementById(id);
const form = byId("study-form");
const output = byId("review");
const status = byId("status");
const tools = byId("tools");
const parameters = new URLSearchParams(location.search);
let activeRequest;
let currentBrief;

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

const paperNotes = new Map();
const analysisPage = "https://github.com/Geofmboya/arxiv-research-and-ai-disclosures/actions/workflows/analyze-paper.yml";

function notesPdfUrl(note, page) {
    const id = note.id.split("/").map(encodeURIComponent).join("/") + note.version;
    return "https://arxiv.org/pdf/" + id + "#page=" + page;
}

function checkedNotes(note, id) {
    const pageNumber = page => Number.isInteger(page) && page >= 1 && page <= 60;
    return note && note.id === id && /^v[1-9]\d*$/.test(note.version) &&
        typeof note.title === "string" && Array.isArray(note.results) &&
        note.results.length >= 1 && note.results.length <= 3 && note.results.every(result =>
            typeof result.label === "string" && typeof result.statement === "string" &&
            pageNumber(result.result_page) && Array.isArray(result.proof_steps) &&
            result.proof_steps.every(step => pageNumber(step.page) && typeof step.idea === "string")
        );
}

function noteProvenance(note) {
    return note.model === "manual source check" ? "Manually checked notes" : "AI-assisted notes";
}

function renderPaperNotes(panel, note) {
    panel.replaceChildren(element("h3", "Theorems and proof ideas"));
    panel.append(element("p", `${noteProvenance(note)} for arXiv ${note.id}${note.version}. Source passages and PDF pages were checked. The statements below are paraphrases; use the linked theorem for the precise wording.`, "muted"));
    for (const result of note.results) {
        const title = element("p");
        title.append(element("strong", result.label + " "), link(notesPdfUrl(note, result.result_page), "PDF p. " + result.result_page));
        panel.append(title, element("p", result.statement));
        if (result.proof_steps.length) {
            panel.append(element("p", "Main idea of the proof", "pill"));
            const list = element("ol");
            for (const step of result.proof_steps) {
                const row = element("li", step.idea + " ");
                row.append(link(notesPdfUrl(note, step.page), "PDF p. " + step.page));
                list.append(row);
            }
            panel.append(list);
        } else {
            panel.append(element("p", "No proof step passed the page check.", "muted"));
        }
    }
}

function attachPaperNotes(item, paper) {
    const id = paper.id.toLowerCase();
    const panel = element("div");
    const button = element("button", "Theorems and proof ideas");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    panel.hidden = true;
    const saved = paperNotes.get(id);
    item.append(button, panel);
    if (saved) {
        renderPaperNotes(panel, saved);
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
    }

    button.addEventListener("click", async () => {
        panel.hidden = !panel.hidden;
        button.setAttribute("aria-expanded", String(!panel.hidden));
        if (panel.hidden) {
            if (panel.dataset.retry) {
                delete panel.dataset.retry;
                panel.replaceChildren();
            }
            return;
        }
        if (panel.children.length > 0) return;
        button.disabled = true;
        panel.append(element("p", "Loading full-paper notes…", "muted"));
        const searchRequest = activeRequest;
        try {
            const name = encodeURIComponent(id.replace("/", "--"));
            const response = await fetch(`data/paper-notes/${name}.json`, {signal: AbortSignal.timeout(7000)});
            if (response.status === 404) {
                panel.replaceChildren(element("p", "Full-paper notes have not been published for this paper."));
                panel.append(link(analysisPage, "Open the maintainer’s paper analysis workflow"));
                return;
            }
            if (!response.ok) throw new Error("Paper notes could not be loaded.");
            const note = await response.json();
            if (!checkedNotes(note, id)) throw new Error("Paper notes do not match the selected paper.");
            if (activeRequest !== searchRequest) return;
            paperNotes.set(id, note);
            renderPaperNotes(panel, note);
            panel.append(element("p", "These notes will be included when you download this brief.", "muted"));
        } catch {
            panel.replaceChildren(element("p", "Paper notes are temporarily unavailable. Close and reopen this panel to try again.", "muted"));
            panel.dataset.retry = "true";
        } finally {
            button.disabled = false;
        }
    });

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
    attachPaperNotes(item, paper);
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

function markdown(model, input, scope, notes) {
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
    if (notes.length) {
        lines.push("", "## Full-paper theorem and proof notes", "");
        for (const note of notes) {
            lines.push(`### ${clean(note.title)} · ${note.id}${note.version}`, "", noteProvenance(note), "");
            for (const result of note.results) {
                lines.push(`- [${clean(result.label)} · PDF p. ${result.result_page}](${notesPdfUrl(note, result.result_page)}). ${clean(result.statement)}`);
                for (const step of result.proof_steps) lines.push(`  - Proof idea ([PDF p. ${step.page}](${notesPdfUrl(note, step.page)})): ${clean(step.idea)}`);
                if (!result.proof_steps.length) lines.push("  - No proof step passed the page check.");
            }
        }
    }
    return lines.join("\n") + "\n";
}

const pdfScript = "https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js";
const pdfIntegrity = "sha384-qovJwSBbRDPP5cEjCp8S0UP66wrvnjaa60XMOGzTNanrThcrGfXfnZkvgY8N1KT3";
const fontBase = "https://cdn.jsdelivr.net/gh/notofonts/noto-fonts@ffebf8c1ee449e544955a7e813c54f9b73848eac/hinted/ttf/NotoSans/";
const pdfFonts = [
    {style: "normal", name: "NotoSans-Regular.ttf", integrity: "sha384-IU9bwXV9U4u+/d6SAnnIQjFJ4+0tJ0sAB6ap2p+hUOcOuBwRSfny47aTQfxV+rx1"},
    {style: "bold", name: "NotoSans-Bold.ttf", integrity: "sha384-VDC4hbpvx59NJmiRdD7dUbhC49xZXsmQD2PaGXG6G/uXDD/kdnSAd6cEPnIeVtYE"},
];
let pdfLibrary;
let pdfFontData;

function loadPdfLibrary() {
    if (!pdfLibrary) {
        pdfLibrary = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = pdfScript;
            script.integrity = pdfIntegrity;
            script.crossOrigin = "anonymous";
            const deadline = setTimeout(() => {
                script.remove();
                reject(new Error("PDF library timed out."));
            }, 12000);
            script.onload = () => {
                clearTimeout(deadline);
                if (globalThis.jspdf?.jsPDF) resolve(globalThis.jspdf.jsPDF);
                else reject(new Error("PDF library is unavailable."));
            };
            script.onerror = () => {
                clearTimeout(deadline);
                script.remove();
                reject(new Error("PDF library could not be loaded."));
            };
            document.head.append(script);
        }).catch(error => {
            pdfLibrary = undefined;
            throw error;
        });
    }
    return pdfLibrary;
}

function loadPdfFonts() {
    if (!pdfFontData) {
        pdfFontData = Promise.all(pdfFonts.map(async font => {
            const response = await fetch(fontBase + font.name, {
                integrity: font.integrity,
                signal: AbortSignal.timeout(7000),
            });
            if (!response.ok) throw new Error("PDF font could not be loaded.");
            const bytes = new Uint8Array(await response.arrayBuffer());
            let binary = "";
            for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
            return {...font, data: btoa(binary)};
        })).catch(() => {
            pdfFontData = undefined;
            return [];
        });
    }
    return pdfFontData;
}

function buildPdf(PdfDocument, fonts, {model, input, scope, notes = []}) {
    const doc = new PdfDocument({orientation: "portrait", unit: "pt", format: "a4", compress: true});
    const margin = 48;
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    const contentWidth = width - 2 * margin;
    const ink = "#172b35";
    const muted = "#435d68";
    const accent = "#125672";
    let y = margin;
    let font = "helvetica";
    if (fonts.length) {
        try {
            for (const entry of fonts) {
                doc.addFileToVFS(entry.name, entry.data);
                doc.addFont(entry.name, "NotoSans", entry.style);
            }
            if (doc.getFontList().NotoSans?.length === 2) font = "NotoSans";
        } catch (error) {
            console.warn("Using the standard PDF font.", error);
        }
    }

    function pdfText(text) {
        const value = String(text).normalize("NFC").replace(/[‐‑‒–—−]/g, "-").replace(/\s+/g, " ").trim();
        return font === "NotoSans" ? value : value.normalize("NFKD")
            .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, "...").replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
    }

    function reserve(points) {
        if (y + points > height - 60) {
            doc.addPage();
            y = margin;
        }
    }

    function write(text, {size = 10, weight = "normal", color = ink, space = 5, url} = {}) {
        doc.setFont(font, weight);
        doc.setFontSize(size);
        doc.setTextColor(color);
        const lines = doc.splitTextToSize(pdfText(text), contentWidth);
        const leading = size * 1.38;
        for (const line of lines) {
            reserve(leading);
            doc.text(line, margin, y + size);
            if (url) doc.link(margin, y + 1, doc.getTextWidth(line), leading, {url});
            y += leading;
        }
        y += space;
    }

    function heading(title) {
        reserve(42);
        y += 9;
        write(title, {size: 15, weight: "bold", color: accent, space: 7});
    }

    function references(title, papers) {
        if (!papers.length) return;
        heading(title);
        for (const paper of papers) {
            write(displayTitle(paper) + " · " + paper.date, {color: accent, url: paperUrl(paper)});
        }
    }

    doc.setProperties({title: "arXiv reading brief - " + input.topic, subject: subjectNames[input.subject]});
    write("ARXIV READING BRIEF", {size: 10, weight: "bold", color: accent, space: 8});
    write(input.topic, {size: 25, weight: "bold", space: 8});
    write(subjectNames[input.subject] + (input.category ? " / " + input.category : "") + ` · ${model.count} matching ${model.count === 1 ? "paper" : "papers"}`, {color: muted});
    write(scope, {color: muted, space: 13});

    heading("Papers and summaries");
    for (const paper of model.reading) {
        reserve(85);
        write(displayTitle(paper), {size: 12, weight: "bold", color: accent, url: paperUrl(paper)});
        write([paper.date, paper.authors.slice(0, 5).join(", "), paper.categories.join(", ")].filter(Boolean).join(" · "), {size: 9, color: muted});
        write("Read paper (PDF)", {size: 9, color: accent, url: pdfUrl(paper), space: 6});
        const summary = summarize(paper);
        if (summary.length) {
            for (const part of summary) write(part.label + " — " + part.text);
        } else {
            write("Abstract unavailable in the search metadata.", {color: muted});
        }
        y += 7;
    }

    if (notes.length) {
        heading("Full-paper theorem and proof notes");
        write("PDF page links and text anchors were checked. The theorem statements below are paraphrases.", {color: muted});
        for (const note of notes) {
            reserve(75);
            write(note.title + " · " + note.id + note.version, {size: 12, weight: "bold"});
            write(noteProvenance(note), {size: 9, color: muted});
            for (const result of note.results) {
                write(result.label + " · PDF p. " + result.result_page, {weight: "bold", color: accent, url: notesPdfUrl(note, result.result_page)});
                write(result.statement);
                for (const step of result.proof_steps) {
                    write("Proof idea · PDF p. " + step.page, {color: accent, url: notesPdfUrl(note, step.page)});
                    write(step.idea);
                }
                if (!result.proof_steps.length) write("No proof step passed the page check.", {color: muted});
            }
        }
    }

    if (model.groups.length) {
        heading("Recurring themes");
        for (const group of model.groups) {
            reserve(46);
            write(group.label, {size: 11, weight: "bold"});
            for (const paper of group.members.slice(0, 3)) write(displayTitle(paper), {color: accent, url: paperUrl(paper)});
        }
    }
    references("Newest matching papers", model.recent);
    references("Reported results", model.results);
    references("Described methods", model.methods);
    references("Questions and limitations raised by authors", model.questions);

    const totalPages = doc.getNumberOfPages();
    for (let page = 1; page <= totalPages; page += 1) {
        doc.setPage(page);
        doc.setDrawColor("#c7d6dc");
        doc.line(margin, height - 45, width - margin, height - 45);
        doc.setFont(font, "normal");
        doc.setFontSize(9);
        doc.setTextColor(muted);
        doc.text("arXiv Paper Tracker", margin, height - 30);
        doc.text(`${page} / ${totalPages}`, width - margin, height - 30, {align: "right"});
    }
    return doc;
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const download = link(url, "");
    download.download = filename;
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function setExportVisibility(show) {
    exportButton.hidden = !show;
    markdownButton.hidden = !show;
    if (!show) pdfStatus.textContent = "";
}

async function downloadPdf() {
    if (!currentBrief) return;
    const brief = currentBrief;
    const notes = [...paperNotes.values()];
    exportButton.disabled = true;
    pdfStatus.textContent = "Preparing PDF…";
    try {
        const [PdfDocument, fonts] = await Promise.all([loadPdfLibrary(), loadPdfFonts()]);
        if (currentBrief !== brief) return;
        downloadBlob(buildPdf(PdfDocument, fonts, {...brief, notes}).output("blob"), "arxiv-reading-brief.pdf");
        pdfStatus.textContent = "PDF ready.";
    } catch (error) {
        if (currentBrief === brief) pdfStatus.textContent = "The PDF could not be created. Try again or use the Markdown download.";
        console.error("Could not create reading brief PDF", error);
    } finally {
        exportButton.disabled = false;
    }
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
    currentBrief = model.count && pending === 0 ? {model, input, scope} : undefined;
    setExportVisibility(Boolean(currentBrief));
}

async function search() {
    activeRequest?.abort();
    paperNotes.clear();
    output.replaceChildren();
    tools.hidden = true;
    setExportVisibility(false);
    currentBrief = undefined;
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
            setExportVisibility(false);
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

const exportButton = byId("export");
exportButton.textContent = "Download reading brief (PDF)";
const markdownButton = element("button", "Download Markdown");
const pdfStatus = element("small", "", "muted");
pdfStatus.setAttribute("aria-live", "polite");
markdownButton.type = "button";
tools.append(markdownButton, pdfStatus);
setExportVisibility(false);

exportButton.addEventListener("click", () => { void downloadPdf(); });
markdownButton.addEventListener("click", () => {
    if (!currentBrief) return;
    const {model, input, scope} = currentBrief;
    const blob = new Blob([markdown(model, input, scope, [...paperNotes.values()])], {type: "text/markdown;charset=utf-8"});
    downloadBlob(blob, "arxiv-reading-brief.md");
});

for (const [field, parameter] of Object.entries({topic: "q", subject: "subject", category: "category", days: "days"})) {
    if (parameters.has(parameter)) byId(field).value = parameters.get(parameter);
}
byId("exact").checked = parameters.get("exact") === "1";
if (byId("topic").value && form.checkValidity()) void search();

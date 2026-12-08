export const subjectNames = {
    "": "All subjects", cs: "Computer Science", econ: "Economics",
    eess: "Electrical Engineering and Systems Science", math: "Mathematics",
    physics: "Physics", "q-bio": "Quantitative Biology", "q-fin": "Quantitative Finance",
    stat: "Statistics",
};

const physicsArchives = ["astro-ph", "cond-mat", "gr-qc", "hep-ex", "hep-lat", "hep-ph", "hep-th", "math-ph", "nlin", "nucl-ex", "nucl-th", "physics", "quant-ph"];
const stop = new Set("about above across after also among analysis and are approach based because been before between both can case cases compare compared develop different does each first find for from give given have here how however into its known large last main more most new novel one only other our over paper papers present problem proposed provides related result results same second several show some study such than that the their them these they this those through under use used using various very want were what when where which while will with work works would".split(" "));
const arxivId = /^(?:\d{4}\.\d{4,5}|[a-z][a-z.-]*\/\d{7})$/i;
const categoryCode = /^[a-z][a-z-]*(?:\.[A-Z]{2})?$/i;
const dayMilliseconds = 86_400_000;

export function words(text) {
    return String(text ?? "").normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function validate(input) {
    const tokens = words(input.topic);
    if (!tokens.length || tokens.length > 10 || input.topic.length > 150) {
        throw new Error("Enter a topic of one to ten words.");
    }
    if (!Object.hasOwn(subjectNames, input.subject)) throw new Error("Choose an arXiv subject.");
    if (input.category && !categoryCode.test(input.category)) throw new Error("Enter an arXiv category code such as math.AG or cs.LG.");
    if (input.category && input.subject && !inSubject(input.category, input.subject)) {
        throw new Error("The category must belong to the selected subject. Choose All subjects to search an exact code directly.");
    }
    if (![90, 365, 730, 1825].includes(input.days)) throw new Error("Choose a date range.");
    return {...input, tokens};
}

function inSubject(code, subject) {
    const archive = code.toLowerCase().split(".")[0];
    if (!subject) return true;
    return subject === "physics" ? physicsArchives.includes(archive) : archive === subject;
}

function categoryMatch(paper, input) {
    return paper.categories.some(code => inSubject(code, input.subject) &&
        (!input.category || code.toLowerCase() === input.category.toLowerCase())) ||
        (!input.subject && !input.category);
}

export function buildSearch(input, now, recent) {
    const start = new Date(now.getTime() - input.days * dayMilliseconds);
    const lowerYear = start.getUTCFullYear();
    const upperYear = now.getUTCFullYear();
    const terms = input.exact ? [input.tokens.join(" ")] : [...new Set(input.tokens)];
    const clauses = terms.map(term => `(titles.title:"${term}" OR descriptions.description:"${term}")`);
    if (input.category) {
        clauses.push(`subjects.subject:"${input.category.toLowerCase()}"`);
    } else if (input.subject === "physics") {
        const archives = physicsArchives.map(name => `subjects.subject:${name} OR subjects.subject:${name}.*`);
        clauses.push(`(${archives.join(" OR ")})`);
    } else if (input.subject) {
        clauses.push(`(subjects.subject:${input.subject} OR subjects.subject:${input.subject}.*)`);
    }
    const url = new URL("https://api.datacite.org/dois");
    url.searchParams.set("query", [
        "prefix:10.48550",
        `publicationYear:[${lowerYear} TO ${upperYear}]`,
        ...clauses,
    ].join(" AND "));
    url.searchParams.set("page[size]", "80");
    if (recent) url.searchParams.set("sort", "-created");
    return url;
}

function arxivDate(attributes) {
    const submitted = (attributes.dates ?? []).filter(date => date.dateType === "Submitted" && /^\d{4}-\d{2}-\d{2}/.test(date.date));
    const original = submitted.find(date => date.dateInformation === "v1");
    const dated = original ?? submitted.sort((a, b) => a.date.localeCompare(b.date))[0];
    return dated?.date?.slice(0, 10) ?? "";
}

export function fromDataCite(item) {
    const a = item.attributes ?? {};
    const id = (a.doi ?? "").replace(/^10\.48550\/arxiv\./i, "");
    if (!arxivId.test(id)) return null;
    const tags = (a.subjects ?? []).filter(item => item.subjectScheme?.toLowerCase() === "arxiv");
    const categories = tags.map(item => item.subject?.match(/\(([a-z-]+(?:\.[A-Z]{2})?)\)$/i)?.[1] ?? item.subject)
        .filter(code => code && categoryCode.test(code));
    return {
        id, title: a.titles?.[0]?.title ?? "", categories,
        authors: (a.creators ?? []).map(author => author.name).filter(Boolean),
        date: arxivDate(a),
        abstract: a.descriptions?.find(info => info.descriptionType === "Abstract")?.description ?? "",
        source: "DataCite",
    };
}

export function fromDaily(paper) {
    if (!arxivId.test(paper.id)) return null;
    return {
        id: paper.id, title: paper.title, categories: paper.categories ?? [],
        authors: paper.authors ?? [], date: paper.published_utc?.slice(0, 10) ?? "",
        abstract: paper.abstract ?? "", source: "Daily arXiv feed",
    };
}

function contains(tokens, needle) {
    return needle.length <= tokens.length && tokens.some((_, i) => needle.every((word, j) => tokens[i + j] === word));
}

export function rankedPapers(data, input, now) {
    const first = new Date(now.getTime() - input.days * dayMilliseconds).toISOString().slice(0, 10);
    const last = now.toISOString().slice(0, 10);
    const unique = new Map();
    for (const paper of data.filter(Boolean)) {
        if (!paper.title || paper.date < first || paper.date > last || !categoryMatch(paper, input)) continue;
        // Prefer current arXiv metadata, filling the abstract from another record when needed.
        const prior = unique.get(paper.id.toLowerCase());
        if (!prior || paper.source === "Daily arXiv feed") {
            unique.set(paper.id.toLowerCase(), {...paper, abstract: paper.abstract || prior?.abstract || ""});
        } else if (!prior.abstract && paper.abstract) {
            prior.abstract = paper.abstract;
        }
    }
    const ranked = [];
    for (const paper of unique.values()) {
        const title = words(paper.title);
        const abstract = words(paper.abstract);
        const all = new Set([...title, ...abstract]);
        const phraseInTitle = contains(title, input.tokens);
        const phraseInAbstract = contains(abstract, input.tokens);
        const matches = input.exact ? phraseInTitle || phraseInAbstract : input.tokens.every(term => all.has(term));
        if (!matches) continue;
        const titleHits = input.tokens.filter(term => title.includes(term)).length;
        const age = (now.getTime() - Date.parse(paper.date)) / dayMilliseconds;
        const score = titleHits * 3 + (phraseInTitle ? 5 : 0) + (phraseInAbstract ? 2 : 0) + Math.max(0, 2 - age / 90);
        ranked.push({...paper, score});
    }
    return ranked.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

export function evidence(abstract) {
    const plain = abstract.replace(/<\/?(?:p|br|i|em|b|strong)\b[^>]*>/gi, " ").replace(/\s+/g, " ").trim();
    const sentences = plain.split(/(?<=[.!?])\s+(?=[A-Z])/).filter(text => words(text).length >= 5);
    const patterns = [
        ["Author-stated question or limitation", /\b(?:remains open|open question|open problem|future work|limitation of (?:our|this)|unresolved)\b/i],
        ["Author-reported result", /\b(?:we prove|we show|we establish|we obtain|we construct|we derive|we demonstrate|our results? (?:show|establish))\b/i],
        ["Author-described method", /\b(?:we use|we introduce|we develop|we propose|our approach|our method)\b/i],
    ];
    for (const [label, pattern] of patterns) {
        const match = sentences.find(sentence => pattern.test(sentence));
        if (match) return {label, excerpt: excerpt(match, pattern)};
    }
    return {label: sentences.length ? "Abstract excerpt" : "Abstract unavailable", excerpt: sentences.length ? excerpt(sentences[0]) : ""};
}

function excerpt(sentence, pattern) {
    const first = pattern ? (sentence.search(pattern) || 0) : 0;
    const before = sentence.slice(0, first);
    const offset = before.trim().split(/\s+/).filter(Boolean).length;
    const parts = sentence.trim().split(/\s+/);
    const start = Math.max(0, offset - 3);
    return (start ? "…" : "") + parts.slice(start, start + 22).join(" ") + (parts.length > start + 22 ? "…" : "");
}

export function themes(papers, query) {
    const index = new Map();
    const queryWords = new Set(query.tokens);
    for (const paper of papers) {
        // Titles give a more precise shared descriptor than repeated abstract boilerplate.
        const tokens = words(paper.title);
        const phrases = new Set();
        for (let n = 0; n + 1 < tokens.length; n += 1) {
            const pair = tokens.slice(n, n + 2);
            if (pair.some(word => word.length < 2 || stop.has(word) || /^\d+$/.test(word))) continue;
            if (pair.every(word => queryWords.has(word))) continue;
            phrases.add(pair.join(" "));
        }
        for (const phrase of phrases) {
            if (!index.has(phrase)) index.set(phrase, []);
            index.get(phrase).push(paper);
        }
    }
    const ordered = [...index].filter(([, list]) => list.length >= 2)
        .sort((a, b) => b[1].length - a[1].length || b[1][0].date.localeCompare(a[1][0].date) || a[0].localeCompare(b[0]));
    const groups = [];
    const seenGroups = new Set();
    for (const [label, members] of ordered) {
        const fingerprint = members.map(paper => paper.id).sort().join("|");
        if (seenGroups.has(fingerprint)) continue;
        seenGroups.add(fingerprint);
        groups.push({label, members});
        if (groups.length === 5) break;
    }
    return groups;
}

export function reviewModel(papers, input) {
    const recent = [...papers].sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score);
    const sample = [...new Map([...papers.slice(0, 30), ...recent.slice(0, 12)].map(p => [p.id, p])).values()]
        .map(p => ({...p, evidence: evidence(p.abstract)}));
    const questions = sample.filter(p => p.evidence.label === "Author-stated question or limitation").slice(0, 4);
    const results = sample.filter(p => p.evidence.label === "Author-reported result").slice(0, 4);
    const methods = sample.filter(p => p.evidence.label === "Author-described method").slice(0, 4);
    // List the evidence once per paper. Theme entries and the newest list link back to these records.
    const reading = [...new Map([...questions, ...results, ...methods, ...sample.slice(0, 12), ...recent.slice(0, 5).map(p => sample.find(q => q.id === p.id))].map(p => [p.id, p])).values()];
    return {groups: themes(sample, input), questions, results, methods, reading, recent: recent.slice(0, 5), count: papers.length};
}

export function paperUrl(paper) {
    return "https://arxiv.org/abs/" + paper.id.split("/").map(encodeURIComponent).join("/");
}

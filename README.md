# arXiv Paper Tracker

A GitHub Pages project with a daily index across every arXiv subject area. Each arXiv ID is listed once. The public site also includes the July–3 December 2026 AI disclosure audit, its searchable paper index, and its research and verification guide.

The live index begins with first submissions dated **4 December 2026 UTC**. It keeps a growing, weekly index of arXiv metadata and links readers to arXiv for the papers. The homepage loads one week at a time, and the subject filter includes cross-lists. AI wording in title, abstract, or Comments is a lead for review. The live workflow does not read the full PDFs. Directly checked summaries are recorded in `site/data/reviews.json`.

## First setup in the GitHub browser

### 1. Extract and check the starter on Windows

Right-click the ZIP and select **Extract All**. Open the extracted `arxiv-study-tracker` folder. Inside it you should see `site`, `scripts`, and `README.md`. Keep this File Explorer window open for step 3. The `site` folder contains the web interface and its data.

### 2. Create the new repository

1. Sign into GitHub and open [New repository](https://github.com/new).
2. Select `geofmboya` as the owner if that is the account you want to publish from. Enter `arxiv-ag-ai-disclosures` as the repository name and choose **Public** for a public website.
3. Leave **Add a README**, **Add .gitignore**, and **Choose a license** unset. Click **Create repository**.

The repository is the place where you upload files and run the workflow. The public website gets a separate `github.io` address. [GitHub’s repository creation guide](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository)

### 3. Upload the site and updater

1. On the empty repository page, click **uploading an existing file**. If the repository already has a file and you see the **Code** tab, choose **Add file → Upload files**.
2. Drag **`site`**, **`scripts`**, and **`README.md`** from inside the extracted folder to the upload area. Drop the two folders as folders so their structure is preserved. The ZIP and the outer `arxiv-study-tracker` folder stay on your computer.
3. Enter `Add the arXiv tracker and study tool` and click **Commit changes**. Commit to the default branch, usually `main`.
4. On the **Code** tab, check that `site`, `scripts`, and `README.md` appear at the repository root. Expand the folders and compare these paths.

| Path | Purpose |
| --- | --- |
| `site/index.html` | Daily tracker homepage |
| `site/study.html`, `site/study.js`, `site/study-engine.js` | Topic search and reading briefs |
| `site/tracker.js`, `site/report.html` | Daily tracker controls and historical disclosure audit |
| `site/data/papers.json`, `site/data/reviews.json`, `site/data/weeks/` | Data used by the web pages |
| `scripts/update_arxiv.py` | Daily updater |

[GitHub’s file upload guide](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository)

### 4. Add the daily update and deployment workflow

1. In File Explorer, open `.github\workflows` inside the extracted folder. Open `daily-arxiv.yml` with Notepad.
2. At the root of the GitHub repository, choose **Add file → Create new file**. In the filename box enter:

   ```text
   .github/workflows/daily-arxiv.yml
   ```

3. Paste the full contents from Notepad into the editor. Click **Commit changes** and commit to the default branch. On the **Code** tab, confirm the workflow appears at that exact path.

### 5. Turn on GitHub Pages and publish

1. In the new repository, open **Settings → Pages**. Under **Build and deployment → Source**, select **GitHub Actions**. The workflow you added handles publication, so skip the suggested workflow templates.
2. Open **Actions → Daily arXiv update → Run workflow**. Select the default branch and click the green **Run workflow** button.
3. Open the run and wait for both **update** and **deploy** to show green checkmarks. Open the site URL from the **deploy** job or from **Settings → Pages**.

[Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Run a workflow manually](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

### 6. Verify the public pages

If the owner is `geofmboya` and the repository name is `arxiv-ag-ai-disclosures`, the pages will be available at these addresses after deployment. If Pages shows a different base URL, use that URL and append `study.html` or `report.html` to reach those pages.

| Page | What to check |
| --- | --- |
| [Daily tracker](https://geofmboya.github.io/arxiv-ag-ai-disclosures/) | The paper list loads. Change the week and subject filters. |
| [Research study tool](https://geofmboya.github.io/arxiv-ag-ai-disclosures/study.html) | Search `Calabi–Yau`, choose **Mathematics**, enter `math.AG` for the exact category, and select **Last year**. Click **Build reading brief** and open a result on arXiv. |
| [Historical disclosure audit](https://geofmboya.github.io/arxiv-ag-ai-disclosures/report.html) | The July–3 December 2026 audit opens from the homepage. |

Open the public Pages URL in your browser to use the running website. GitHub’s **Code** tab shows the source files. The scheduled refresh runs at **08:17 Nairobi time**. You can also run the workflow manually after an edit.

### Optional upload method using Git for Windows

From PowerShell in the extracted `arxiv-study-tracker` folder, run the following commands after creating the empty repository in step 2. Then continue at step 5. Change the remote URL if you chose a different owner or repository name.

```powershell
git init -b main
git add .
git status --short
git commit -m "Add the arXiv tracker and study tool"
git remote add origin https://github.com/geofmboya/arxiv-ag-ai-disclosures.git
git push -u origin main
```

The first push may ask you to sign in through your browser. If Git asks for your identity before the commit, run `git config user.name "Your Name"` and `git config user.email "Your GitHub-verified email or GitHub noreply address"` from this folder, then retry the commit.

## Build a topic reading brief

Open **Explore a research topic** on the homepage. Enter a keyword or phrase, choose a main subject, and optionally enter a category such as `math.AG`. Pick the submission date range and choose **Build reading brief**. Unchecked **Match exact phrase** requires all search words; try a shorter topic if you get few results.

The study page searches arXiv DOI records via the public DataCite API and merges the latest three weekly snapshots from the project's arXiv feed. It groups recurring phrases in paper titles, surfaces recent matches and author-stated questions, and provides a reading list with short abstract excerpts. The brief can be downloaded as Markdown. DataCite result caps, missing metadata and service outages can affect coverage. Use the original papers to check the scope of any claim you cite. The study page runs on GitHub Pages without an API key.

## If you already uploaded an earlier starter

Keep any existing reviews in `site/data/reviews.json`. Add the three study files `site/study.html`, `site/study.js`, and `site/study-engine.js`. Replace `site/index.html`, `scripts/update_arxiv.py`, and the workflow with those from this ZIP. Keep the existing data files if the updater has already collected records. Run **Daily arXiv update** from **Actions** to publish the updated site.

## What happens each day

- GitHub schedules the search for **08:17 Nairobi time** (05:17 UTC). Scheduled jobs can start later. The workflow must be on the default branch, and GitHub can disable a public repository’s schedule after 60 days without repository activity.
- The updater searches all arXiv subjects. It rechecks a rolling five-day window and extends the query after a gap in successful runs. It records the first-submission date and the latest version found for each retrieved ID, then merges by arXiv ID. Dates can precede public announcements. A revision to an older paper outside the query window may require a manual backfill.
- One job commits the updated manifest and weekly JSON files and packages the public files. A second job publishes the site. If arXiv returns an error or an incomplete result, the run fails before replacing the index. The next successful run can catch up.
- The check looks for AI terms in public metadata. Papers may disclose AI use only in the PDF. An AI term can also describe the paper’s subject.

[GitHub schedule behaviour](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [arXiv query conventions](https://info.arxiv.org/help/api/user-manual.html) · [arXiv API terms](https://info.arxiv.org/help/api/tou.html)

## Add a verified disclosure

1. Open a paper on arXiv and check its acknowledgements, AI declaration, methods, and appendices as appropriate.
2. On GitHub, edit `site/data/reviews.json`. Use the **unversioned arXiv ID as the key** and record the exact reviewed version. The blank file begins with `{}`. This example shows the format. Replace the example key and note with genuine details from a paper already in the live index.

```json
{
  "REPLACE_WITH_ARXIV_ID": {
    "status": "Use disclosed",
    "version": "v1",
    "pdf_page": 7,
    "note": "Summarize the role of AI and any author verification reported in the statement."
  }
}
```

Accepted statuses are `Use disclosed`, `Non-use stated`, `No statement located`, and `Ambiguous`. The page is the physical PDF page number starting at 1. Omit `pdf_page` if you want the source link to open the versioned arXiv abstract page. The site marks a review of an earlier known version.

3. Commit the edit and run the workflow manually to publish it immediately, or wait for the daily run. These reviews are public.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| The workflow is missing from **Actions** | Open `.github/workflows/daily-arxiv.yml` on the default branch. Check the path and file extension. Confirm workflows are enabled under **Settings → Actions → General**. |
| **update** fails while pushing | Check that repository or organization settings allow the workflow token to write repository contents. A branch rule that disallows direct commits can also block this job. |
| Pages URL returns 404 | Confirm both workflow jobs succeeded and open the URL shown in **Settings → Pages**. Check that `site/index.html` is at that exact repository path. |
| **deploy** fails | Check **Settings → Pages → Source → GitHub Actions**. Open the deploy job log and check whether the `github-pages` environment requires approval. |
| The study page loads without search controls working | Verify `study.js` and `study-engine.js` are next to `study.html` inside `site`, then rerun the workflow. |
| The webpage opens locally but lists no papers | Serve it over HTTP with Python, then visit [http://localhost:8000](http://localhost:8000). Run `py -m http.server 8000 --directory site` on Windows from the project folder. |
| You need to recheck an older submission window | With Python 3 installed, run `py scripts/update_arxiv.py --from YYYY-MM-DD` from the project folder, using a date on or after 4 December 2026. Commit the resulting `site/data/papers.json` and `site/data/weeks/` files and run the workflow again. |

To change the daily time, edit the `cron` value in `.github/workflows/daily-arxiv.yml`. To use the original audit as a direct link in a talk or webpage, append `report.html` to the published project URL.

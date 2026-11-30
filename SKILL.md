---
name: repo-summary
description: Weekly (or any period) development report across all your GitHub repos - what was built, new repos flagged, written for people, not as a commit log. Use when the user says "repo summary", "what did we ship this week", "weekly dev report", "summarize GitHub activity", "what happened in my repos", or asks for a client-facing update on a project's progress. Needs only the GitHub CLI (gh), signed in; no API key.
---

# Repo Summary

Turn the last N days of GitHub activity into a readable report. A small script collects the facts; you write the report.

## 1. Read the request

Defaults: last **7** days, every repo the signed-in GitHub account owns, a plain report in the chat.
Pick up from the request, when given:
- a period ("last 14 days", "since Monday" = count the days)
- an owner (another org or user: `--owner name`)
- only some repos ("just storefront and admin": `--repos storefront,admin`)
- a tone (casual, executive brief, client-facing)
- save it to a file, or copy it to the clipboard

## 2. Collect

Run the collector from this skill's folder (the folder this SKILL.md is in), writing the digest to a temp file:

```bash
node "<skill folder>/collect.mjs" --days 7 --out "<temp folder>/repo-digest.json"
# options: --owner NAME  --repos a,b  --links links.json  (a {"repo": "https://live-url"} map; GitHub's own homepage field is used otherwise)
```

It prints one line: commits, repos, new repos. It retries GitHub hiccups by itself. A busy account takes a while (about 90 seconds for 50 active repos, longer on a slow connection): tell the user it is collecting, and give the command a 10-minute timeout or run it in the background. If it says `gh` is missing or not signed in, help the user run `gh auth login`, then run it again.

Read the digest JSON. Per repo you get: commit count, lines added/removed, authors, a spread of commit headlines across the period, the most-changed files, and the folders that changed most (`areas`). Use the files and areas, not just the headlines, to say what really changed.

## 3. Write the report

```
# Development report: <owner>, <Mon 23 Nov> to <Mon 30 Nov>
Total: <N> commits across <M> repos (<K> new)

## New projects
- **<repo>** (<n> commits) - what it is, in one line. <link>

## <Repo name> - <live link or GitHub link>
<n> commits
- 2 to 4 bullets: what changed for the people who use it, in plain words

## Smaller updates
- **<repo>**: one line each, for repos with only a few commits
```

Rules:
- Describe outcomes ("customers can now pay by card"), not commit messages. No commit hashes, no file paths unless the reader is a developer.
- Biggest repos first. Fold repos with 1 to 3 commits into "Smaller updates".
- Skip noise: merge commits, version bumps, formatting-only changes.
- New repos (`isNew`, and the `newRepos` list) always get their own section, even if quiet.
- If `errors` is not empty, end with one line naming the repos that could not be read.
- **Private repos:** `isPrivate` repos are internal. For a client-facing report, include only the repos the user named, and never mention other clients' repos.

## 4. Deliver

- Show the report in the chat.
- "Save it": write `reports/repo-summary-<YYYY-MM-DD>.md` in the current folder and give the full path.
- "Copy it": Windows `clip`, macOS `pbcopy` (pipe the saved file in).
- A different tone on request: rewrite the same facts, do not collect again.

## Every week, by itself

Any scheduler can run it headless, for example Windows Task Scheduler or cron running:

```bash
claude -p "/repo-summary last 7 days, save it"
```

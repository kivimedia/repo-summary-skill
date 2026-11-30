# Repo Summary (Claude Code skill)

**A weekly development report across all your GitHub repos, written for people. No API key.**

Ask Claude Code "what did we ship this week?" and get a report shaped like this (a made-up example):

```
# Development report: acme, Mon 23 Nov to Mon 30 Nov
Total: 412 commits across 9 repos (1 new)

## New projects
- **booking-widget** (41 commits) - an embeddable booking form for client sites.

## Storefront - shop.acme.example
188 commits
- Customers can now pay by card in one step
- Order emails show the delivery date
...

## Smaller updates
- **docs**: fixed broken links on the setup page
```

It replaces the [repo-summary](https://github.com/kivimedia/repo-summary) command-line tool. Same report (last 7 days by default, new repos flagged, real file changes read, any tone), but Claude writes it inside your session, so there is **no Anthropic API key and no per-run bill**.

## Install

```bash
git clone https://github.com/kivimedia/repo-summary-skill.git ~/.claude/skills/repo-summary
```

Needs:
- [Claude Code](https://claude.com/claude-code)
- [Node.js](https://nodejs.org/) 18 or newer
- The [GitHub CLI](https://cli.github.com/), signed in: `gh auth login`

Start a new Claude Code session after installing.

## Use

In Claude Code:

- `/repo-summary` - the last 7 days, every repo you own
- "repo summary for the last 14 days, executive brief"
- "what changed in storefront and admin this week? client-facing"
- "weekly dev report for the acme org, save it"

The skill runs `collect.mjs`, which asks GitHub (through `gh`) for each repo's commits, changed files and new repos, and hands Claude one compact digest to write from. You can also run the collector on its own:

```bash
node ~/.claude/skills/repo-summary/collect.mjs --days 7 --out digest.json
# --owner NAME   another user or org
# --repos a,b    only these repos
# --links f.json {"repo": "https://live-url"}, else each repo's GitHub homepage field
```

About 90 seconds for an account with 50 active repos in a week. Set `REPO_SUMMARY_TIMING=1` to see the slowest GitHub calls.

## Every week, by itself

Schedule a headless run with Windows Task Scheduler or cron:

```bash
claude -p "/repo-summary last 7 days, save it"
```

## Private repos

The report can include private repos your `gh` login can read. For anything a client will see, ask for a client-facing report of the repos you name; the skill leaves the rest out.

## License

MIT

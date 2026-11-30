#!/usr/bin/env node
// Repo Summary collector: gathers GitHub activity for a time window into one JSON digest,
// which Claude then turns into a readable report. Needs only the GitHub CLI (gh), signed in.
// No API key: the writing happens in your Claude session.
//
//   node collect.mjs [--days 7] [--owner NAME] [--repos a,b] [--links links.json] [--out digest.json]

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";

const run = promisify(execFile);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseArgs(argv) {
  const o = { days: 7, owner: "", repos: [], links: "", out: "", maxCommits: 300, sample: 30 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    if (a === "--days") { o.days = Number(v); i++; }
    else if (a === "--owner") { o.owner = v; i++; }
    else if (a === "--repos") { o.repos = String(v).split(",").map(s => s.trim()).filter(Boolean); i++; }
    else if (a === "--links") { o.links = v; i++; }
    else if (a === "--out") { o.out = v; i++; }
    else if (a === "--max-commits") { o.maxCommits = Number(v); i++; }
    else if (a === "--help" || a === "-h") { o.help = true; }
    else { throw new Error("Unknown option: " + a); }
  }
  if (!(o.days > 0 && o.days <= 365)) throw new Error("--days must be between 1 and 365");
  return o;
}

// REPO_SUMMARY_TIMING=1 prints the slowest GitHub calls at the end.
const TIMING = process.env.REPO_SUMMARY_TIMING ? [] : null;
const callLabel = args => args[1] === "user" ? "signed-in account" : args[1] === "graphql"
  ? "history " + ((args.find(a => a.startsWith("name=")) || "name=(repo list)").slice(5))
  : "files " + String(args[1]).replace(/^repos\/[^/]+\//, "").replace(/\/compare\/.*/, "");

async function gh(args) {
  for (let attempt = 1; ; attempt++) {
    const t0 = Date.now();
    try {
      const { stdout } = await run("gh", args, { maxBuffer: 128 * 1024 * 1024, windowsHide: true });
      if (TIMING) TIMING.push([Date.now() - t0, attempt, callLabel(args)]);
      return stdout;
    } catch (e) {
      const msg = String((e && (e.stderr || e.message)) || e);
      if (e && e.code === "ENOENT") throw new Error("The GitHub CLI (gh) is not installed. Install it from https://cli.github.com and run: gh auth login");
      if (TIMING) TIMING.push([Date.now() - t0, attempt, "FAILED " + callLabel(args) + " " + msg.slice(0, 80).replace(/\s+/g, " ")]);
      const transient = /\b(500|502|503|504)\b|timeout|timed out|ECONNRESET|EOF|connection reset|stream error|secondary rate limit|TLS handshake/i.test(msg);
      if (!transient || attempt >= 5) throw new Error(msg.trim().split("\n").slice(-3).join(" "));
      await sleep(1500 * attempt);
    }
  }
}

async function graphql(query, vars) {
  const args = ["api", "graphql", "-f", "query=" + query];
  for (const [k, v] of Object.entries(vars)) if (v !== undefined && v !== null && v !== "") args.push("-f", `${k}=${v}`);
  const res = JSON.parse(await gh(args));
  if (res.errors && res.errors.length) throw new Error(res.errors.map(e => e.message).join("; "));
  return res.data;
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const LIST_REPOS = `query($owner:String!, $after:String){ repositoryOwner(login:$owner){ login repositories(first:25, after:$after,
  orderBy:{field:PUSHED_AT, direction:DESC}, ownerAffiliations:OWNER){ pageInfo{ endCursor hasNextPage }
  nodes{ name url homepageUrl description isPrivate isArchived isFork createdAt pushedAt defaultBranchRef{ name } } } } }`;

const HISTORY = `query($owner:String!, $name:String!, $since:GitTimestamp!, $after:String){ repository(owner:$owner, name:$name){
  defaultBranchRef{ target{ ... on Commit{ oid history(since:$since, first:100, after:$after){ totalCount pageInfo{ endCursor hasNextPage }
  nodes{ oid messageHeadline committedDate author{ name user{ login } } parents(first:1){ nodes{ oid } } } } } } } } }`;

function evenSample(list, n) {
  if (list.length <= n) return list;
  const step = list.length / n;
  return Array.from({ length: n }, (_, i) => list[Math.floor(i * step)]);
}

async function repoActivity(owner, repo, since, opt) {
  const commits = [];
  let after = "", total = 0, head = "";
  while (commits.length < opt.maxCommits) {
    const d = await graphql(HISTORY, { owner, name: repo.name, since, after });
    const target = d.repository && d.repository.defaultBranchRef && d.repository.defaultBranchRef.target;
    if (!target || !target.history) break;
    head = head || target.oid;
    total = target.history.totalCount;
    commits.push(...target.history.nodes);
    if (!target.history.pageInfo.hasNextPage) break;
    after = target.history.pageInfo.endCursor;
  }
  if (!total) return null;

  const real = commits.filter(c => !/^Merge (pull request|branch|remote-tracking)/i.test(c.messageHeadline));
  const authors = {};
  for (const c of commits) { const n = (c.author && (c.author.user && c.author.user.login || c.author.name)) || "unknown"; authors[n] = (authors[n] || 0) + 1; }
  const oldest = commits[commits.length - 1];
  const base = oldest && oldest.parents && oldest.parents.nodes[0] && oldest.parents.nodes[0].oid;

  let files = [], filesNote = "";
  if (base && head) {
    try {
      const raw = await gh(["api", `repos/${owner}/${repo.name}/compare/${base}...${head}`, "--jq",
        "[.files[]? | {f: .filename, a: .additions, d: .deletions, s: .status}]"]);
      files = JSON.parse(raw || "[]");
      if (files.length >= 300) filesNote = "GitHub lists at most 300 changed files; more changed.";
    } catch (e) { filesNote = "Changed files unavailable: " + e.message.slice(0, 120); }
  } else filesNote = "No earlier commit to compare against (new repo or first commits).";
  if (commits.length < total) filesNote = (filesNote ? filesNote + " " : "") + `Files cover the newest ${commits.length} of ${total} commits.`;

  const areas = {};
  for (const f of files) { const top = f.f.includes("/") ? f.f.split("/")[0] + "/" : "(root)"; areas[top] = (areas[top] || 0) + f.a + f.d; }

  return {
    name: repo.name,
    url: repo.url,
    link: (opt.linkMap[repo.name]) || repo.homepageUrl || "",
    description: repo.description || "",
    isNew: new Date(repo.createdAt) >= new Date(since),
    isPrivate: repo.isPrivate,
    commits: total,
    linesAdded: files.reduce((s, f) => s + (f.a || 0), 0),
    linesRemoved: files.reduce((s, f) => s + (f.d || 0), 0),
    authors,
    messages: evenSample(real, opt.sample).map(c => c.committedDate.slice(0, 10) + " " + c.messageHeadline),
    messagesShown: Math.min(real.length, opt.sample),
    messagesTotal: real.length,
    filesChanged: files.length,
    topFiles: files.sort((x, y) => (y.a + y.d) - (x.a + x.d)).slice(0, 12).map(f => `${f.s} ${f.f} (+${f.a} -${f.d})`),
    areas: Object.entries(areas).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => `${k} ${v} lines`),
    note: filesNote
  };
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  if (opt.help) { console.log(fs.readFileSync(new URL(import.meta.url)).toString().split("\n").slice(1, 6).join("\n")); return; }
  opt.linkMap = opt.links ? JSON.parse(fs.readFileSync(opt.links, "utf8")) : {};
  const owner = opt.owner || (await gh(["api", "user", "--jq", ".login"])).trim();
  const until = new Date();
  const since = new Date(until.getTime() - opt.days * 864e5).toISOString().replace(/\.\d+Z$/, "Z");

  // 1. repos pushed inside the window (newest first; stop at the first page that is entirely older)
  const repos = [];
  let after = "";
  for (;;) {
    const d = await graphql(LIST_REPOS, { owner, after });
    if (!d.repositoryOwner) throw new Error(`No GitHub user or organization named "${owner}"`);
    const page = d.repositoryOwner.repositories;
    const fresh = page.nodes.filter(r => new Date(r.pushedAt) >= new Date(since));
    repos.push(...fresh);
    if (!page.pageInfo.hasNextPage || fresh.length < page.nodes.length) break;
    after = page.pageInfo.endCursor;
  }
  const wanted = opt.repos.length ? repos.filter(r => opt.repos.includes(r.name)) : repos;
  const missing = opt.repos.filter(n => !repos.some(r => r.name === n));

  // 2. activity per repo, six at a time
  const errors = [];
  const results = await pool(wanted, 6, async r => {
    try { return await repoActivity(owner, r, since, opt); }
    catch (e) { errors.push(`${r.name}: ${e.message.slice(0, 160)}`); return null; }
  });
  const active = results.filter(Boolean).sort((a, b) => b.commits - a.commits);
  const newRepos = repos.filter(r => new Date(r.createdAt) >= new Date(since)).map(r => r.name);

  const digest = {
    owner, days: opt.days, since, until: until.toISOString().replace(/\.\d+Z$/, "Z"),
    totals: { reposWithCommits: active.length, commits: active.reduce((s, r) => s + r.commits, 0), newRepos: newRepos.length, privateRepos: active.filter(r => r.isPrivate).length },
    newRepos,
    notFoundOrQuiet: missing,
    errors,
    repos: active
  };
  const json = JSON.stringify(digest, null, 1);
  if (opt.out) fs.writeFileSync(opt.out, json);
  else process.stdout.write(json + "\n");
  const where = opt.out ? ` -> ${opt.out} (${Math.round(json.length / 1024)} KB)` : "";
  if (TIMING) {
    const total = TIMING.reduce((s, t) => s + t[0], 0);
    console.error(`timing: ${TIMING.length} gh calls, ${Math.round(total / 1000)} s summed, ${TIMING.filter(t => t[2].startsWith("FAILED")).length} failed attempts. Slowest:`);
    for (const t of TIMING.sort((a, b) => b[0] - a[0]).slice(0, 12)) console.error(`  ${(t[0] / 1000).toFixed(1)} s  try ${t[1]}  ${t[2]}`);
  }
  console.error(`Collected ${owner}, last ${opt.days} days: ${digest.totals.commits} commits across ${digest.totals.reposWithCommits} repos, ${digest.totals.newRepos} new repos${errors.length ? `, ${errors.length} repos failed` : ""}${where}`);
}

main().catch(e => { console.error("repo-summary: " + e.message); process.exit(1); });

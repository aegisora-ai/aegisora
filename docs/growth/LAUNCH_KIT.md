# Launch kit

A checklist for getting Aegisora in front of the people who can use it. Every claim below is backed by something in this repository. Do not post anything that is not.

## 1. Before you post anything

- [ ] `pnpm demo` passes on a clean clone (Node 22, pnpm 11).
- [ ] Record the terminal: `vhs docs/assets/demo.tape`, then add `docs/assets/demo.gif` to the top of the README.
- [ ] Publish a first GitHub Release with the changelog entry for the current version.
- [ ] Pin 3 to 5 issues labelled `good first issue` and `help wanted`.
- [ ] Enable GitHub Discussions and add a welcome post.

## 2. The one-sentence pitch

Aegisora checks every AI agent tool call against a task contract before it runs, and returns ALLOW, BLOCK or ESCALATE.

## 3. Show HN draft

**Title:** Show HN: Aegisora, a runtime gate that decides before an AI agent's tool call executes

**Body:**

I built Aegisora because most agent guardrails look at text, not at the side effect. Aegisora wraps each tool in a task contract: exact tool names, optional approval-required tools, and an execution limit. A call outside the contract never runs. An approval-gated call stops at ESCALATE until a named human approves.

You can verify it in a minute: clone, `pnpm install --frozen-lockfile && pnpm build && pnpm demo`. The README embeds the real output.

What it does not do, stated up front: no independent audit, the prompt-injection guard is pattern-based, and rate limiting is in-memory. The README has a Limits section.

I would most like feedback from people running agents in production: where would a contract like this break down?

## 4. Where to share (in this order)

1. Your own network and Discord, to get the first real feedback.
2. Framework communities, with a working example for each one (LangGraph exists, CrewAI and OpenAI Agents SDK are good next examples).
3. Show HN, on a weekday morning US time, once the GIF and the first release are live.
4. Awesome-lists for LLM security and AI agents, via pull request.
5. A short write-up of Security Research Challenge #28 and what researchers found.

## 5. What actually drives stars and contributors

- A 30-second proof that works on the first try.
- A Python SDK, because most agent framework users write Python.
- Fast replies to the first 50 issues and pull requests.
- Honest limits. Security people trust projects that say what they do not do.

## 6. Do not

- Do not claim certifications, audits or benchmarks that are not in `docs/evidence`.
- Do not buy stars or ask for them in exchange for anything.

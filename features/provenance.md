# Provenance

GH-n identifies issue n in private jbell-rusty-vantage/belllabs-design. Historical OVE aliases resolve through the imported issue header. Never commit a private snapshot.

Every commit since 2026-11-18 traces to the owner's words: it ends with `Refs:` naming a record or issue, and
`Decisions:` / `Docs:` when they apply. The trace reads git, this repository's Markdown, the records held in sibling
checkouts and a cached GitHub snapshot; it is derived and never edited. Chain and record formats: Mission Control
[SPEC-02](https://github.com/jbell-rusty-vantage/agentic-mission-control/blob/e2e188347703db5e9b554bd2faa99d3ee9265593/docs/specs/agentic-sdlc-2026-11/SPEC-02-PROVENANCE-CHAIN.md#chain); the kit:
[SPEC-03](https://github.com/jbell-rusty-vantage/agentic-mission-control/blob/e2e188347703db5e9b554bd2faa99d3ee9265593/docs/specs/agentic-sdlc-2026-11/SPEC-03-REPO-KIT.md#parts).

- Code: `docs/tools/trace.py` (the database contract's copy; its docstring lists how it differs from Mission
  Control's), hook logic `scripts/dev/hooks/commit-msg`, CI job `provenance` in `.github/workflows/ci.yml`.

## Ids a commit may cite

| Id | Resolved from |
| --- | --- |
| `B08-S<n>` (schema session), `D-<n>` (schema decision) | the [review workspace](../../../platform/ai-engineer-research-2026-11-02/schema-units/provenance/records/REVIEW-LEDGER.md): answers `id:` frontmatter, decision tables and headings under `reviews/`. Not a git repository; absent, the id is a note |
| `AS-S<n>`, `AS-D<n>`, `ADR-NNNN` | Mission Control's answers files and `docs/adr/`; absent, a note |
| `GH-n` | the GitHub snapshot `.sdlc/trace/github-snapshot.json` (git-ignored); without one, shape only |

## Drive it

```sh
./dev trace check                    # records, cited issues and commits since the cutover; warn-only
./dev trace show AS-S9               # the chain around any id, commit SHA or path (--json)
./dev trace build                    # .sdlc/trace/trace.json and COVERAGE.md
./dev trace github pull              # private belllabs-design issues via authenticated gh
./dev hooks install                  # the warn-only commit-msg hook
```

Proven by: `./dev trace check` reports 0 problems on `main`.

## Gotchas

- Warn-only until the owner says block (`SDLC_TRACE=block` makes the hook and the check exit 1).
- On CI the sibling checkouts are absent, so every `B08-*`, `D-*`, `AS-*` and `ADR-*` id is a note there.
- The five commits before the cutover carry no trailers; they count as legacy, not as gaps.

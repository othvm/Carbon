# Carbon — project instructions

## Repository language

Everything committed to this repository is written in English: docs, comments,
prompts, skill packs, memory seeds, fixtures, and file or folder names. Arabic
text costs more tokens in every model call, so it stays out of anything a model
may read.

- Do not add Arabic to prompts, tools, skills, memory content or documentation.
- The only sanctioned Arabic is the `ar` dictionary in
  `apps/desktop/src/renderer/src/i18n.ts` and the locale labels in
  `packages/protocol/src/index.ts` — that is the UI language itself.
- `apps/desktop/src/renderer/src/wake.ts` keeps its Arabic letter maps on purpose:
  it matches spoken wake words locally and never reaches a model.
- The user may write in another language; answer in it, but files, skills,
  memories and docs are produced in English.

## Checks

Run `pnpm --filter @carbon/protocol build` before the core or desktop typecheck
after changing protocol types. A renderer change also needs
`pnpm --filter @carbon/desktop build`. Do not commit or push unless asked.

# Hooks

## organ-tests-on-save
File: `organ-tests-on-save.kiro.hook`

Intent: editing any file under `src/organs/`, or `src/state.js` / `src/fetchJson.js`, runs `npm test` — the organ-adapter contract tests and the pet-state tests — before the change settles. A broken adapter must fail loudly in the editor, not silently in production (where Pete would pay for it with a limb).

## Format note (verified 2026-12-01, Kiro CLI v3.3.0)
The `.kiro.hook` file above is the Kiro IDE form of this hook. In live
Kiro CLI sessions on 2026-12-01 it was tested directly: an agent edited
`src/organs/lungs.js` and the IDE hook did **not** fire — the CLI engine
does not process `.kiro/hooks/*.kiro.hook` files. It stays in the repo
for IDE use, but it is not the CLI mechanism, and this README no longer
pretends otherwise.

The CLI-native form of the same hook lives in
`.kiro/agents/pete-keeper.json`: a `postToolUse` hook (matcher `write`)
that runs `npm test` after every file write. **Verified firing** on
2026-12-01: the keeper agent edited `src/organs/stomach.js` under
instructions to run no commands itself; the hook ran the full suite on
its own (74/74 pass, captured in a proof file). One practical lesson
from that test: the hook's default 10-second timeout is too short for
this suite, so the shipped config sets `timeout: 60`.

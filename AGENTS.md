# Agent notes

- `sample-bank.tsv` is the user's real, current bank in the Bank Memory plugin's export format. It's gitignored, for
  local use only. Use it whenever you need to reproduce what the user sees. The matching levels and prayers are
  `sampleSettings` in `src/engine/__tests__/fixtures.ts`. Unit tests use the committed `src/engine/__tests__/test-bank.tsv`
  instead, so they don't change with the local bank.
- Never write the user's in-game name into the repository.
- `npm run benchmark` and `npm run path-check` run real searches on that bank and write reports to `scratch/`. They
  need the price snapshots described in the README.
- `npm run speed` times the search (as the worker pool runs it) and the path on the sample bank, and fails if their
  output differs from a golden run recorded before your change. Delete `scratch/speed/golden-*.json` and run it on the
  unchanged code to record one.

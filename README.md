# Token Radar v6

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Riial/makefun-token-radar-01-v6/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Riial/makefun-token-radar-01-v6/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's token-radar-01 bounty. It reads the
sealed snapshot (758 protocols, as of 2026-11-14), accounts for every
protocol in exactly one group, fits a value model and a token-odds model
on the snapshot's own figures, ranks the 198 pre-token protocols by
implied value, and prices a farm plan for each one on its cheapest chain.

## The model

- **Value** — Huber size curve: log₁₀(market cap / TVL) falls linearly
  with log₁₀ TVL, fitted on 92 priced comps (standalone protocols whose
  token trades with an observed cap). Held-out median miss ×2.04
  walk-forward, ×3.47 leave-one-out, against ×3.87 for a flat multiple.
  Category offsets, 7-day growth, age and chain count were each tested
  and rejected; shuffled-category placebos matched the real categories.
- **Token odds** — ridge logistic on 518 dated peers (standalone
  protocols plus every dated protocol that already records a token):
  log age, log TVL, 7-day growth, shrunk category token-share and an
  off-list step-down. Brier 0.154 (10-fold) / 0.216 (walk-forward),
  AUC 0.842. Chain count rejected on both splits.
- **Bands and ranks** — P25–P75 / P10–P90 from leave-one-out blind
  residuals (printed 50% band holds 51% of blind comps, 80% band 80%);
  rank ranges from 200 seeded bootstrap refits of both models.
- **Farm verdicts** — net = implied × drop share × deposit/(TVL+deposit)
  − chain-scaled fees; FARM also clears T-bill carry at 4%/yr and
  $25/hour of hands-on time. Every plan prints its break-even drop share
  and six concrete steps with cost and time.

## Verify it

The dashboard refits both models in the browser from the embedded
comp/peer arrays and recomputes every row against board.json
(198/198, checksum on the integrity strip).

Run: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>`

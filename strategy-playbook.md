# Educational strategy examples

This repository contains generic teaching examples, not HiveTrade production
strategies, tuned thresholds, private data, or performance claims.

Does the user already have a strategy or code? Connect it as it is: see
[Send Calls from your own code](README.md#already-have-a-strategy-send-calls-from-your-own-code).
The rest of this page is for writing a rule from scratch.

Start by asking the user what they want to test. A market price is not proof of
an edge. These ideas demonstrate software interfaces only:

- **Price limit:** choose a side and buy only when its ask is below a user-defined
  cap. This is the included `strategy.mjs`; it is not a predictive model.
- **External estimate:** compare the user's own estimated probability with the
  available ask after accounting for fees. Skip missing, stale, or mismatched data.
- **Observation-only:** record the decision without trading until the user has
  evaluated the rule on historical and fresh data.

Before implementing an idea, identify the exact market, resolution source,
observation timestamp, price limit, budget, failure behavior and exit policy.
Test stale data, inverted outcomes, missing books and settlement edge cases.
On Kalshi, HiveTrade's bot API accepts only the
[listed series](https://app.hivetrade.com/docs/run-a-bot/kalshi); do not promise
that any other market can be traded through it.

Keep the user's model and data in their own project. Do not fetch or publish
HiveTrade's private built-in strategies as part of setup.

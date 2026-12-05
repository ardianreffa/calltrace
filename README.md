# Calltrace

See who called a Solana token first, who called the top, and who is exit liquidity, right on the X timeline.

Built for **Long Tail: A Solana Hackathon** (CoinGecko API x Superteam). Data by CoinGecko API.

> Work in progress. Setup, env and usage docs will land here as the build progresses.

## Proof of priority

The concept in [`CONCEPT.md`](CONCEPT.md) was timestamped on Solana devnet on 2026-12-05.

- SHA-256 of `CONCEPT.md`: `682bb4aee6776e5f6b33205a174bf6c560a6726ab84fc83cd925f301fed888d7`
- Memo: `calltrace:concept:v1|sha256:682bb4ae…fed888d7|2026-12-05`
- Tx: [2w1sUKkw…gjY8A5gNhTXY](https://explorer.solana.com/tx/2w1sUKkwxFbLP2rYuB5PWuBAmabyNPBCtkbqLqMK7FEZR8hwY1SYcyaQ1MMQhVrc539pTWTML4xBgjY8A5gNhTXY?cluster=devnet)

Verify: `shasum -a 256 CONCEPT.md` (or `sha256sum CONCEPT.md`) and compare it with the memo in the tx.
`timestamp.mjs` is the script that wrote it.

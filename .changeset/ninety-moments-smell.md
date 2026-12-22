---
"@shipload/cli": patch
"@shipload/image-renderer": patch
"@shipload/item-renderer": patch
"@shipload/oracle": patch
"@shipload/sdk": patch
---

- Close stalled epochs with the beacon's committed secret
- Report an unlinked oracle close as unauthorized
- Tag legacy oracle secrets with the running chain
- Key the oracle secret store to the chain
- Move to Wharf 4.0.2
- Close an overdue epoch as the oracle with fresh entropy
- Move the toolkit to Wharf 4.0.1
- Preflight platform fund collection in oracle maintenance
- Format the oracle race classifier test
- Treat a lost reveal race as a normal beacon outcome
- Close an overdue epoch from the oracle beacon tick
- Mirror the ranked ballot in the SDK and page the oracle settlement
- Inline the base tsconfig into every package
- Collect fund income and market fees on a slow interval
- Collapse an all-idle maintenance pass into one log line
- Log beacon ticks on change and show the next boundary
- Gate the oracle maintenance sweeps on contract reads
- Add the voteready ballot settlement tick
- Add mintready, charterready and tend heartbeat ticks
- Multi-oracle epoch system
- Add script to preseed secret
- Update Dockerfile
- Migrated shipload/oracle into toolkit
- Teach the trading tier in the CLI guide and offer it from auth create
- Group market prices by star rating and show fitted modules on listed ships
- Add market ledger, listing the account's completed sales and purchases with fees
- Add market sell, auction, cancel and mine, listing one wrapped item through the trading tier
- Add market buy, bid, claim and withdraw, topping up the deposit in the same transaction
- Add the trading tier to auth and route each action to its own permission
- Add a balances command showing wallet, market deposit, game balance and SCRAP ready
- Add market listings, history and summary commands to the CLI
- Resolve the drop-off's carrier before applying a due dock upgrade in ship resolve
- Accept any and best(STAT) stack selectors on every command input that names a stack

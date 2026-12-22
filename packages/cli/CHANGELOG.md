# @shipload/cli

## 1.0.0-next.93

### Patch Changes

- 6d6f3d0: - Close stalled epochs with the beacon's committed secret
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
- Updated dependencies [6d6f3d0]
  - @shipload/oracle@0.0.1-next.79
  - @shipload/sdk@1.0.0-next.89

## 1.0.0-next.92

### Patch Changes

- 4e45896: - Close stalled epochs with the beacon's committed secret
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
  - List ships needing an order with ships --attention
  - Gather by resource and quality with tools find --best and route --gather selectors
  - Found worlds, contribute cargo to their charters, and show civic progress from the CLI
  - Claim every finished Workshop job with claimcraft --all, ten claims per transaction
  - Add ship swapmodule to replace a module from cargo, with --stash to a Depot
  - Select Depot cargo by item with any and best(stat), and store a whole hold with --all
  - Add arminstall and armremove to install structure modules with an Assembly Arm
  - Apply a due Construction Dock upgrade from ship resolve and show its delivery state
  - Take craft, upgrade and job inputs from a co-located Depot or Warehouse with --from
  - Print cargo transfer hints only after submission and name the Shuttle Bay loaders need
  - List finished Workshop jobs ready to claim and remind to claim after booking
  - Refuse addmodule into a slot whose type or tier the module does not fit
- Updated dependencies [4e45896]
  - @shipload/oracle@0.0.1-next.78
  - @shipload/sdk@1.0.0-next.88

## 1.0.0-next.91

### Patch Changes

- 5dbf2cc: - Look up item-renderer icons by item key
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
  - Cap craft chains of separate craft actions at 8 batches
  - Book a ship craft larger than one charge as a chain with --auto-recharge
  - Book a craftjob larger than one charge as a chain with --auto-recharge
  - Resolve landed senders ahead of claimcraft, depottake, load and unload
  - Add upgradeLadder to the SDK and print it with recipe <id> --tree
  - Show an item's slots, upgrades and the hulls that run it with items <id>, and drop the unregistered next command
  - Name upgrades that raise a slot's output in ship show and the capabilities list
  - Add ships --capabilities and show hull class and slot output in the full list
  - Show location, cargo and queue finish time in the ships list
  - Check a craftjob's energy before booking, and add --estimate and --recharge
  - Project cargo through the SDK so drop-offs and claims show before resolve
  - List strata at every depth in tools find for an entity without a gatherer
  - Point the no-loader refusal on load and unload at the Depot route
  - Show the Depot allowance and check it before depotstore
  - Suggest splitting a craft booking when other Fabricators are open
  - Queue a gather trip as one transaction with route --gather
  - Label gap-filling tasks as Wait and name every task type in the CLI
  - Forward packed cargo modules and entity id from craft inputs
  - Add upgrade and buildjob commands to the CLI
  - Build sandbox signing links on the sandbox site
  - Walk each wormhole circle once per route search
  - Route through charted wormholes
  - Project landed cargo as stacks for the craft list
  - Refuse a craft step's short stack picks in the planner
  - Plan routes in pieces and through up to two wormhole jumps
  - Drop the unused waiting step from craft chain plans
  - Book whole craft trees in one craftplan action
  - Add a full-sheet diff of entity sheets
  - Add SDK support for Assembly Arm installs and removals
  - Place each Workshop job of a craft chain on the Workshop's calendar
  - Name the slot path of each craft chain batch
  - Let craftableFromStock stop at a quantity limit
  - Book a Factory chain's components first when a later step mixes them with another entity's cargo
  - Report what limits a capped craft chain and count arriving inputs against the hold
  - Count how many of a recipe the stock covers by crafting its components
  - Let craft chains take raw stack picks per component
  - Plan craft chains in the SDK
- Updated dependencies [5dbf2cc]
  - @shipload/oracle@0.0.1-next.77
  - @shipload/sdk@1.0.0-next.87

## 1.0.0-next.90

### Patch Changes

- 0d534cd: - Close stalled epochs with the beacon's committed secret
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
  - Point the agent play guide at a second ship
  - Fix test
  - Pass a node budget through the route searches
  - Regenerate server bindings for 16-bit task counters
  - Widen the wormhole search like the ordinary route
  - Speed up the route search with a heap
  - Simulate one-jump wormhole trips
  - Plan one-jump wormhole trips in the route search
  - Clamp scan boxes to the coordinate limit
  - Count recharge stops in the route search heuristic
- Updated dependencies [0d534cd]
  - @shipload/oracle@0.0.1-next.76
  - @shipload/sdk@1.0.0-next.86

## 1.0.0-next.89

### Patch Changes

- 4d4902c: - Close stalled epochs with the beacon's committed secret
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
  - Fix test
  - Take a depth range in the SDK scan
- Updated dependencies [4d4902c]
  - @shipload/oracle@0.0.1-next.75
  - @shipload/sdk@1.0.0-next.85

## 1.0.0-next.88

### Patch Changes

- 8d2a625: - Read ship panel and module colours by capability key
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
  - Format the SDK module accept and Depot contribute code
  - Restate the whitepaper T3 claims
  - Mirror the T3 modules in the SDK
  - Rebuild the T3 structures to the settled grant
  - Add the Depot contribute helper and guard
  - Mirror ranked demand and tier peaks in the SDK
  - Drop the ship T3 entry cost to 400
  - Review the SDK display text before translation
  - Mirror the T3 ships and station structures in the SDK
  - Add the SDK text registry and translator seam
- Updated dependencies [8d2a625]
  - @shipload/oracle@0.0.1-next.74
  - @shipload/sdk@1.0.0-next.84

## 1.0.0-next.87

### Patch Changes

- 0cf1d63: - Close stalled epochs with the beacon's committed secret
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
  - Drop the builder from claimplot
  - Remove the legacy loader mass decode
  - Drop the v0.5.0 migration actions from the sandbox bindings
  - Plan module swaps on the goal ship and stop crediting other installed modules
  - Drop the v0.5.0 migration actions from the server bindings
  - Plan upgrades on a chosen ship as upgrade steps
  - Format the whitepaper module proofs
  - Add whitepaper module formula and storage-burn proofs
- Updated dependencies [0cf1d63]
  - @shipload/oracle@0.0.1-next.73
  - @shipload/sdk@1.0.0-next.83

## 1.0.0-next.86

### Patch Changes

- abce314: - Say an action handed off as a signing link takes effect once signed, and describe foundcompany, movetile and msig cancel as pending
  - Point the no-system travel hint at `shiploadcli <type> <id> nearby`, and drop it when no entity is known
- 7cd788f: - Stop commands with the `$PLAYER_CONFIG` error when it names a missing file, so a mistyped Sandbox profile path no longer targets the live game
- 352d6a1: - Show only carried component slots in the CLI and item cards
  - Mirror the single and paired module recipes in the SDK
  - Mirror the six-slot component shape in the SDK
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
  - Word shiploadcli help as wrapped items and timelines
  - Correct the second ship's mass in the shiploadcli guide
  - Mirror the 16-task Depot settlement in the SDK and CLI
  - Let shiploadcli wrap pick a stack by its installed modules
  - Hide mean-held stat slots from item stats in the SDK
  - Book craft and build jobs from cluster sources in the SDK
  - Mirror the re-paired structure recipes in the SDK
  - Read players from company rows and drop the join action
  - Read a craft job by its id in place of the dropped owner index
  - Wrap cargo by stack reference in the SDK and CLI
  - Regenerate the server bindings for owner-scoped depot storage
  - Drop unwrap transit and place entities at their Wrap Nexus
  - Skip oracle fund sweeps when the fund permission is not wired
  - Use shiploadsb for the CLI's Sandbox permission
  - Stop CLI commands when PLAYER_CONFIG names a missing file
  - Resolve CLI contract accounts from config.ini when the player config fails to load
  - Describe signing-link handoffs as pending and fix the nearby hint
  - Take whole influence in the CLI sandbox credit
  - Report which strand check refuses a cancel
  - Regenerate the server bindings for the normcomps and normwords migrations
  - Guard structure recipes against packed entity inputs
  - Key construction source stacks by the shared cargo identity
  - Regenerate the sandbox bindings from the cut contract
  - Trace the stats a goal reads down its tree in the SDK
  - Read module slots by position and mirror the rewired stat tree in the SDK
  - Range module figures over the stats their components carry
  - Walk a goal's ready set one step at a time in the SDK
  - Trace which gathered stats feed each figure in the SDK
  - Reslot installed modules onto an upgraded hull in the SDK
  - Derive goals and measure them in the SDK
  - Drop named stat fields from wrapped-item immutable data
  - Mirror the three-part and two-part ship steps in the SDK
  - Drop the grouped-cancel tail refusal from the SDK cancel mirror
  - Skip group participants without the addressed lane in the SDK cancel mirror
  - Key SDK cargo stacks by installed modules only
  - Exclude the dbgdebit and dbgoldcargo debug actions from the sync guard
  - Read cargo rows by their entity, item and stack-hash key in the SDK
  - Read charter progress as one amount on the world
  - Cap gather plans at the one-epoch booking horizon
  - Plan one gather run across several recipients
  - Add the parking epoch to the ballot credit binding
  - Treat wormhole endpoints as empty locations in the SDK
- 698b61d: - Use the `shiploadsb` permission in `auth create`, `auth status` and `auth revoke` when the profile's game contract is a Sandbox server
- 95b4e4e: - Resolve contract accounts and chain URL from config.ini even when the player config fails to load, so a Sandbox profile without an actor no longer targets the live game
- 054ac41: - Take whole influence points in shiploadcli sandbox credit, scaled to atomic units before sbcredit
- Updated dependencies [352d6a1]
  - @shipload/oracle@0.0.1-next.72
  - @shipload/sdk@1.0.0-next.82

## 1.0.0-next.85

### Minor Changes

- 27fe0cb: - Add the SandboxContract binding for the Sandbox server's sb acts, exported from @shipload/sdk/sandbox
  - Add the shiploadcli sandbox commands: spawn, grant, move, remove, credit and resolve, refused against a server without sandbox acts
  - Add config.sandbox.ini.example, a profile for box.shipload and bxn.shipload

### Patch Changes

- 27fe0cb: - Regenerate the contract bindings on the dbg-prefixed debug actions
  - Send dbgstarter from claimStarter
  - Add a collection option to Shipload for the NFT collection wrap actions name
  - Restore snapshots through dbgwipe and the dbgimp actions
  - Read the NFT collection from the [contracts] collection setting
- 4e80049: - Update the item-renderer generator figures for the Resonance curve
  - Update the loader module snapshot for per-lane transfer and payload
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
  - Add WP-CP and WP-WG tests for the crafting and world generation claims
  - Ship the sandbox binding on its own SDK subpath
  - Add the Sandbox binding and shiploadcli sandbox commands
  - Regenerate bindings on the dbg debug actions and read the NFT collection from config
  - Show Recharge in whole energy per minute in SDK displays
  - Reject stratum 0 in the CLI gather preflight
  - Trace Guide figure sources and blended stat labels through the recipes
  - Derive strata 1..size in the SDK and CLI to match the gather action
  - Switch the SDK and CLI from shuttle mass to Payload
  - Retry a failed oracle chain read once on a fresh connection
  - Show the Range floor in the Entity Sheet drain breakdown and Range note
  - Add WP-SF-21 SDK tests for the universal socket claim
  - Add WP-GM SDK-derived tests for gear, deposit and recharge claims
  - Regenerate the server binding for dbglaneclock
  - Mirror the Range floor and Resonance curve in the SDK
  - Add the halt action helper signed by the pause permission
  - Decode loader lanes from a contract that still sends mass
  - Sync the catalog without the T2 Warp recipe
  - Rename Sector nouns Belt and Cluster to Sea and Swath
  - Measure Guide reference figures at stratum 1, the shallowest gatherable stratum
  - Regenerate server bindings for the genesis and emission pause tables
  - Correct the SDK location, category and stat descriptions and print influence without a unit
  - Add Guide figure sources, stat sweeps and gather-from-figures to the SDK
  - Add claimbumped and the bumped-cargo queries to the SDK
  - Add the worlds citizen count and earning flag to the SDK bindings
  - Add the platform cancelunwrap action to the SDK bindings
  - Rate gathering on the bays that reach a stratum and capitalise mass suffixes
  - Add the fund rescuetoken action and owed table to the SDK bindings
  - Open the recipient token row before every withdraw
- Updated dependencies [27fe0cb]
- Updated dependencies [4e80049]
- Updated dependencies [27fe0cb]
  - @shipload/sdk@1.0.0-next.81
  - @shipload/oracle@0.0.1-next.71

## 1.0.0-next.84

### Patch Changes

- bd489b7: - Draw module figures on item images
  - Cache item images for a day behind a per-deploy render cache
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
  - Log failed oracle requests with their idle gap and socket error
  - Skip recharge for towed group members in estimateGroupTravel
  - Word the ship-capped CLI reason for any entity and fix the depot-full test
  - Remove the retired job-cap and player-cap shuttle reason codes
  - Pool only movers' tractor beams in CLI group travel
  - Price CLI estimates through the contract's schedule and travel rules
  - Realign CLI travel mirrors with the contract and snapshot the SDK export surface
  - Rename the depot allowance copy from player to account
  - Print figures in CLI entity and module views and add --raw
  - Add civic SCRAP bindings, Shares reads and Collect bundles
  - Add depotstore and depottake commands for public Depots
  - Regenerate the server bindings without the spent migrations
  - Regenerate the server bindings from the deployed v0.3.0 ABI
- Updated dependencies [bd489b7]
  - @shipload/oracle@0.0.1-next.70
  - @shipload/sdk@1.0.0-next.80

## 1.0.0-next.83

### Patch Changes

- 83daff0: - Tag legacy oracle secrets with the running chain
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
  - Skip recharge for towed group members in estimateGroupTravel
  - Word the ship-capped CLI reason for any entity and fix the depot-full test
  - Remove the retired job-cap and player-cap shuttle reason codes
  - Pool only movers' tractor beams in CLI group travel
  - Price CLI estimates through the contract's schedule and travel rules
  - Realign CLI travel mirrors with the contract and snapshot the SDK export surface
  - Rename the depot allowance copy from player to account
  - Print figures in CLI entity and module views and add --raw
  - Add civic SCRAP bindings, Shares reads and Collect bundles
  - Add depotstore and depottake commands for public Depots
  - Export CargoEffect and make the barrier cargo fields optional
  - Price route previews on departure mass and match the chain's cancel authorizer
  - Include towed members in the simulateRoute departure barrier
  - Match the contract's integer reserve regen and drop dead mirrors
  - Expose the subscription socket's connection state
  - Derive vessel altitude from the hull tier
  - Export the three missing support-drain scalars
  - Floor the loader flight time at the base orbital altitude
  - Read non-ship hullmass from packed slot 1 and re-seat altitude after a move
  - Refuse a civic bay the arrival would gap and mirror the bundle entry cap
  - Add the new travel mirror exports to the SDK export snapshot
  - Mirror departure-mass pricing and the priced-flight cancel refusal
  - Mirror the NFT transit energy charge in the unwrap estimate
  - Charge the full fractional distance in hasEnergyForDistance
  - Update the SDK export snapshot for the removed per-owner cap exports
  - Mirror the civic job bump rule and the raised module cap in the SDK
  - Drop the setcivic bindings and read the civic owner from the server account
  - Take the carrier's loader in calc_transfer_duration
  - Mirror the final wrapped-asset layout and check schema field parity
  - Add SDK figure functions for module tooltips and the entity sheet
  - Mirror the loader thrust floor in the SDK
  - Mirror the sited-craft travel barrier in the SDK
  - Mirror kept-stat component valuation and the per-unit pool bar step
  - Mirror the sealed-receiver cancel refusal in the SDK
  - Parse a citizen's Share on earnings rows
  - Regenerate server bindings for the civic review ABI changes
  - Parse the emission series with its curve and live supply
  - Count craftable units from the Earliest Start
  - Place unwraps at the barrier-aware start when checking receive capacity
  - Drop the removed repair actions from the server bindings
  - Read projected capabilities from caps and generate the dbgcaps bindings
  - Generate the dbgnftcodec bindings
  - Name gatherer, crafter, and warp NFT fields as their schemas do
  - Pass only candidate fields when projecting a shuttle site
- Updated dependencies [83daff0]
  - @shipload/oracle@0.0.1-next.69
  - @shipload/sdk@1.0.0-next.79

## 1.0.0-next.82

### Patch Changes

- 59a5a23: - Tag legacy oracle secrets with the running chain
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
  - Drop the stale loader check from CLI deploy
- Updated dependencies [59a5a23]
  - @shipload/oracle@0.0.1-next.68
  - @shipload/sdk@1.0.0-next.78

## 1.0.0-next.81

### Patch Changes

- fd63e7f: - Tag legacy oracle secrets with the running chain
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
  - Guide updates + lint
  - Match cancel eligibility to the contract
  - Sync the repriced ship catalog
  - Point init at the agent Guide page
  - Mirror energy_after_queue in the SDK
  - Mirror the hold-less civic buildings
  - Order a launch charge after pending travel
  - Derive route barriers in the SDK from the task trait table
  - Make the SDK lane predicates agree with timing.cpp and the resolve gates
  - Apply the CHARGE and BUILDPLOT energy draw in the SDK projection
  - Count finished dock upgrades as resolvable
- ea5b492: - Tag legacy oracle secrets with the running chain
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
  - Guide updates + lint
  - Match cancel eligibility to the contract
  - Sync the repriced ship catalog
  - Point init at the agent Guide page
  - Exclude dbgxfer from the action sync guard
  - Update server.ts
  - Mirror energy_after_queue in the SDK
  - Mirror the hold-less civic buildings
  - Order a launch charge after pending travel
  - Derive route barriers in the SDK from the task trait table
  - Make the SDK lane predicates agree with timing.cpp and the resolve gates
  - Apply the CHARGE and BUILDPLOT energy draw in the SDK projection
  - Count finished dock upgrades as resolvable
- Updated dependencies [fd63e7f]
- Updated dependencies [ea5b492]
  - @shipload/oracle@0.0.1-next.67
  - @shipload/sdk@1.0.0-next.77

## 1.0.0-next.80

### Patch Changes

- 36e5789: - Register the T2 mutations
  - Move to Wharf 4.0.2
  - Move the toolkit to Wharf 4.0.1
  - Tag legacy oracle secrets with the running chain
  - Key the oracle secret store to the chain
  - Close an overdue epoch as the oracle with fresh entropy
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
  - Align the CLI shuttle listing with auto
  - Mirror the civic draw task
  - Update CLI help and README copy
  - Drop the guide line from the CLI README install steps
  - Point the CLI README at the install script
  - Decode every action in CLI signing summaries
  - Point init at account creation and auth create
  - Cover CLI transactions with the free resource provider
  - Point CLI signing links at the webapp sign route
  - Add claimcraft command
  - Show account and join status in player instead of the company name
  - Drop the company name from foundcompany and label unnamed joined companies
  - Add the play guide command and a secret-free init stub
  - Sign restricted actions without rewriting authorization
  - Recognize wildcard links without an action field
  - Add auth commands for a restricted signing key
  - Add claimstarter and play-guide help hints
  - Add refined and machined component kinds to the SDK, renderer, and CLI
  - Fold shuttle rejections by code and map every contract string
  - Mark unresolved shuttle options
  - List craft shuttle options in the CLI
  - Rename the civic shuttle parameter to shuttled_by
  - Accept a carrier for craft jobs in the CLI
  - Point the CLI tests at the tier 2 catalog
  - Resync the catalog and resolve capacity formulas from it
  - Restrict legacy Workshop cancellation
  - Name the far endpoint and carrier on shuttle holds
  - Match cancellation to the selected booking
  - Route job cancellation through the ship or cancelcraft from one helper
  - Book Workshop jobs without a socket and read the window receipt
  - Return the platform witness and game action from contribute
  - Point the task traits note at the moved header
  - Map missing inputs onto shuttle reasons
  - Mirror container Storage parity in the SDK
  - Read an entity's hull stats from its chain row
  - Register the five new T2 ship lines
  - Index upgrades under every donor hull
  - Group craft inputs by cargo ref in the projection
  - Mirror the unwrap transit cruise curve
  - Add recharge-pending shuttle reason
  - Mirror the 32-bit deposit tier roll
  - Mirror the grid-floored reserve regeneration
  - Weigh installed modules per unit in cargo mass
  - Mirror the landed travel mass and the load duration floor
  - Clamp the civic deposit window to the block second
  - Count cargo landing on the block second as available
- Updated dependencies [36e5789]
  - @shipload/oracle@0.0.1-next.66
  - @shipload/sdk@1.0.0-next.76

## 1.0.0-next.79

### Patch Changes

- 048c41c: - Add refined and machined component kinds to the SDK, renderer, and CLI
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
  - Fold shuttle rejections by code and map every contract string
  - Mark unresolved shuttle options
  - List craft shuttle options in the CLI
  - Rename the civic shuttle parameter to shuttled_by
  - Accept a carrier for craft jobs in the CLI
  - Point the CLI tests at the tier 2 catalog
  - Resync the catalog and resolve capacity formulas from it
  - Restrict legacy Workshop cancellation
  - Name the far endpoint and carrier on shuttle holds
  - Match cancellation to the selected booking
  - Route job cancellation through the ship or cancelcraft from one helper
  - Book Workshop jobs without a socket and read the window receipt
- Updated dependencies [048c41c]
  - @shipload/oracle@0.0.1-next.65
  - @shipload/sdk@1.0.0-next.75

## 1.0.0-next.78

### Patch Changes

- f1819a2: - Preflight platform fund collection in oracle maintenance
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
  - Fold shuttle rejections by code and map every contract string
  - Mark unresolved shuttle options
  - List craft shuttle options in the CLI
  - Rename the civic shuttle parameter to shuttled_by
  - Accept a carrier for craft jobs in the CLI
  - Point the CLI tests at the tier 2 catalog
  - Resync the catalog and resolve capacity formulas from it
  - Restrict legacy Workshop cancellation
  - Name the far endpoint and carrier on shuttle holds
  - Match cancellation to the selected booking
  - Route job cancellation through the ship or cancelcraft from one helper
  - Book Workshop jobs without a socket and read the window receipt
  - Map the not-ready and module-busy shuttle rejections
  - Regenerate bindings for the resolved shuttle option flag
  - Remove the civic shuttle mirror helpers
  - Add the shuttle candidate pool filter
  - Add the shuttle options manager
  - Regenerate bindings for the shuttle queries
  - Match construction dock arm output to the workshop
  - Format the wrap config setters
  - Let civic legs choose what shuttles them in the SDK
  - Allow wrap config and costs to be seeded
  - Await the game config before building the epoch state
  - Allow the deposit config to be seeded
  - Accept contract accounts as options
  - Share in-flight game and state reads
  - Explain cargo valuation factors for contributions
  - Add a build-job read to the jobs manager
- Updated dependencies [f1819a2]
  - @shipload/oracle@0.0.1-next.64
  - @shipload/sdk@1.0.0-next.74

## 1.0.0-next.77

### Patch Changes

- 4cbe0dd: - Preflight platform fund collection in oracle maintenance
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
  - Point the CLI tests at the tier 2 catalog
  - Resync the catalog and resolve capacity formulas from it
  - Restrict legacy Workshop cancellation
  - Name the far endpoint and carrier on shuttle holds
  - Match cancellation to the selected booking
  - Route job cancellation through the ship or cancelcraft from one helper
  - Book Workshop jobs without a socket and read the window receipt
  - Key item metadata by family instead of item id
  - Project cargomass against the unapplied schedule
  - Add a blenddepot action helper
  - Sync the task type catalog into the SDK
- Updated dependencies [4cbe0dd]
  - @shipload/oracle@0.0.1-next.63
  - @shipload/sdk@1.0.0-next.73

## 1.0.0-next.76

### Patch Changes

- c11efbb: - Resync the catalog and resolve capacity formulas from it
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
  - Point the CLI tests at the tier 2 catalog
  - Restrict legacy Workshop cancellation
  - Name the far endpoint and carrier on shuttle holds
  - Match cancellation to the selected booking
  - Route job cancellation through the ship or cancelcraft from one helper
  - Book Workshop jobs without a socket and read the window receipt
  - Add SDK fund ledger readers and beneficiary claim helper
  - Drop the job migration actions from the bindings
- Updated dependencies [c11efbb]
  - @shipload/oracle@0.0.1-next.62
  - @shipload/sdk@1.0.0-next.72

## 1.0.0-next.75

### Patch Changes

- 684487d: - Format the oracle race classifier test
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
  - Restrict legacy Workshop cancellation
  - Name the far endpoint and carrier on shuttle holds
  - Match cancellation to the selected booking
  - Route job cancellation through the ship or cancelcraft from one helper
  - Book Workshop jobs without a socket and read the window receipt
  - Format reservation client tests
  - Match booking estimates to the schedule
  - Drop the socket from buildjob and route build cancels
  - Expose the Drop-off match and booking ship on job windows
- Updated dependencies [684487d]
  - @shipload/oracle@0.0.1-next.61
  - @shipload/sdk@1.0.0-next.71

## 1.0.0-next.74

### Patch Changes

- b66c66f: - Format the oracle race classifier test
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
  - Continue client projection from the response anchor
  - Carry projected_at through the generated entity type
  - Regenerate the server bindings for the dock booking receipt
  - Name the civic drop-off duration in the SDK
  - Split job cargo by the deposited flag
  - Report a job In Line as its own status
  - Carry the booking receipt through the SDK
  - Apply the drop-off energy cost when projecting
  - Carry the job deposited flag through the SDK
  - Expose the projection anchor skip as a schedule helper
  - Carry the civic deposit and withdraw task type names
  - Apply depot, contribute, upgrade and undeploy cargo deltas when projecting
- Updated dependencies [b66c66f]
  - @shipload/oracle@0.0.1-next.60
  - @shipload/sdk@1.0.0-next.70

## 1.0.0-next.73

### Patch Changes

- 84ce8cb: - Format the oracle race classifier test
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
  - Continue client projection from the response anchor
  - Carry projected_at through the generated entity type
  - Assert client projection is the identity at the anchor
- Updated dependencies [84ce8cb]
  - @shipload/oracle@0.0.1-next.59
  - @shipload/sdk@1.0.0-next.69

## 1.0.0-next.72

### Patch Changes

- 69daba4: - Format the oracle race classifier test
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
  - Count only unfinished transfers against a civic bay's capacity
- Updated dependencies [69daba4]
  - @shipload/oracle@0.0.1-next.58
  - @shipload/sdk@1.0.0-next.68

## 1.0.0-next.71

### Patch Changes

- fc96e1a: - Format the oracle race classifier test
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
  - Move the oracle quorum threshold with the deployer commands
  - Make isLocationBuildable true for asteroids, nebulae, and ice fields
  - Add the deployer onboard and offboard oracle commands
  - Add the oracle setup command and the admission waiting state
  - Clamp the SDK epoch height to 0 before a future game start
  - Expose civicshuttle and cancelcivic through the SDK
  - Regenerate bindings for civicshuttle and cancelcivic
  - Fit the Depot expectations and labels to two shuttle bays
  - Sync the catalog for the two-bay Depot
- Updated dependencies [fc96e1a]
  - @shipload/oracle@0.0.1-next.57
  - @shipload/sdk@1.0.0-next.67

## 1.0.0-next.70

### Patch Changes

- 0205fb5: - Read mass units in the CLI and item renderer
  - Pad the item card render behind a pad query param
  - Add depot and nexus station entity icons
  - Inline the base tsconfig into every package
  - Mirror the ranked ballot in the SDK and page the oracle settlement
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
  - Follow the craftjobs, buildjobs, storage and lockers renames
  - Guard zero per-leg reach instead of expecting a throw
  - Regenerate bindings for the regenesis debug actions
  - Read the player-scoped locker row
  - Rename the formatMass parameter to mass
  - Read mass in tenths of a tonne
  - Read ballotpicks and drop the ballot round field
  - Add setunwrapmin to the SDK bindings and action helpers
  - Follow the civic table renames and expose world buildings
  - Mirror the Nexus as the Tier II advancement node
  - Mirror the four-rung charter ladders and the 200 baseline
  - Mirror the contract's incoming cargo sources in the SDK
  - Mirror civic grants as fittings and add the civic owner predicate
  - Mirror the charter id renumbering and module grant rename
  - Restore the civic hull items and mirror worker grants
  - Mirror the charter grant schema in the SDK
  - Mirror per-node charter funding in getCharter
  - Add the depot transfer duration mirror
  - Mirror the cargo-storage capability in the SDK kind registry
  - Drop the eligible flag from the vote options
  - Build one Coordinates per strata derivation
  - Hash natively under bun
  - Regenerate the fund contract for collectfees
  - Say cargo, not goods, in the depot charter summaries
  - Move charter node display copy into the SDK with a derived-identity guard
  - State that planetary structures have no build method
  - Regenerate the fund contract for getlots
  - Wrap comparison arguments in the storage helpers
  - Promote shared game-rule helpers into the SDK
  - Add fund token and collect action helpers to the SDK
  - Add a chain-sourced fund codegen target
- Updated dependencies [ac779bb]
- Updated dependencies [0205fb5]
  - @shipload/sdk@1.0.0-next.66
  - @shipload/oracle@0.0.1-next.56

## 1.0.0-next.69

### Patch Changes

- 71ea595: - Gate the oracle maintenance sweeps on contract reads
  - Add the voteready ballot settlement tick
  - Add mintready, charterready and tend heartbeat ticks
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Update the CLI wrap test for the default RAM claim
  - Add craftjob command
  - Improve oracle loop error descriptions
  - Fix nftinfo rendering of typed chain rows
  - Fix recipe list pagination overflow
  - Add influence crank readiness reads to the SDK
  - Import ContractKit by name so SSR resolves it
- Updated dependencies [71ea595]
  - @shipload/oracle@0.0.1-next.55
  - @shipload/sdk@1.0.0-next.65

## 1.0.0-next.68

### Patch Changes

- 6e1de42: - Add deposit balance readers and action builders
  - Default wrap RAM claiming to on
  - Generate the eosio.token contract binding
  - Add craftjob command
  - Improve oracle loop error descriptions
  - Fix nftinfo rendering of typed chain rows
  - Fix recipe list pagination overflow
  - Expand citizenry name variety
  - Wire oracle maintenance ticks into the CLI beacon
- 6f1c96a: - Add the voteready ballot settlement tick
  - Add mintready, charterready and tend heartbeat ticks
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Update the CLI wrap test for the default RAM claim
  - Add craftjob command
  - Improve oracle loop error descriptions
  - Fix nftinfo rendering of typed chain rows
  - Fix recipe list pagination overflow
  - Add deposit balance readers and action builders
  - Default wrap RAM claiming to on
  - Generate the eosio.token contract binding
  - Expand citizenry name variety
- Updated dependencies [6e1de42]
- Updated dependencies [6f1c96a]
  - @shipload/sdk@1.0.0-next.64
  - @shipload/oracle@0.0.1-next.54

## 1.0.0-next.67

### Patch Changes

- 12e7a13: - Add the voteready ballot settlement tick
  - Add mintready, charterready and tend heartbeat ticks
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Sync the depot into the catalog and entity mirrors
  - Supporting build plot abandon
  - Sync the Cargo Hold and Battery Bank T2 module catalog and SDK mirror
  - Mirror module tier slopes in the SDK and sync the Engine and Generator T2 catalog
  - Scale gatherer yield with module tier
  - Add depot action builders and the getdepot read
  - Sync the derived depot branch costs into the SDK
  - Sync the depot capacity curve and fourteen-node tree into the SDK
  - Read location-scoped influence tables through the contract kit
  - Add the charter eligibility mirror and vote reads to the SDK
  - Generate the charter registry from the synced catalog
  - Mirror the re-priced charter root cost
  - Mirror the mandate rename in the influence bindings
  - Add direction vote action builders and ballot bindings
  - Sync the charter tree catalog and add upgrade job builders
  - Add influence mirrors, contract bindings and read path to the SDK
  - Add contribute task type to scheduling
  - Correct coordsToLocationId to the contract's per-axis coordinate bias
- Updated dependencies [12e7a13]
  - @shipload/oracle@0.0.1-next.53
  - @shipload/sdk@1.0.0-next.63

## 1.0.0-next.66

### Patch Changes

- 7d3c737: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Sync the Cargo Hold and Battery Bank T2 module catalog and SDK mirror
  - Mirror module tier slopes in the SDK and sync the Engine and Generator T2 catalog
  - Scale gatherer yield with module tier
  - Add an owner-scoped jobs manager
- Updated dependencies [7d3c737]
  - @shipload/oracle@0.0.1-next.52
  - @shipload/sdk@1.0.0-next.62

## 1.0.0-next.65

### Patch Changes

- 0c103cc: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Sync the Cargo Hold and Battery Bank T2 module catalog and SDK mirror
  - Mirror module tier slopes in the SDK and sync the Engine and Generator T2 catalog
  - Scale gatherer yield with module tier
  - Adopt the stride-1000 item id scheme
  - Resolve entity base capacity from the entity kind
  - Mirror the contract entity capacity dispatch and tonne mass formatting
  - Resolve entity display names from the kind registry
  - Sync the workshop craft recipe catalog
- Updated dependencies [0c103cc]
  - @shipload/oracle@0.0.1-next.51
  - @shipload/sdk@1.0.0-next.61

## 1.0.0-next.64

### Patch Changes

- 10bcdb0: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Mirror module tier slopes in the SDK and sync the Engine and Generator T2 catalog
  - Scale gatherer yield with module tier
  - Memoize wormhole region derivation
  - Add cluster crafting support to the SDK
  - Mirror the workshop base capacity in the SDK
  - Sync the Loader, Crafter, Warp, and Builder T2 module catalog and SDK mirror
  - Exclude coupled craft output from crafter cargo changes
- Updated dependencies [10bcdb0]
  - @shipload/oracle@0.0.1-next.50
  - @shipload/sdk@1.0.0-next.60

## 1.0.0-next.63

### Patch Changes

- 577061a: - Mirror the roster ladder adoption in the SDK and item-renderer
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Batch and dedupe counterpart fetches in the craft incoming preflight
  - Rename ship item constants to the tier-variant convention
  - Add in missing builder module
  - Include colocated src tests in the SDK test target
  - Sync catalog for the refined T2 ship entry recipes
- Updated dependencies [577061a]
  - @shipload/oracle@0.0.1-next.49
  - @shipload/sdk@1.0.0-next.59

## 1.0.0-next.62

### Patch Changes

- 9d4d692: - Mirror the roster ladder adoption in the SDK and item-renderer
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Batch and dedupe counterpart fetches in the craft incoming preflight
  - Add in missing builder module
  - Include colocated src tests in the SDK test target
  - Sync catalog for the refined T2 ship entry recipes
- Updated dependencies [9d4d692]
  - @shipload/oracle@0.0.1-next.48
  - @shipload/sdk@1.0.0-next.58

## 1.0.0-next.61

### Patch Changes

- aec43cb: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Mirror incoming-aware cargo readiness in SDK and CLI
  - dump travel formula fixtures for the godot client
- Updated dependencies [aec43cb]
  - @shipload/oracle@0.0.1-next.47
  - @shipload/sdk@1.0.0-next.57

## 1.0.0-next.60

### Patch Changes

- bcc59b3: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Formatting
  - Support shuttle construction transfers
- Updated dependencies [bcc59b3]
  - @shipload/oracle@0.0.1-next.46
  - @shipload/sdk@1.0.0-next.56

## 1.0.0-next.59

### Patch Changes

- 53de8db: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Added builddock
  - Drop refit from capper and projection modeling
  - Add Construction Dock support
- Updated dependencies [53de8db]
  - @shipload/oracle@0.0.1-next.45
  - @shipload/sdk@1.0.0-next.55

## 1.0.0-next.58

### Patch Changes

- 7c6895a: - Add the Wright ship name and icon
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Mirror plan-capper scheduling in the SDK
  - dump coordinate address fixtures for the godot native core
- Updated dependencies [7c6895a]
  - @shipload/oracle@0.0.1-next.44
  - @shipload/sdk@1.0.0-next.54

## 1.0.0-next.57

### Patch Changes

- e12e166: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Surface the builder capability in the CLI and item renderer
  - Pass the scan provider into the system graph
  - Rebalance ship travel and logistics
  - Add workshop entity and drop-off craft job support
  - Reword travel recharge help text
  - Estimate gathers with the gatherplan cycle model
  - Gather command submits one gatherplan action
  - Rename travelroute builder to travelplan
  - Mirror task couplings remodel and fix task enum drift
  - Mirror energy denomination in the SDK and CLI
  - Sync the Assembly Arm recipe
  - Expose Assembly Arm stat mappings
- Updated dependencies [e12e166]
  - @shipload/oracle@0.0.1-next.43
  - @shipload/sdk@1.0.0-next.53

## 1.0.0-next.56

### Patch Changes

- 0a6106e: - Surface the builder capability in the CLI and item renderer
  - Update item-renderer tests for rebalanced formulas and workshop icon
  - Add workshop entity and drop-off craft job support
  - Add roster-expansion ships to SDK catalog and item renderer
  - Refresh item-renderer fixtures for the Ship rename
  - Add T1 ship family to SDK catalog and item renderer
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Pass the scan provider into the system graph
  - Rebalance ship travel and logistics
  - Reword travel recharge help text
  - Estimate gathers with the gatherplan cycle model
  - Gather command submits one gatherplan action
  - Rename travelroute builder to travelplan
  - Mirror task couplings remodel and fix task enum drift
  - Mirror energy denomination in the SDK and CLI
  - Formatting
  - Use five hull stat channels
  - add godot parity fixture generator
  - Mirror the builder capability in the SDK
  - Add Workshop module slot labels
  - Update SDK tests for reordered ship slot layouts
  - Update T2 ship data
  - Update SDK tests for rebalanced formulas and task couplings
  - Remove bundleGather
  - Add shuttle action helper and TaskType to the SDK
  - Export hullmass helpers and resync catalog
  - Remove flattenGatherPlan
  - Add gatherplan action builder
  - Mirror per-hull base hullmass in SDK
  - Update hauler drain expectation to whole units
  - Re-baseline gather planner fixtures to milli-energy
  - Show whole-unit energy in resolved item attributes
  - Update recipe-usage expectations for the T1 ship family
  - Add capacity computation to other ships
- d799b49: - Surface the builder capability in the CLI and item renderer
  - Update item-renderer tests for rebalanced formulas and workshop icon
  - Add workshop entity and drop-off craft job support
  - Add roster-expansion ships to SDK catalog and item renderer
  - Refresh item-renderer fixtures for the Ship rename
  - Add T1 ship family to SDK catalog and item renderer
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Pass the scan provider into the system graph
  - Rebalance ship travel and logistics
  - Reword travel recharge help text
  - Estimate gathers with the gatherplan cycle model
  - Gather command submits one gatherplan action
  - Rename travelroute builder to travelplan
  - Mirror task couplings remodel and fix task enum drift
  - Mirror energy denomination in the SDK and CLI
  - Use five hull stat channels
  - add godot parity fixture generator
  - Mirror the builder capability in the SDK
  - Add Workshop module slot labels
  - Update SDK tests for reordered ship slot layouts
  - Update T2 ship data
  - Update SDK tests for rebalanced formulas and task couplings
  - Remove bundleGather
  - Add shuttle action helper and TaskType to the SDK
  - Export hullmass helpers and resync catalog
  - Remove flattenGatherPlan
  - Add gatherplan action builder
  - Mirror per-hull base hullmass in SDK
  - Update hauler drain expectation to whole units
  - Re-baseline gather planner fixtures to milli-energy
  - Show whole-unit energy in resolved item attributes
  - Update recipe-usage expectations for the T1 ship family
  - Add capacity computation to other ships
- Updated dependencies [0a6106e]
- Updated dependencies [d799b49]
  - @shipload/oracle@0.0.1-next.42
  - @shipload/sdk@1.0.0-next.52

## 1.0.0-next.55

### Patch Changes

- b68df4a: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Queue routes as a single travelroute
  - Account for busy lanes in the route simulator
  - Add travelroute action builder and route simulator
- Updated dependencies [b68df4a]
  - @shipload/oracle@0.0.1-next.41
  - @shipload/sdk@1.0.0-next.51

## 1.0.0-next.54

### Patch Changes

- 8163b39: - Regenerate item-renderer snapshots for increased generator capacity
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Increased base power core capacity
- Updated dependencies [8163b39]
  - @shipload/oracle@0.0.1-next.40
  - @shipload/sdk@1.0.0-next.50

## 1.0.0-next.53

### Patch Changes

- 42fd31e: - Adopt authored master art for station entity icons
  - Adopt the authored master art for module icons
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Add the gather fill-the-hold plan builder and flatten helper
  - Mirror the craft per-task setup cost and regenerate the projection fixture
  - Mirror the loaderless unwrap load rate in the SDK estimate
- Updated dependencies [42fd31e]
  - @shipload/oracle@0.0.1-next.39
  - @shipload/sdk@1.0.0-next.49

## 1.0.0-next.52

### Patch Changes

- 5887a8e: - Roustabout renaming continued
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Export eligibleUpgrades and add upgrade hold and task kinds
  - Sync the Container T2 catalog
  - Name the T1 ship Roustabout
  - Average multi-source stat slots when blend weights are empty
  - Sync T2 recipe catalog after fresh components and module upgrades
  - Add SDK support for the subclass upgrade action
- Updated dependencies [5887a8e]
  - @shipload/oracle@0.0.1-next.38
  - @shipload/sdk@1.0.0-next.48

## 1.0.0-next.51

### Patch Changes

- 5b7d970: - Update renderer snapshots for Power Core module rename
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Blend all stat-slot sources in entity stat derivation
  - Helpers for slot modules + module renames
- Updated dependencies [5b7d970]
  - @shipload/oracle@0.0.1-next.37
  - @shipload/sdk@1.0.0-next.47

## 1.0.0-next.50

### Patch Changes

- 130d1bf: - Mirror the T2 Hauler and tractor beam tier semantics in the SDK
  - Expose slot metadata, per-minute drain descriptions, and raster item-cell icons
  - Map the Prospector to the ship entity icon
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Forward stored packed-cargo modules and entity id from deploy and module clients
  - Regenerate parity fixtures and fix the hauler stats test for the T2 Hauler catalog
  - Update stale SDK derivation tests for the re-keyed stats and gatherer recipe
  - Update SDK gather-duration tests for the per-gather setup cost
  - Mirror socket tier caps, the flex-socket tax, T2 content, and the Prospector in the SDK
  - Mirror the per-gather setup cost in the SDK gather duration
  - Add compareByStars star-quality sort helper
  - Carry occupant type on cluster cell wire
  - Include tier in StratumInfo derivation result
  - Floor gather duration and energy in SDK mirror
  - Added swaptile
- Updated dependencies [130d1bf]
  - @shipload/oracle@0.0.1-next.36
  - @shipload/sdk@1.0.0-next.46

## 1.0.0-next.49

### Patch Changes

- 579f6f7: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Add station cluster commands to CLI
  - Update snapshots and tests for T1 recipe rebalance
  - Rename modules and entities in CLI test assertions
  - Add station cluster support to SDK
  - Rebalance T1 recipe stat pairings
  - Allow zero cargo capacity entities
- Updated dependencies [579f6f7]
  - @shipload/oracle@0.0.1-next.35
  - @shipload/sdk@1.0.0-next.45

## 1.0.0-next.48

### Patch Changes

- 7be0a0d: - Update snapshots and tests for T1 recipe rebalance
  - Remove dead capability color keys
  - Rename modules and entities to new display names
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Add station cluster commands to CLI
  - Rename modules and entities in CLI test assertions
  - Add station cluster support to SDK
  - Rebalance T1 recipe stat pairings
  - route indexer cluster deltas to entity subscribers
  - Update projection fixture catalog hashes
  - Mirror station hub recipe and exclude it from plot build methods
- Updated dependencies [7be0a0d]
  - @shipload/oracle@0.0.1-next.34
  - @shipload/sdk@1.0.0-next.44

## 1.0.0-next.47

### Patch Changes

- 56e5e24: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Dedupe stat coverage tuples for multi-source mappings
  - Always carry producer on capability mappings
  - Add sendAsset transfer action
  - Add source qualifier to ambiguous stat mappings
  - Mirror unwrap timing and fits from the contract
  - Remove T2 recipes
  - Re-export nearby wormholes
- Updated dependencies [56e5e24]
  - @shipload/oracle@0.0.1-next.33
  - @shipload/sdk@1.0.0-next.43

## 1.0.0-next.46

### Patch Changes

- 164280a: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Test fixes after recipe changes
  - Add box and sync scan wasm entrypoints and route the CLI through them
  - Pass entity ids to demolish/undeploy builders and hint pending resolve
  - Add player roster and entity census commands to the CLI
  - Mirror gatherer Resin re-key in SDK
  - Share box-scan marshalling and skip the result copy
  - Resync scan wasm base64 after debug strip
- Updated dependencies [164280a]
  - @shipload/oracle@0.0.1-next.32
  - @shipload/sdk@1.0.0-next.42

## 1.0.0-next.45

### Patch Changes

- bdf4b6e: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Recipe output improvements
  - Add recipe where-used and demand analysis to the CLI
  - Test fixes
  - Increased resource deposit sizes (20x to 2x) + spawn rates (2x)
  - Replace non-null assertions in route-planner test
  - Add @shipload/sdk/scan wasm loader subpath
  - Update yield-rate tests for 0.8x spawn rate
  - Lower deposit spawn rate to 0.8x
- 039862e: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Recipe output improvements
  - Add recipe where-used and demand analysis to the CLI
  - Test fixes
  - Increased resource deposit sizes (20x to 2x) + spawn rates (2x)
  - Update yield-rate tests for 0.8x spawn rate
  - Lower deposit spawn rate to 0.8x
- Updated dependencies [bdf4b6e]
- Updated dependencies [bdf4b6e]
- Updated dependencies [039862e]
  - @shipload/oracle@0.0.1-next.31
  - @shipload/sdk@1.0.0-next.41

## 1.0.0-next.44

### Patch Changes

- 74c1205: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Recipe output improvements
  - Add recipe where-used and demand analysis to the CLI
  - Test fixes
  - Increased resource deposit sizes (20x to 2x) + spawn rates (2x)
  - Allow routing to wormhole mouths
  - Reverse the deposit-size multiplier in tierOfReserve
- Updated dependencies [74c1205]
  - @shipload/oracle@0.0.1-next.30
  - @shipload/sdk@1.0.0-next.40

## 1.0.0-next.43

### Patch Changes

- 0b170aa: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Added mass driver/catcher support
  - Fixed test data
  - Rebalancing engine stats
- Updated dependencies [0b170aa]
  - @shipload/oracle@0.0.1-next.29
  - @shipload/sdk@1.0.0-next.39

## 1.0.0-next.42

### Patch Changes

- 90149b1: - Fixed snapshots
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Mirror crafter conductivity re-key in SDK
  - Battery and Cargo Bay module reworks
  - Export MAX_LEGS as the shared route-planner hop cap
- Updated dependencies [90149b1]
  - @shipload/oracle@0.0.1-next.28
  - @shipload/sdk@1.0.0-next.38

## 1.0.0-next.41

### Patch Changes

- 140c1ed: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Abstracted route planner for webapp to use
- Updated dependencies [140c1ed]
  - @shipload/oracle@0.0.1-next.27
  - @shipload/sdk@1.0.0-next.37

## 1.0.0-next.40

### Patch Changes

- db1e703: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Include hauler calculations in group travel
  - Replace Entity worker getters with per-lane rollup helpers
  - Clamp worker rollups, widen gather energy, map both depth errors
  - Migrate SDK and CLI to per-lane worker capabilities
  - Drop capacity attribution from the reserved entity hull slot
  - Resolve entity capacity from raw stat slots for seeded entities
  - Sync SDK tests and fixtures with current contract model
  - Show container capacity in NFT descriptions and name the Factory entity
  - Fix SDK tests for the structure-balance recipe and capacity changes
  - Mirror T1 structure-balance capacity model in the SDK
  - Export coordinate data
  - Center coordinate addresses on the origin with signed local
  - Add wormhole-over-system precedence parity test
  - Add coordinate address encoder and SDK accessor
  - Add derivation and wormhole parity fixture replays
- Updated dependencies [db1e703]
  - @shipload/oracle@0.0.1-next.26
  - @shipload/sdk@1.0.0-next.36

## 1.0.0-next.39

### Patch Changes

- 0adee83: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Clarify outgoing transfers text
  - Add TaskType.TRANSIT and grouptransit builder
  - Add getdistance action helper
  - Add coordinate addressing
  - Add cancelEligibility helper for task cancellation
  - add deterministic two-way wormholes
- Updated dependencies [0adee83]
  - @shipload/oracle@0.0.1-next.25
  - @shipload/sdk@1.0.0-next.35

## 1.0.0-next.38

### Patch Changes

- fdc5896: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - added cli command for resolveall
  - Mirrored instant claimplot from contract
  - Updates for entity deploy
  - Show builder type and name in finalizer picker
  - Support live entity subscriptions
  - Only resolve hold counterparts a lookup confirms are resolvable
  - Support for resolveall action
- Updated dependencies [fdc5896]
- Updated dependencies [2cc3067]
  - @shipload/oracle@0.0.1-next.24
  - @shipload/sdk@1.0.0-next.34

## 1.0.0-next.37

### Patch Changes

- cb148e2: - Test fixes
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Mirrored instant claimplot from contract
  - Updates for entity deploy
  - Simplifying T1 dual-input recipes
  - NFT Entity Wrap
  - Rebalanced load/unload mechanics (mirror from contract)
  - Fix gathering rate calculation
- Updated dependencies [cb148e2]
  - @shipload/oracle@0.0.1-next.23
  - @shipload/sdk@1.0.0-next.33

## 1.0.0-next.36

### Patch Changes

- d5d36b3: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Mirroring contract changes, transfer removal, holds/load/unload added
  - Updating distances and formatting
- Updated dependencies [d5d36b3]
  - @shipload/oracle@0.0.1-next.22
  - @shipload/sdk@1.0.0-next.32

## 1.0.0-next.35

### Patch Changes

- 686b51b: - Formatting
  - Basic entity icons
  - Added placeholder/concept component icons
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Updating distances and formatting
  - Allowing empty names by flag (for foundcompany)
- Updated dependencies [686b51b]
  - @shipload/oracle@0.0.1-next.21
  - @shipload/sdk@1.0.0-next.31

## 1.0.0-next.34

### Patch Changes

- 9f79eb3: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Updating distances and formatting
  - Support for new rename action
- Updated dependencies [9f79eb3]
  - @shipload/oracle@0.0.1-next.20
  - @shipload/sdk@1.0.0-next.30

## 1.0.0-next.33

### Patch Changes

- 0e659af: - Title additions to SVGs
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Subtraction helper
- Updated dependencies [0e659af]
  - @shipload/oracle@0.0.1-next.19
  - @shipload/sdk@1.0.0-next.29

## 1.0.0-next.32

### Patch Changes

- 376e450: - Stat ratings on image/item SDKs
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Updating mappings/tests
  - Mirrored stat rename + rebalance from contract
  - Stat ratings for stat rolls
- Updated dependencies [376e450]
  - @shipload/oracle@0.0.1-next.18
  - @shipload/sdk@1.0.0-next.28

## 1.0.0-next.31

### Patch Changes

- ef41843: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Added support for multi-lane schedules
  - Add retarget action
  - Add Loader quantity capability attribute
- Updated dependencies [ef41843]
  - @shipload/oracle@0.0.1-next.17
  - @shipload/sdk@1.0.0-next.27

## 1.0.0-next.30

### Patch Changes

- bfcb67f: - ItemCell quantity adjustments
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Increase energy values to uint32
  - Added route planner to cli
  - Fixed cargo mass projection for gather/craft
  - Updated generated contracts
  - Claim action helper
  - Fixed T10 max depth
  - Handle plot reservations in schedule
  - Removed unused loading logic
- Updated dependencies [bfcb67f]
  - @shipload/oracle@0.0.1-next.16
  - @shipload/sdk@1.0.0-next.26

## 1.0.0-next.29

### Patch Changes

- 26fc4af: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Pass atomicassets contract for queries
  - Customizable Atomic contract names + helpers
  - Balancing energy capacity to allow basic module crafting
  - Add reserve type
  - Schedule utilities for plot entities
- Updated dependencies [26fc4af]
  - @shipload/oracle@0.0.1-next.15
  - @shipload/sdk@1.0.0-next.25

## 1.0.0-next.28

### Patch Changes

- b541649: - Icons
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Balancing energy capacity to allow basic module crafting
  - Adding time component to getStrata call
- Updated dependencies [b541649]
  - @shipload/oracle@0.0.1-next.14
  - @shipload/sdk@1.0.0-next.24

## 1.0.0-next.27

### Patch Changes

- 2f38701: - Updating mock data
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Balancing energy capacity to allow basic module crafting
- Updated dependencies [2f38701]
  - @shipload/oracle@0.0.1-next.13
  - @shipload/sdk@1.0.0-next.23

## 1.0.0-next.26

### Patch Changes

- a355f3b: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Added energy projection + construction fixes
- Updated dependencies [a355f3b]
  - @shipload/oracle@0.0.1-next.12
  - @shipload/sdk@1.0.0-next.22

## 1.0.0-next.25

### Patch Changes

- 93b133b: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Better oracle error handlers
  - Construction helpers
- 5609cef: - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Better oracle error handlers
  - Fixing tests
  - Construction helpers
- Updated dependencies [93b133b]
- Updated dependencies [5609cef]
  - @shipload/oracle@0.0.1-next.11
  - @shipload/sdk@1.0.0-next.21

## 1.0.0-next.24

### Patch Changes

- a400323: - Redesign item-renderer cards
  - Standardized resource mass and recipe changes
  - Multi-oracle epoch system
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Use prebuilt client instead of making a new one
  - Updating NFT calls + contract renames
  - supporting msig protocol
  - removed claimstarter action
  - Migrating contract names
  - Changed id to builder_id for clarity
  - Added claimplot/buildplot actions
  - Remove note field from oracle registry
  - Entity capability projection
  - Updating tests
  - Token/nft additional fields
  - Update mass capacities
- Updated dependencies [a400323]
  - @shipload/oracle@0.0.1-next.10
  - @shipload/sdk@1.0.0-next.20

## 1.0.0-next.23

### Patch Changes

- c5b0a2f: - Stats/recipe compaction from contract
  - Remove loader quantity copy
  - Adjusted entity mass capacities
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Adding Plot + Linting
  - Add ConstructionManager and plot kind support
  - Add epoch divergence warning
  - Use SDK location formatter
  - Adding item_id from the entity_type
  - Update recipes.json
  - Add item build method helpers
  - Support for build/claim plot actions
- Updated dependencies [c5b0a2f]
  - @shipload/sdk@1.0.0-next.19

## 1.0.0-next.22

### Patch Changes

- dd9e222: - Mirror T1 standardization in SDK and CLI
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Handle regenerating reserves
  - Mass-based deposit tiers
- Updated dependencies [dd9e222]
  - @shipload/sdk@1.0.0-next.18

## 1.0.0-next.21

### Patch Changes

- c50610d: - Removed gather speed, setup time, modified richness, and added battery
  - Component rename/simplification pass
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Updated NFT actions to use new pairs from contract
  - more user friendly cargo errors
  - Added battery module
- Updated dependencies [c50610d]
  - @shipload/sdk@1.0.0-next.17

## 1.0.0-next.20

### Patch Changes

- cc2b1e9: - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Adding snapshot commands + NFT mint refactor
  - Adding in template_id
  - Switched to dual-action NFT deploy/unwrap pattern
- Updated dependencies [cc2b1e9]
  - @shipload/sdk@1.0.0-next.16

## 1.0.0-next.19

### Patch Changes

- 001e375: - Reducing current item prefix/adjectives to just resources
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Fixed name differences in tests
  - Removing entity type guards from most commands
  - recharge/auto-recharge on more commands
  - add --all and --from flags to cancel command
  - Crafting recharge/auto
  - Broaden cannot cancel error message
  - Fix worker bundling w/ bun binary
- Updated dependencies [001e375]
  - @shipload/sdk@1.0.0-next.15

## 1.0.0-next.18

### Patch Changes

- 7a023b9: - add location, tier suffix, and scaled mass
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Update config.test.ts
  - updating defaults
  - Add nft list and unwrap commands to shiploadcli
  - Unify SDK entity model around Entity class (#3)
  - Update prose references for indexer/webapp rename
  - Update catalog sync paths for contracts rename
  - projecting cargo for inventory views
  - Require loaders for deploy + wrap param change
  - Standardizing item/stack/qty format
  - Fixed/simplified transact methods
  - using projected coordinates for gather/deploy
  - Formatting
  - Entity header for track (and others)
  - Better log-like formatting
  - Moved powercell to regolith to mirror contract
- Updated dependencies [7a023b9]
  - @shipload/sdk@1.0.0-next.14

## 1.0.0-next.17

### Patch Changes

- 0ab0ad2: - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Unify SDK entity model around Entity class (#3)
  - Update prose references for indexer/webapp rename
  - Update catalog sync paths for contracts rename
  - projecting cargo for inventory views
  - Require loaders for deploy + wrap param change
  - Standardizing item/stack/qty format
  - Fixed/simplified transact methods
  - using projected coordinates for gather/deploy
  - Formatting
  - Entity header for track (and others)
  - Better log-like formatting
  - Export parity test code independently
- Updated dependencies [0ab0ad2]
  - @shipload/sdk@1.0.0-next.13

## 1.0.0-next.16

### Patch Changes

- 0b3fd04: - Update prose references for indexer/webapp rename
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Unify SDK entity model around Entity class (#3)
  - Update catalog sync paths for contracts rename
  - projecting cargo for inventory views
  - Require loaders for deploy + wrap param change
  - Standardizing item/stack/qty format
  - Fixed/simplified transact methods
  - using projected coordinates for gather/deploy
  - Formatting
  - Entity header for track (and others)
  - Better log-like formatting
  - Add projection cross-validation
  - bunx rollup instead of local to fix cf build
  - Update atomicdata.ts
- Updated dependencies [0b3fd04]
  - @shipload/sdk@1.0.0-next.12

## 1.0.0-next.15

### Patch Changes

- c8d3c24: - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Fixed/simplified transact methods
  - using projected coordinates for gather/deploy
  - Formatting
  - Entity header for track (and others)
  - Better log-like formatting
  - Renaming entity classes + adding nexus
  - Added int32 type for nft data
  - Standardizing entity errors/messaging
  - Add new Factory entity
- Updated dependencies [c8d3c24]
  - @shipload/sdk@1.0.0-next.11

## 1.0.0-next.14

### Patch Changes

- 7659788: - Regen item-renderer snapshots after density un-inversion
  - Makefile updates
  - Add script to preseed secret
  - Update Dockerfile
  - Migrated shipload/oracle into toolkit
  - Improved track component readability
  - Removed entity type plumbing
  - Removed entity type + location entity
  - Nexus now entity + sequence remove
  - SDK updates for extractor + entity refactor
  - Added --entity to stratum call
  - Un-inverted density stats
  - Exporting entity traits (signifying modules)
- Updated dependencies [7659788]
  - @shipload/sdk@1.0.0-next.10

## 1.0.0-next.13

### Patch Changes

- 04e90dc: - add/rm module for all capable entities
  - Exporting entity traits (signifying modules)

## 1.0.0-next.12

### Patch Changes

- 806d22c: - Formatting
  - add player `wait` command
  - Improved help for `wait` command
  - Better error handling/messaging
  - Catching invalid module index input params
  - Module slot index on entity header
  - Remove extra references to NFTs
  - register refrshentity cli verbs
  - add refrshentity cli command
  - Use tables in find + show stats
  - Added module slot amplifiers
  - Revamped locations to use table
  - Updated contract
  - Added Extractor to SDK
  - Bug fix on stats input
  - add refrshentity sdk helper
  - Switched to show cargo changes
  - Simplified Cargo Additions
- Updated dependencies [806d22c]
  - @shipload/sdk@1.0.0-next.9

## 1.0.0-next.11

### Patch Changes

- f498e6b: - Switched to show cargo changes
  - Simplified Cargo Additions

## 1.0.0-next.10

### Patch Changes

- 9bd89f2: - Cargo Projection for scheduling tasks
  - Mirroring new entity classes from contract
  - Various misc tweaks based on feedback
  - derive ship-tasks per-row status
  - Task names + times on track
  - mirror MIN_TRANSFER_DISTANCE clamp in sdk
- Updated dependencies [9bd89f2]
  - @shipload/sdk@1.0.0-next.8

## 1.0.0-next.9

### Patch Changes

- 6cd0cb0: - Formatting
  - extract cli cargo-build helpers shared across action commands
  - add debug drain-schedules command for pre-redeploy schedule cleanup
  - reshape cli cargo actions around cargo_ref/cargo_item
  - extend --estimate ergonomics across cli actions
  - drop craft --input deprecation listener
  - rename strata column Avail to Reserve
  - add show subcommand for entity --json
  - coerce stats to string in --json output
  - blend --estimate shows output stack
  - grouptravel --wait renders all participants
  - craft --input migration error
  - rename transfer stats positional to stack-id
  - reserve/richness units in cli
  - resources alias for strata
  - Reduced limit and added entity type resolution helper
  - Entity history formatting/direction
  - Standardizing auto-resolve
  - drop sdk location_epoch derivation removed from contract
  - reshape sdk action helpers around cargo_ref/cargo_item
  - regenerate sdk server contract from cargo-ref unification ABI
  - fix sdk catalog-sync default path for monorepo layout
  - removing dual item labels
- Updated dependencies [6cd0cb0]
  - @shipload/sdk@1.0.0-next.7

## 1.0.0-next.8

### Patch Changes

- 2c7eaad: - Reworked location types to mirror contract
- Updated dependencies [2c7eaad]
  - @shipload/sdk@1.0.0-next.6

## 1.0.0-next.7

### Patch Changes

- 70bd1b4: - fix track view
  - fixed connection path
  - wider bad data catch

## 1.0.0-next.6

### Patch Changes

- c440fd3: - Fix baseline TS errors blocking CI
  - Migrate image-renderer to workspace and vendor resvg wasm
  - Unified biome for lint/format + format run
  - Formatting
  - track fleet view
  - TUI plumbing for fleet view
  - SDK gather depth mirroring
  - undeploy / wrapentity / demolish
  - unified entity status display across commands
  - Implementing T4-10 mass + depths
  - task index -1 for when past completion
  - owner-scoped data subscriptions
  - smoothing flight paths
  - pass on hauler small tasks (abbreviation + nft description)
- Updated dependencies [c440fd3]
  - @shipload/sdk@1.0.0-next.5

## 1.0.0-next.5

### Patch Changes

- Cargo/Items/Recipes UI improvements, entity history, debugging tools, adnd capabilities updates
- Updated dependencies
  - @shipload/sdk@1.0.0-next.4

## 1.0.0-next.4

### Patch Changes

- Cargo rework + warp + module add/remove
- Updated dependencies
  - @shipload/sdk@1.0.0-next.3

## 1.0.0-next.3

### Patch Changes

- websocket connection improvements + cli item input fixes
- Updated dependencies
  - @shipload/sdk@1.0.0-next.2

## 1.0.0-next.2

### Patch Changes

- Updating package.json for consumers
- Updated dependencies
  - @shipload/sdk@1.0.0-next.1

## 1.0.0-next.0

### Patch Changes

- Initial release test flow
- Updated dependencies
  - @shipload/sdk@1.0.0-next.0

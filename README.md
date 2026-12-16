# Battleship AI

A browser-only terminal Battleship game. Both fleets are placed automatically. You shoot first, hits and sinks let you shoot again, and misses pass the turn. Sinking a ship reveals the water around it.

Both modes use the built-in bot. The **AI** control beside the title stays **OFF** and shows development status without changing the match.

## Run with Docker Compose

From this directory, run `docker compose up --build -d` and open [http://localhost:8081](http://localhost:8081). Compose listens on all IPv4 interfaces; from another server, use `http://<server-ip>:8081` and allow that port through the firewall if needed. If port 8081 is busy, choose another with `BATTLESHIP_PORT=8082 docker compose up --build -d`.

The container builds and serves the production site; rebuild after editing the source. Stop it with `docker compose down`.

## Run locally

Use Node.js 22.18+ (22.x) or 24+. Run `npm ci` and `npm run dev`, then open the URL Vite prints. `npm run check` type-checks and runs the tests; `npm run build` produces the static site.

## Terminal commands

- `A:5` fires at column A, row 5 on the active layer (always the surface in Classic). Coordinates are case-insensitive.
- `level up` moves one layer toward the surface; `level down` moves one layer deeper. These commands are only available in Submarine mode and never consume a turn.
- `help` lists the commands for the active mode, just like the **help** button in **Commands & help**.
- `restart` opens **New match** with the active mode selected. Only **Start match** replaces the current game. **Cancel** or Escape leaves it intact.

Use **New match** in the header to switch modes or start over. The header shows the current mode, not the choice you are previewing in the dialog.
Open **Game modes · Classic & Submarine** below the header for gameplay rules. **Commands & help** explains terminal input.

On a phone, use **Enemy waters** and **Your fleet** to switch boards. Each button shows the number of ships still afloat. Tap an unexplored enemy cell to select it, then tap **Fire** to confirm. The symbol legend appears below both boards; the enemy fleet display appears only below **Enemy waters**. Open **Commands & help** for the coordinate prompt and command buttons.

On wider screens, click a cell in **Enemy waters** to fire immediately in Classic or select it in Submarine. In **Commands & help**, enter a coordinate and press Enter or **Run** to fire directly. With the board focused, use the arrow keys to move and Enter or Space to activate a cell. `#` is a ship, `X` a hit, `•` known water, and `@` a sunk ship. Unexplored cells are blank.

Your board outlines each ship in blue while it is afloat and pink once it sinks. The enemy fleet display counts ships still afloat. Filled icons are ships still in play, including partially hit ships; outlined icons are sunk ships. The icons are grouped by length.

Shot history groups each player's shots by numbered turn. The latest turn is highlighted at the bottom, and the panel follows new shots when you're at the bottom. It sits alongside the boards on desktop and is collapsed below the game on a phone. The latest shot appears under the turn indicator in both layouts. Command feedback appears next to the prompt.

## Submarine mode

Choose **Submarine** in the **New match** dialog, then select **Start match**. Every new match starts at the surface.

| Layer | Vessels per side (lengths in cells) | Mines per side |
| --- | --- | ---: |
| 0 Surface | Classic fleet: 4, 3, 3, 2, 2, 2, 1, 1, 1, 1 | 0 |
| −1 Shallow | 3, 2, 2 | 2 |
| −2 Deep | 3, 2 | 3 |

Select a depth, choose an enemy cell, and press **Fire**. The terminal coordinate prompt also fires at the selected depth. Each layer has its own shot record. `◆` is a submarine and `✦` is a mine. Each mine triggers once, ends the attacker's turn, and costs them their next turn. Both the trigger and the skipped turn appear in history. Sinking all ships and submarines wins; mines don't count toward victory. The enemy fleet summary shows the surface ships, submarines across all depths, and armed mines. Outlined hulls are sunk, and hollow mine symbols have triggered.

## Opponent strategy

Implement `Strategy` from [`src/strategy.ts`](./src/strategy.ts): `(enemyBoard, legalTargets) => Target`. The visible board is read-only and row-major, with 100 cells per layer in surface-to-deep order. Submarine targets include `depth`; Classic targets use `{ row, col }` only. Row and column indices are zero-based. Return one of the legal targets; the strategy receives neither the hidden fleet nor the full game state. `classicStrategy(random)` and `new Game(random)` accept an optional RNG returning a number in `[0, 1)` for seeded runs.

# Hostile Takeover

Hostile Takeover is a small pixel-art, two-player competitive tower builder about two companies trying to bury each other. The city starts calm: blue skies, a quiet street, two lobbies. Then you build up, fill your floors with staff, and start launching the mail at your rival until their lobby falls.

The game is open source and self-hostable. It is built to run on a Raspberry Pi and to scale out later.

## Current Release

The current release is an early, playable multiplayer build. Open the link, wait for a second player, and the match starts: Blue on the left, Red on the right. Last company standing wins.

## Features

- Real-time two-player matches on an authoritative server
- A 3-cell-wide building grid that stacks with no height limit. Rooms are 1–3 cells wide and need more than half their width supported
- Cash and staff economy: staff earn at desks (and escape to the lobby when their room is destroyed), higher floors pay more, coffee rooms boost the desks around them, recruiting rooms bring in new staff (each looks after 6)
- Attack rooms that fire paper straight across (Print Room, then the three-floor Copy Center), lob snacks a few floors up or down (Break Room) or send drones anywhere (Mailroom). Firewalls (then Server Farms) bolt onto your outermost room and burn up anything that flies into them until they burn out (100 papers, or 250 for a Server Farm); Security (then the Control Room) foams snacks and drones out of the air. Attacks and defences open with the market at 1:30. Build six of a tier to unlock the next; towers collapse when their supports are destroyed
- Play the tutorial, the computer on Easy, Normal or Hard, a quick match against whoever is waiting, or a private match with a 4-letter code. Your tower is always on the left; against the computer, Esc pauses
- Attack and defence rooms need staff to run them; staff fill your tower from the bottom up
- Every match is logged to `logs/`; `pnpm report` summarises recent games and checks each replays exactly from its seed
- A 90-second calm before the opening bell, click-to-target rival rooms, insurance payouts on lost rooms, and a bailout discount when you fall 3+ floors behind
- One art asset per room with a team-colour mask, tinted Blue or Red
- Little staff who work at their desks and wander to the water cooler and coffee machine
- A city street with traffic and the odd police car, flat side-on skyline layers, and a sky that darkens as towers climb
- Synthesised sound effects and a three-phase soundtrack that intensifies as the match goes on
- Mouse, trackpad, keyboard and touch controls

## Tech Stack

- [PixiJS 8](https://pixijs.com/) for rendering
- TypeScript and Vite for the browser client
- Node.js and [ws](https://github.com/websockets/ws) for the game server
- A pnpm workspace with three packages: `shared`, `server` and `client`

The server owns all game state. It steps the shared simulation at 20 Hz and sends snapshots to both players at 10 Hz. Browsers send build orders and draw what they are told. They also run the same rules locally, so your own builds appear the instant you click.

## Run Locally

Use Node.js 24 or newer, which runs the server's TypeScript directly.

```sh
pnpm install
pnpm build
pnpm start
```

Open [http://localhost:8090](http://localhost:8090) in two tabs to play against yourself.

For client development with hot reload, keep `pnpm start` running and in another terminal run:

```sh
pnpm dev:client
```

Vite proxies the game socket to the server on port 8090.

Add `?debug` to the URL to expose the match and camera on `window.__g` and `window.__view`.

## Controls

- **1–6** — pick a room to build, then click a highlighted spot on your tower
- **Esc / right-click** — stop placing
- **F** — jump to your tower
- **M** — sound on or off
- **Mouse** — drag to pan, scroll wheel to zoom
- **Trackpad** — two-finger scroll to pan, pinch to zoom
- **WASD / arrow keys** — pan
- **Touch** — tap a card then tap your tower; drag to pan, pinch to zoom

Hover any button, card or room for what it does and what it costs.

## Host With Docker

Every push to `main` builds an ARM64 and AMD64 image and publishes it to `ghcr.io/alexanderheffernan/hostiletakeover`. The Compose service carries a Watchtower label, so a host running Watchtower picks up each new image on its own.

```sh
docker compose up -d
```

To build and run your own image instead:

```sh
docker build --build-arg LAST_UPDATE="$(git log -1 --format=%cI)" -t hostile-takeover:latest .
HOSTILE_TAKEOVER_IMAGE=hostile-takeover:latest docker compose up -d
```

The service binds to `127.0.0.1:3012` by default and keeps its data (match logs and the bankrupted count) in the `hostile-takeover-data` volume. Override the host port with `HOST_PORT`.

Useful commands:

```sh
docker compose logs -f hostile-takeover
docker compose pull
docker compose up -d
docker compose down
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8090` (`3000` in Docker) | HTTP and WebSocket port |
| `STATIC_DIR` | `packages/client/dist` | Built client the server serves |
| `DATA_DIR` | `data/` (`/data` in Docker) | Persistent stats, such as companies bankrupted |
| `LOG_DIR` | `logs/` (`/data/logs` in Docker) | Match logs, one JSON-lines file per match, for `pnpm report` |
| `LAST_UPDATE` | latest commit date | When this version went out, shown on the title screen |
| `CHANGELOG_REPOSITORY` | `AlexanderHeffernan/HostileTakeover` | Repository queried for the change log |
| `GITHUB_TOKEN` | unset | Optional token for higher GitHub API limits |
| `LOGS_TOKEN` | unset | Key (32+ characters) that unlocks `/api/logs`, for `pnpm logs`; the endpoint is off without it |

## Scripts

- `pnpm build` — build the client
- `pnpm start` — run the game server and serve the built client
- `pnpm dev:client` — run the Vite development client
- `pnpm test` — run the rule and matchmaking tests
- `pnpm typecheck` — check every package
- `pnpm logs` — download the live server's match logs into `logs/` (needs `LOGS_TOKEN`), then `pnpm report`

## Project Layout

- `packages/shared/` — the match rules as a pure simulation, and the network protocol
- `packages/server/` — matchmaking, the match clock, and static hosting
- `packages/client/` — the PixiJS view, interface, input and sound
- `art/out/` — runtime-ready art and music, served as the client's public folder
- `art/raw/` — source images the art was made from
- `art/tools/` — the pixel-art pipeline scripts

## Art Pipeline

Every image starts as an image-model render on a flat magenta background. `art/tools/pipeline.py` then crops it, finds the implied pixel grid with the open-source Pixel Art Fixer, rebuilds one colour per cell, and keys out the background. Rooms share a stamped shell so they join cleanly when stacked or placed side by side. Team colours are drawn in cyan and split into a separate mask that the game tints.

## Contributing

Contributions and issue reports are welcome. Before opening a pull request, run:

```sh
pnpm typecheck
pnpm test
pnpm build
```

## Credits

- **Alexander Heffernan** — creator, developer, game designer, and pixel-art pipeline direction
- Original music generated with [Suno](https://suno.com/)
- Built with PixiJS and open-source web tooling

Hostile Takeover is not affiliated with or endorsed by Suno.

## License

The source code and documentation are available under the [MIT License](LICENSE) © 2026 Alexander Heffernan. The music in `art/out/audio` is excluded from the MIT License; see [Asset Licensing](ASSET-LICENSES.md). The repository as a whole is therefore not offered under a single license.

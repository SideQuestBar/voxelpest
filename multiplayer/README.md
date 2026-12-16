# Multiplayer server (`multiplayer/`)

Lets the viewer's visitors see each other: whoever walks, drives or flies shows to the others nearby as a walker, their
vehicle or their aircraft, and a chip in the viewer's bar counts everybody connected. There are no names, no chat and
no accounts, and no collisions between visitors. It is a third deployment, on a machine and subdomain of its own; the
viewer only needs its address.

```
./bv multiplayer            # here, on ws://localhost:8787 (restarts when server.ts changes)
MULTIPLAYER_URL=ws://localhost:8787 ./bv web      # the viewer, connected to it: open it in two windows
./bv multiplayer test       # type-check and the tests (real WebSockets against a server on a spare port)
./bv multiplayer build      # build/multiplayer/server.js: one file, run by `bun server.js`
./bv publish-multiplayer    # build, upload, restart (settings: ~/.config/voxelpest/multiplayer.env)
```

Or as a Docker image, built and pushed by GitHub Actions, for Coolify or any Docker host: below, under As an image.

## Hosting it

One [Bun](https://bun.sh) process, one file, no database, nothing on disk. It needs little: every visitor near others
costs a few kilobytes a second, and the CPU work is copying 36 bytes.

1. Copy `multiplayer.env.example` to `~/.config/voxelpest/multiplayer.env`: the host (`MP_HOST`, an ssh target with
   Docker and its compose plugin), the directory, and `ALLOWED_ORIGINS` (the website's address).
2. `./bv publish-multiplayer`. It uploads `server.js`, `docker-compose.yml` and `.env`, and starts the container
   (`voxelpest-multiplayer`, Bun's Alpine image, read-only, no privileges), listening on `127.0.0.1:8787`.
3. Put HTTPS in front of it: the website is served over https, and browsers only let such a page open `wss://`. Any
   proxy that passes WebSockets will do. Caddy, with the subdomain pointing at the machine:

   ```
   play.example.com {
       reverse_proxy 127.0.0.1:8787
   }
   ```

   nginx:

   ```
   location / {
       proxy_pass http://127.0.0.1:8787;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header X-Real-IP $remote_addr;
       proxy_read_timeout 120s;
   }
   ```

   Keep `TRUST_PROXY=true` then, so the limit per address counts the visitors' addresses and not the proxy's. Or no
   proxy at all: `TLS_CERT` and `TLS_KEY` (files under `certs/` on the host), `MP_BIND=0.0.0.0`, `MP_PORT=443`, and the
   server answers `wss://` itself. Cloudflare's proxy works too (WebSockets are on by default), at the price of a hop:
   for the least delay, a DNS-only record straight to the machine is better.
4. Tell the viewer: `MULTIPLAYER_URL=wss://play.example.com` in `web.env` (or the repository's Actions variable of
   that name), then `./bv publish-web`. Without it the viewer has no multiplayer and connects nowhere.

### As an image (Coolify, or any Docker host)

`multiplayer/Dockerfile` makes a self-contained image: the bundled server in Bun's Alpine image, nothing mounted,
no state, settings from the environment. `.github/workflows/multiplayer.yml` type-checks and tests the server,
builds the image, starts it once to see `/status` answer, and pushes it for amd64 and arm64 to
`ghcr.io/sidequestbar/voxelpest-multiplayer` (`latest` from master, `sha-<commit>`, and `1.2.3` / `1.2` on a version
tag) whenever a push to master touches `multiplayer/` or `web/src/net/protocol.ts`, on a `v*` tag, or by hand.
Pull requests are built and tested, not pushed. By hand: `docker build -f multiplayer/Dockerfile -t
voxelpest-multiplayer .` from the repository's root (the context must hold the protocol; `Dockerfile.dockerignore`
sends only the two files).

On [Coolify](https://coolify.io):

1. New resource > Docker Compose Empty, paste `docker-compose.coolify.yml` (or a Git-based Docker Compose resource
   pointed at that file). The package on GHCR must be public (its settings on GitHub, once), or the server needs a
   registry login.
2. Give the `multiplayer` service its domain with the port, `https://play.example.com:8787` (DNS pointing at the
   Coolify server); Coolify's proxy does the certificate and passes the WebSocket upgrade. No port is published on the
   host.
3. Fill in `ALLOWED_ORIGINS` (required); `TRUST_PROXY` is already true, `MAX_CLIENTS` and `MAX_PER_IP` keep their
   defaults. Deploy.
4. To redeploy on every new image: the resource's deploy webhook as the Actions variable `COOLIFY_WEBHOOK` and an
   API token with the deploy permission as the secret `COOLIFY_TOKEN`; the workflow calls it after a push. Pin a
   version instead with `IMAGE_TAG` (e.g. `sha-1a2b3c4`) in the resource's environment.
5. The viewer: `MULTIPLAYER_URL=wss://play.example.com`, as in step 4 above.

Without Docker: copy `build/multiplayer/server.js` anywhere and run `PORT=8787 ALLOWED_ORIGINS=https://… bun server.js`
under whatever keeps processes alive (a systemd unit, say).

`GET /status` answers `{"online": 12, "playing": 7, "max": 2000}` (CORS open): connected, and of those out in the city
rather than over the map.

| Setting | Default | |
| --- | --- | --- |
| `PORT`, `HOST` | 8787, 0.0.0.0 | where it listens (in the container: fixed; `MP_PORT`, `MP_BIND` map it on the host) |
| `ALLOWED_ORIGINS` | any | the pages allowed to connect, by origin, comma-separated. The desktop app is `voxelpest://localhost`, the phone app `https://localhost` (Android) and `capacitor://localhost` (iOS) |
| `MAX_CLIENTS` | 2000 | connections in all; more are refused (503) |
| `MAX_PER_IP` | 12 | connections per address (429) |
| `TRUST_PROXY` | false | read the address from `CF-Connecting-IP`, `X-Real-IP` or `X-Forwarded-For` |
| `TLS_CERT`, `TLS_KEY` | none | serve `wss://` directly |

## How it works

**The server is a relay with no clock of its own.** A visitor sends its state 30 times a second while anything about
it changes, once a second otherwise: 36 bytes (`web/src/net/protocol.ts`, shared by both sides: what it is, where,
which way it faces as a quaternion, its velocity, a few flags, the sender's own clock at that instant, and a tag: the
numbers of its nickname's two words and of its colour, `web/src/net/names.ts`; no text is ever sent). The server
checks its size and that its numbers are numbers, appends the sender's id and passes it on at once. It never waits
for a tick to batch things, so it adds no delay; it never simulates anything, so nothing can disagree with it.

**Nobody receives the whole city.** The map is cut into squares of 1024 m, each a publish/subscribe topic (Bun's
native ones). A visitor's states go to its own square's topic, and it listens to that square and the eight round it;
whoever comes near is first sent where everybody there last was, so parked cars appear at once. Somebody watching
the map has no body but tells the server what the map looks at, and hears the people there like a neighbour; of
everybody else on the map it is sent a state five times a second each (the `far` topic: every state that is a
fifth of a second after the last one sent there, and at once a change of body or a jump), enough to see them move
from above. The traffic so follows how many people are near each other, plus a sixth of a neighbour's per watcher.

**Who is here.** A viewer may ask (once a second at most) and is sent everybody's id, tag and what they are: the
list behind the chip in the viewer's bar.

**The viewer hides the network's unevenness** (`web/src/net/peers.ts`). States arrive in bursts and with gaps; drawn
as they land, everybody would stutter. Each sender's clock is mapped onto the receiver's by the quickest state seen
from them, each state's lateness against that is known, and the picture shows each visitor a little in the past:
enough to cover nearly all of the lateness measured (mean + 3 deviations), plus half a sending interval. Between two
states the place follows the curve through both with both velocities, the facing turns between them. Past the newest
state, which is half the time by design, it runs on along the velocity, the acceleration and the turning for at most
a quarter of a second, and what that got wrong is eased out when the next state lands. On a good link that is about
20-25 ms behind the network's own delay; a jittery one gets what its jitter needs and gives it back when it calms.
Jumps (a respawn, a new place) are marked by the sender and never glided across.

**It protects itself.** Messages over 64 bytes close the connection; more than 64 a second are dropped, and three
such seconds close it; a connection that can't keep up with its news is closed (it comes back and starts from now)
rather than fed a growing queue of old news. Positions are not checked for sense: there is nothing to win by
lying, since nothing collides.

**What is sent.** A place in the voxel city and a kind of body. Nothing about the device or the person, and never the
real position the viewer's locate button may know. The server keeps each visitor's last state in memory while they
are connected, and logs nothing about anyone. In the viewer, Settings > Other people turns it off (no connection at
all), as does `?multiplayer=0`.

# Installing hnotes on a server

hnotes runs as two containers: `hnotes-backend` (the server and your data) and `hnotes-frontend` (the web app, which passes API calls to the backend). You need a 64-bit Intel/AMD machine with Docker or Podman.

- [Docker or Podman with compose](#compose) is the quickest way.
- [Podman with systemd](#podman-with-systemd-quadlet) starts hnotes at boot and can update it, without a compose tool.

> **Your notes must be on a mapped volume.** Updating replaces the container, and everything in it that isn't on a volume is deleted. The setups below map one to `/home/hnotes/data`: keep that line, and put every workspace inside that folder. See [Keep your notes on a mapped volume](#keep-your-notes-on-a-mapped-volume).

Then read [Security](#security) before you let anyone else reach it.

## Compose

```sh
mkdir hnotes && cd hnotes
curl -fsSLO https://raw.githubusercontent.com/agentnoise/hNotes/master/deploy/compose.yaml
docker compose up -d
```

With Podman, use `podman compose` instead of `docker compose` here and below.

Open `http://<your server>:8383`, then:

1. **Choose a PIN or password** of at least 6 characters. Do it straight away: whoever opens a new server first sets it.
2. **Create a workspace**, the folder your notes live in. Click **Choose Folder…**, then **+ New Folder**, and make one inside `/home/hnotes/data`, such as `/home/hnotes/data/Notes`. **Anything outside that folder is lost when the container is replaced**, and hnotes warns you if you pick one.

### Keeping notes in a folder you can see

The compose file keeps your data in a volume managed by Docker or Podman. To use an ordinary folder instead, replace the backend's `volumes:` entry:

```yaml
    volumes:
      - ./data:/home/hnotes/data:Z
```

The container runs as user 1000, which must be able to write to the folder.

- **Docker:** `mkdir data && sudo chown 1000:1000 data`
- **Rootless Podman:** `mkdir data`, and add `userns_mode: "keep-id:uid=1000,gid=1000"` to the backend service

`:Z` is for SELinux systems such as Fedora and does nothing elsewhere. Also remove the `volumes:` section at the end of the file.

### Without compose

```sh
docker network create hnotes
docker run -d --name hnotes-backend --network hnotes --restart unless-stopped \
  -v hnotes_data:/home/hnotes/data ghcr.io/agentnoise/hnotes-backend:latest
docker run -d --name hnotes-frontend --network hnotes --restart unless-stopped \
  -e BACKEND_UPSTREAM=hnotes-backend:9080 -p 8383:8080 ghcr.io/agentnoise/hnotes-frontend:latest
```

## Podman with systemd (Quadlet)

This needs Podman 5 or later. It runs both containers in one pod under your own user, and keeps the data in `~/.config/containers/hnotes`.

```sh
mkdir -p ~/.config/containers/systemd ~/.config/containers/hnotes
cd ~/.config/containers/systemd
for f in hnotes.pod hnotes-backend.container hnotes-frontend.container; do
  curl -fsSLO "https://raw.githubusercontent.com/agentnoise/hNotes/master/deploy/quadlet/$f"
done

systemctl --user daemon-reload
systemctl --user start hnotes-pod.service
sudo loginctl enable-linger "$USER"     # keep it running when you're logged out
```

Open `http://<your server>:8383` and set it up as [above](#compose).

To change the port, edit `PublishPort=` in `hnotes.pod`, then run `systemctl --user daemon-reload` and `systemctl --user restart hnotes-pod.service`.

## Keep your notes on a mapped volume

A container's own disk goes away with the container, and every update makes a new container. Restarting doesn't, so a wrong setup can look fine until the first update. Two things have to be right:

1. **A named volume or a folder is mapped to `/home/hnotes/data`.** Each setup above has this line:

   | Setup | Line |
   |---|---|
   | Quadlet | `Volume=%h/.config/containers/hnotes:/home/hnotes/data:Z` |
   | Compose | `- data:/home/hnotes/data` |
   | `docker run`, `podman run` | `-v hnotes_data:/home/hnotes/data` |

   Without it, Docker and Podman make a volume with a random name, and the next container starts with an empty one.
2. **Your workspaces are inside `/home/hnotes/data`.** Their folders are listed in Settings → Workspaces. `/home/hnotes/Notes`, for example, is *not* on the volume.

hnotes checks both and shows a warning when notes would be lost.

### Moving notes that aren't on the volume

Do this **before** you update or remove the container. The commands use `podman` and a container called `hnotes-backend`; put your own in their place (`podman ps` lists them).

**The workspace is outside `/home/hnotes/data`,** for example in `/home/hnotes/Notes`. Copy it in:

```sh
podman exec hnotes-backend cp -a /home/hnotes/Notes /home/hnotes/data/Notes
```

Then in Settings → Workspaces, edit the workspace and change its root path to `/home/hnotes/data/Notes`. Check that your notes are there before you update.

**Nothing is mapped to `/home/hnotes/data`.** First do the step above if your workspace is outside that folder. Then close hnotes in your browser and copy the data out **while the container is running**. From a stopped container, Podman can copy nothing without saying so.

```sh
podman cp hnotes-backend:/home/hnotes/data ./hnotes-data
ls ./hnotes-data        # your workspace's folder should be in here
```

Map that folder to `/home/hnotes/data` as in [Keeping notes in a folder you can see](#keeping-notes-in-a-folder-you-can-see), and start a new container. Keep the old one until you've seen your notes in the new one.

## Security

- **Choose a long password if hnotes can be reached from outside your home.** It can be anything from 6 to 128 characters, so a few random words work well. A PIN set before 0.63 can still be 4 digits: change it in Settings → Security, which also signs out your other devices.
- **Wrong tries lock sign-in.** After 5, it locks for 30 seconds, then for 1, 5 and 15 minutes, then an hour each time. Signing in resets that, and devices already signed in keep working.
- **For access from outside,** the safest way is a VPN such as WireGuard or Tailscale, or a reverse proxy that asks for its own login. Don't open port 8383 itself to the internet: it has no HTTPS.
- **Use HTTPS** if anyone you don't trust shares the network. Over plain HTTP, your password and your notes can be read in transit.
- **"Remember me" keeps a device signed in for 30 days,** with or without HTTPS. Sign out in Settings → Security. After hnotes restarts, a remembered device stays signed in, but AI keys and git tokens stay locked until someone signs in with the password again.
- **API keys** (Settings → API Keys) let scripts and AI apps in without the password. Give each one only the access it needs.

### Reverse proxy

First make hnotes reachable only from the same machine: in `compose.yaml` change the port to `"127.0.0.1:8383:8080"` (with Quadlet, `PublishPort=127.0.0.1:8383:8080`).

**Caddy** gets a certificate by itself. This also asks for a password; make the hash with `caddy hash-password`:

```caddyfile
notes.example.com {
	@app not path /api/v1/mcp /api/v1/clip
	basic_auth @app {
		you <hash from caddy hash-password>
	}
	reverse_proxy 127.0.0.1:8383
}
```

The MCP and web clipper addresses are left out because they need an API key, sent in the same header a password would use. Anything else that uses an API key needs the same treatment.

**nginx**:

```nginx
server {
    listen 443 ssl;
    server_name notes.example.com;
    ssl_certificate     /etc/letsencrypt/live/notes.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/notes.example.com/privkey.pem;

    client_max_body_size 100M;      # attachments and imports

    location / {
        proxy_pass http://127.0.0.1:8383;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;        # AI chat streams its answers
        proxy_read_timeout 1h;
    }
}
```

This nginx example has no login of its own, so use it inside a VPN or add one.

#### Counting wrong tries per visitor

Behind a proxy, hnotes sees every visitor at the same address, so wrong tries count for everyone together: someone guessing from outside can stop you signing in on a new device. To count each visitor separately, tell the backend which addresses are your own proxies. In `compose.yaml`, give the network a fixed range and name it:

```yaml
services:
  backend:
    environment:
      HNOTES_TRUSTED_PROXIES: 172.30.83.0/24
    # …the rest as before

networks:
  default:
    ipam:
      config:
        - subnet: 172.30.83.0/24
```

Then run `docker compose down` and `docker compose up -d` (your data stays).

Only do this when your proxy is the only way in, with the port on `127.0.0.1` as above. If visitors can reach port 8383 directly, they can claim any address they like and dodge the lock.

## Updating

Back up first (below), and check that your notes are [on a mapped volume](#keep-your-notes-on-a-mapped-volume): updating deletes everything that isn't. Then:

```sh
docker compose pull && docker compose up -d
```

With Quadlet: `podman auto-update`. To do that every day, run `systemctl --user enable --now podman-auto-update.timer`.

To stay on one version, replace `latest` with a version number in the image names. The backend and frontend have separate version numbers.

## Backups

Everything is in the data folder, as long as your workspaces are inside it: notes, databases, settings, and the keys that unlock saved secrets. Stop hnotes while you copy it, so no database is caught mid-write.

```sh
docker compose stop
docker run --rm -v hnotes_data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/hnotes-backup.tar.gz -C /data .
docker compose start
```

To restore into a new, empty install:

```sh
docker compose create
docker run --rm -v hnotes_data:/data -v "$PWD":/backup alpine \
  tar xzf /backup/hnotes-backup.tar.gz -C /data
docker compose up -d
```

If your data is in an ordinary folder, copying that folder does the same. The backup holds secrets, so keep it somewhere private. Git sync is good for undoing changes, but it covers one workspace and leaves out the server's own settings and secrets, so it isn't a full backup.

## Settings

Set these under `environment:` on the backend (with Quadlet, `Environment=` lines).

| Variable | Default | What it does |
|---|---|---|
| `HNOTES_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `HNOTES_LOG_FORMAT` | `pretty` | `json` for log collectors |
| `HNOTES_SESSION_MAX_AGE_HOURS` | `720` | How long "Remember me" lasts |
| `HNOTES_RATE_LIMIT_MAX_ATTEMPTS` | `5` | Wrong tries before a lock |
| `HNOTES_RATE_LIMIT_LOCKOUT_SECONDS` | `30` | How long the first lock lasts; later ones are 2, 10, 30 and 120 times as long |
| `HNOTES_TRUSTED_PROXIES` | none | See [Counting wrong tries per visitor](#counting-wrong-tries-per-visitor) |
| `HNOTES_REGISTRY_URL` | hnotes' store | The plugin store; empty turns it off |

On the frontend, `BACKEND_UPSTREAM` is the backend's address (`backend:9080` with compose).

## Using Ollama on the same machine

Inside a container, `localhost` is the container itself. In Settings → AI, use:

- **Podman:** `http://host.containers.internal:11434`
- **Docker:** `http://host.docker.internal:11434`. On Linux, also add this to the backend service:

  ```yaml
      extra_hosts:
        - "host.docker.internal:host-gateway"
  ```

Ollama has to listen on more than `127.0.0.1` for a container to reach it: set `OLLAMA_HOST=0.0.0.0` for its service, and keep port 11434 closed to other machines in your firewall.

## If something goes wrong

- **See the logs:** `docker compose logs -f`, or `journalctl --user -u hnotes-backend -f` with Quadlet.
- **"502 Bad Gateway"** for a few seconds after starting is normal: the backend isn't up yet. If it stays, look at the backend's log.
- **"Permission denied" in the backend's log:** user 1000 can't write to your data folder. See [Keeping notes in a folder you can see](#keeping-notes-in-a-folder-you-can-see).
- **You sign in and land back on the sign-in screen:** your browser may be blocking cookies for this address. On servers older than 0.63, "Remember me" did this over plain HTTP.
- **AI or git sync says it's locked:** hnotes restarted since you signed in. Sign out in Settings → Security, then sign in again.
- **You forgot the PIN or password:** delete it, restart, and set a new one straight away. Your notes aren't affected, but a saved git token has to be entered again.

  ```sh
  docker compose exec backend rm /home/hnotes/data/.pincode.json
  docker compose restart backend
  ```

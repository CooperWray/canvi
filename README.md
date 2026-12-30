# Canvi

Canvi is a student dashboard for Canvas. The web app in this repository signs in with a Canvas developer key when the institution issues one.

UCSB does not issue student Canvas API tokens. The connector in `extension/`, `worker/`, and `sync/` reads Canvas and Gradescope from Cooper's already signed-in Chrome session, stores a snapshot on a Cloudflare Worker, and syncs lecture PDFs to the Mac.

## Canvas session connector

This path never asks Canvas for an API token. The Chrome extension uses the browser session cookie, sends only GET requests to Canvas and Gradescope, and uploads a JSON snapshot plus PDFs to the Worker with a private bearer token.

### 1. Generate a token

On the Mac:

```bash
openssl rand -hex 32
```

Keep that value out of git. It is the Worker secret, the extension options token, and the Mac sync token.

### 2. Create free-tier Cloudflare storage and deploy the Worker

Install Wrangler if needed. Log in with Wrangler. Enable R2 on the Cloudflare account. R2 has a free tier. Then run these commands from `worker/`:

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create SNAPSHOTS
npx wrangler kv namespace create SNAPSHOTS --preview
npx wrangler r2 bucket create canvi-files
```

Paste the KV ids into `worker/wrangler.toml` in place of `REPLACE_WITH_KV_NAMESPACE_ID` and `REPLACE_WITH_KV_PREVIEW_ID`. Leave the R2 bucket name as `canvi-files` or change both the bucket and the config together.

```bash
npx wrangler secret put CANVI_TOKEN
npx wrangler deploy
```

`wrangler secret put` prompts for the token from step 1. Do not put the token in `wrangler.toml`.

Copy the Worker URL from the deploy output. The URL looks like `https://canvi-bridge.<your-subdomain>.workers.dev`.

These commands stay inside the Workers free plan: one Worker, Workers KV, and one R2 bucket. No paid add-ons.

### 3. Load the Chrome extension

1. Open `chrome://extensions`.
2. Turn on Developer mode.
3. Load unpacked and choose the `extension/` folder.
4. Open the extension options. Paste the Worker URL (`https://canvi-bridge.<your-subdomain>.workers.dev`) and the token. Approve the host permission Chrome asks for that Worker origin.
5. Stay signed in to `https://canvas.ucsb.edu` and `https://www.gradescope.com` in the same Chrome profile.
6. Click **Sync now** in the popup. After that, `chrome.alarms` runs a sync every 30 minutes.

The extension stores the Worker URL and token in `chrome.storage.local`.

### 4. Configure and install the Mac sync job

```bash
mkdir -p ~/.config/canvi
cp sync/config.example.json ~/.config/canvi/config.json
chmod 600 ~/.config/canvi/config.json
```

Edit `~/.config/canvi/config.json` with the Worker URL, the same token, and the school folder (default `~/School`). You can also set `CANVI_WORKER_URL`, `CANVI_TOKEN`, and `CANVI_SCHOOL_DIR`, or store the token in the login Keychain:

```bash
security add-generic-password -s canvi-worker-token -a "$USER" -w
```

Optional, for the most reliable PDF text extraction:

```bash
brew install poppler
```

Without `pdftotext`, the sync script still extracts literal text from many lecture PDFs with a small built-in reader.

Install the morning launchd job:

```bash
bash sync/install.sh
```

That writes `~/Library/LaunchAgents/com.canvi.sync.plist` and loads it. The job runs every day at 07:00. Run it once by hand with:

```bash
python3 sync/canvi_sync.py
```

`sync/install.sh` needs macOS and `launchctl`. The job uses `/usr/bin/python3` unless you set `CANVI_PYTHON`. Keep Chrome signed in to Canvas and Gradescope so the extension can refresh the Worker before the morning job.

Each new or changed PDF lands in `~/School/<course>/` with a matching `.txt` file. `~/.config/canvi/state.json` keeps the manifest so the same file is not downloaded twice.

### 5. Connect the MCP endpoint

The Worker serves streamable HTTP MCP at `/mcp`. Every request needs `Authorization: Bearer <token>`. Clients send JSON-RPC with `POST`. A `GET` to `/mcp` returns 405.

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "canvi": {
      "url": "https://canvi-bridge.example.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer replace-with-the-same-token-as-the-worker-secret"
      }
    }
  }
}
```

Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "canvi": {
      "url": "https://canvi-bridge.example.workers.dev/mcp",
      "headers": {
        "Authorization": "Bearer replace-with-the-same-token-as-the-worker-secret"
      }
    }
  }
}
```

Tools: `list_courses`, `get_assignments` (pass `"upcoming": true` for upcoming work), `get_announcements`, `get_grades`, `get_gradescope`, `whats_new`, `list_files`, `get_file`.

REST equivalents live under `/v1/`, including `GET /v1/whats-new?since=<ISO timestamp>` and `GET /v1/files/:id` for PDF bytes.

## Tests

```bash
npm test
npm run lint
npm run typecheck
```

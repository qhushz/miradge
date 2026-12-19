# MIRADGE cloud code worker

This is an independently hosted, always-on executor for **code tasks only**. It polls MIRADGE's authenticated task queue, so coding work can continue when the user's PC is offline. Desktop and browser work remain assigned to their paired local executors.

## Security model

- Run one worker instance and one workspace per user. Do not share a workspace or device token across tenants.
- The worker uses a dedicated, revocable device credential named `MIRADGE Cloud Code Worker`.
- Cloud-code mode polls only `code` tasks; it never claims desktop or browser work.
- Project writes remain confined to `MIRADGE_CODE_WORKSPACE`; symlinks and credential paths are rejected.
- `test_unit` runs in a disposable Docker container with no network, no Linux capabilities, no-new-privileges, a read-only root filesystem, bounded memory/CPU/PIDs, and only the project workspace mounted writable.
- Use **rootless Docker** for the sandbox daemon. Never expose an unauthenticated Docker TCP socket and never mount a rootful host Docker socket into an untrusted worker container.
- The worker's device token is a secret. Store it in the host secret manager or a root-readable environment file, never in source control or logs.

## Provision one worker

1. Create a dedicated Linux VM for the user. Install Node.js 24, npm, Docker Engine in rootless mode, and the MIRADGE repository.
2. Create a dedicated OS account named `miradge-agent`. Give it access only to its own workspace and its own rootless Docker daemon.
3. Install the agent package: `cd agent && npm install --omit=dev`.
4. Sign in to MIRADGE as the workspace owner and request a one-time device token by calling `POST /api/agent/pair` with `{"name":"MIRADGE Cloud Code Worker"}` and the user's bearer session. Save the returned token directly into the host secret manager. The token expires after 30 days; re-pair and replace it before expiry. Re-pairing revokes the previous cloud-worker token.
5. Create `/srv/miradge/workspace`, owned by `miradge-agent`. Populate it with only that user's approved project checkout. Do not mount home directories, browser profiles, credentials, or unrelated projects.
6. Configure `/etc/miradge/cloud-code-worker.env` with mode `0600`:

```sh
MIRADGE_URL=https://www.miradge.in
MIRADGE_SESSION_TOKEN=REPLACE_WITH_DEVICE_TOKEN
MIRADGE_AGENT_MODE=cloud-code
MIRADGE_AGENT_SANDBOX=docker
MIRADGE_CODE_WORKSPACE=/srv/miradge/workspace
MIRADGE_AGENT_POLL_MS=3000
MIRADGE_AGENT_TEST_SCRIPT=npm test
MIRADGE_EVENT_TRIGGER_HOST=127.0.0.1
MIRADGE_EVENT_TRIGGER_PORT=8081
MIRADGE_EVENT_DEDUPE_FILE=/var/lib/miradge-agent/events.json
MIRADGE_EVENT_TRIGGERS_JSON='[{"id":"github-main","eventType":"github.push","title":"Review repository update","goal":"Review the configured project workspace for regressions after the repository event.","secret":"REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS"}]'
DOCKER_HOST=unix:///run/user/1001/docker.sock
```

Replace the Docker socket path with the rootless daemon socket for the worker account. Confirm `docker info` works as `miradge-agent` before starting the service.

7. For event-triggered work, configure one or more webhook rules in `MIRADGE_EVENT_TRIGGERS_JSON`. Expose the listener only through a TLS reverse proxy. Send `POST /events/<trigger-id>` with `X-MIRADGE-Event-Id`, `X-MIRADGE-Timestamp` (Unix seconds), and `X-MIRADGE-Signature: sha256=<hex>`, where the signature is HMAC-SHA256 of `<timestamp>.<raw-request-body>` using that trigger's secret. The JSON body must contain the exact configured `type`. Event payloads are not copied into task instructions. Duplicate event IDs are deduplicated across worker restarts; each event creates a task in `awaiting_user_approval`, so it cannot run until the owner approves it. Create `/var/lib/miradge-agent` owned by `miradge-agent` for the durable event dedupe journal.

8. Install `miradge-cloud-code-worker.service` into `/etc/systemd/system/`, verify the account UID and workspace path in the unit/environment, then run `systemctl daemon-reload`, `systemctl enable --now miradge-cloud-code-worker`, and inspect `journalctl -u miradge-cloud-code-worker`.

## Operational limits

- This is a single-user worker deployment pattern, not a hosted multi-tenant control plane. Provision a separate VM/workspace/token for each user until a tenant-isolated workspace broker is deployed.
- The existing task API expires device tokens after 30 days. Rotate them before expiry.
- The container sandbox covers named test execution. The trusted worker process still performs allowlisted workspace reads/writes on its dedicated VM.
- No cloud worker is automatically provisioned by this repository change. Hosting, secret injection, rootless Docker setup, monitoring, backups, and billing remain deployment responsibilities.

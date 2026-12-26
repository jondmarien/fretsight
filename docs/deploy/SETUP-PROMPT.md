# For the agent that sets up the server

You are on a new Ubuntu 24.04 server, in a clone of this repository. Set Plucksight up here, for the address that the person gave you. If they gave none, ask. Read this file to the end before you start.

**Done means:** `https://<address>` shows the app with a valid certificate, a test song went through, it all comes back after a reboot, a backup runs every night, and the person has an invite code.

## Rules
- **Never show a secret.** Do not print, copy or commit `.env`, and do not run `docker compose config`, which prints it. To check a setting, print only its name.
- **Never lock the person out.** Do not touch the SSH settings while there is only one way in. Section 5 says when you may.
- **Never delete data.** No `docker compose down -v`, no `docker volume rm`, no `docker system prune --volumes`. If `.env` or a volume of this app exists already, this is not a new server: stop and ask.
- **Keep it private.** Do not hand out invite codes and do not announce the address. The server may open to strangers only when the list in `docs/legal/README.md` is done.
- **Leave the safe settings alone.** `YTDLP_ENABLED` and `LYRICS_ENABLED` stay off. The server refuses to start otherwise. Do not work around that.
- **Do not change the code to make something work.** Say what is wrong instead.
- If a step fails, find out why before you go on. After two failed tries, stop and tell the person what you saw.

## 1. Look first
- `lsb_release -ds` says Ubuntu 24.04, `nproc` at least 4, `free -h` about 8 GB, `df -h /` at least 60 GB free. With less, tell the person before you go on.
- `git status` is clean and the branch is `main`.
- The address and `www.` in front of it lead to this server: compare `getent ahostsv4 <address>` with `curl -4 -s https://ifconfig.me`. **If not, stop.** The person has to set the records, and asking for certificates too often gets the address blocked for a while.

## 2. Prepare the system
- Install the updates. Make sure `unattended-upgrades` is installed and on.
- Install Docker Engine with the Compose plugin from Docker's own apt repository, as in <https://docs.docker.com/engine/install/ubuntu/>. Not the snap, and not a script piped into a shell.
- Add 4 GB of swap if there is none, also in `/etc/fstab`. Taking a song apart needs a lot of memory for a short time.
- `systemctl is-enabled docker` says enabled.

## 3. Settings
Only if there is no `.env` yet. Put in the real address, and ask the person for the email address for complaints about copyright. Everybody can read it at `/copyright`:

```bash
(
  umask 077
  {
    echo "DOMAIN=example.com"
    echo "COMPOSE_FILE=compose.yaml:compose.public.yaml"
    echo "COPYRIGHT_EMAIL=copyright@example.com"
    for name in AUTH_SECRET WORKER_TOKEN SECRETS_KEY; do echo "$name=$(openssl rand -hex 32)"; done
  } > .env
)
```

`stat -c %a .env` says 600. Everything else has a default that fits. `compose.public.yaml` sets the address, https and the rules for a public server.

## 4. Start and test
```bash
docker compose up --build --detach --wait --wait-timeout 900
```

The first build downloads a few GB. Then check each of these, and keep the answers for your report:

- `docker compose ps` shows `app`, `worker` and `caddy` running.
- `curl -sS -o /dev/null -w '%{http_code}\n' https://<address>/healthz` says 200, without `-k`. If not, read `docker compose logs caddy`.
- `https://<address>/worker/v1/lease` says 404. `http://<address>` leads to https, and `https://www.<address>` leads to the one without www.
- `https://<address>/copyright` opens without signing in and shows the right email address. Ask the person to send a message to it from another account, and to say whether it arrived.
- `ss -tlnp` shows Docker on 80, 443 and, only for 127.0.0.1, 8787. Nothing else of this app may be open to the outside.
- **Do not take a test song through with `scripts/smoke.ts` yet.** The first account becomes the admin, and that has to be the person.

Now make an invite code and give it to the person. It works once:

```bash
docker compose exec app bun apps/api/src/cli.ts invite
```

**Stop here** until they say that they have signed up and see "Audio storage" in Settings, which only the admin has. Ask them to add a recording of their own, about 4 minutes long. Meanwhile note:

- how long it takes, from `docker compose logs worker`. The first song also downloads the models, so time the second one.
- the most memory used: `docker stats --no-stream` every few seconds. If the worker gets killed (`docker inspect` says `OOMKilled`), the server is too small. Say so.

## 5. Keep it safe
- **SSH.** `sshd -T | grep -E 'passwordauthentication|permitrootlogin'`. If passwords are allowed, ask the person to log in with their key in a second window first. Only when they say that it worked, switch passwords off with a file in `/etc/ssh/sshd_config.d/`, test with `sshd -t`, reload, and ask them to try again before you close anything.
- **Firewall.** Ask the person to confirm that the DigitalOcean Cloud Firewall is attached and allows only 22, 80 and 443. You cannot see it from in here. `ufw` does not protect what Docker opens.
- **Backups.** Add a systemd service and a timer that run `/opt/plucksight/docker/backup.sh` every night at a quiet hour, with `Persistent=true`. Run the service once, and check that `docker compose exec app ls /data/backups/nightly` has a new folder. Nothing deletes old backups. Do not add that yourself: tell the person how big one is (`du -sh`), and that they decide how long to keep them.
- **Backups are on the same disk,** so they help against mistakes, not against losing the server. Remind the person of DigitalOcean's weekly backups. Those hold the database and `.env` together, so whoever gets into the DigitalOcean account can read everything. Two-factor sign-in there is a must.

## 6. Restart once
Ask first, then `reboot`. When you are back, all three services run and the address answers.

## 7. Report
Short, and without secrets:
- the address, and what each check above said,
- seconds for a song and the most memory used,
- what you changed on the system, file by file,
- what did not work or was not tested,
- what is left for the person: save `.env` in a password manager, two-factor sign-in, and the list in `docs/legal/README.md` before anybody else gets a code.

## Updates, later
First a full backup, with the recordings. The nightly ones have none, so going back to one of those would leave every song without sound. It prints the name of the backup: **write that down, and the commit from `git rev-parse HEAD`.**

```bash
docker compose exec app bun apps/api/src/cli.ts backup /data/backups
```

```bash
git pull --ff-only && docker compose up --build --detach --wait --wait-timeout 900
```

To go back after a bad update, check out that commit. If the update changed the database, also restore that backup. The README explains it under "Backups". What people did after the backup is lost then, so ask the person first.

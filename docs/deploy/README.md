# Put Plucksight on a server

For a server at DigitalOcean with an address of its own. An agent such as Claude Code does most of it, with [SETUP-PROMPT.md](SETUP-PROMPT.md). The first part is yours, because it needs your accounts and your card.

> **Not open to strangers yet.** [This list](../legal/README.md#before-a-public-server-opens) has to be done first. Setting the server up now is fine: nobody gets in without an invite code.

## Your part
1. **Create a droplet.** Ubuntu 24.04, Toronto (TOR1), Basic, 4 vCPUs, 8 GB memory, 160 GB disk. [$48 a month](https://www.digitalocean.com/pricing/droplets), and [weekly backups](https://docs.digitalocean.com/products/backups/details/pricing/) add 20%, so about US$58 (looked up on 2026-12-26). Choose an SSH key, not a password.
2. **Add a [Cloud Firewall](https://docs.digitalocean.com/products/networking/firewalls/)** and attach it to the droplet. It is free. Inbound: TCP 22, 80 and 443, and UDP 443. For 22, allow only your own address if it does not change. The firewall inside Ubuntu is not enough, because [Docker goes around it](https://docs.docker.com/engine/network/packet-filtering-firewalls/#docker-and-ufw).
3. **Point the address at it.** Where you bought the domain, add two A records, for `@` and `www`, with the address of the droplet. Remove records that point elsewhere. A `.app` address only works with https, which the setup takes care of.
4. **Make the inbox for complaints,** such as `copyright@plucksight.app`. It is shown to everybody. At name.com, [forwarding to your own inbox is free](https://cs.name.com/hc/en-us/articles/115009986527-Managing-URL-and-email-forwards), but your answers then show your own address. For answers from the same address you need a real mailbox.
5. **Get the code and start the agent** on the droplet:

   ```bash
   git clone https://github.com/jondmarien/fretsight.git /opt/plucksight
   ```

   Install [Claude Code](https://code.claude.com/docs/en/setup) or the agent you like, start it in `/opt/plucksight`, and tell it:

   > Read docs/deploy/SETUP-PROMPT.md and follow it. The address is plucksight.app. Complaints go to copyright@plucksight.app.

6. **At the end,** sign up with the code it gives you. The first account is the admin, so do this before you invite anybody.
7. **Copy the secrets.** Put the contents of `/opt/plucksight/.env` in your password manager, not next to the backups.

## What is in here
| File | What it does |
| --- | --- |
| [`compose.public.yaml`](../../compose.public.yaml) | Adds [Caddy](https://caddyserver.com) for https, and switches on `PUBLIC_SERVER` |
| [`docker/Caddyfile`](../../docker/Caddyfile) | The address, and what is not reachable from outside |
| [`docker/backup.sh`](../../docker/backup.sh) | The nightly backup, without recordings. It deletes no old ones |

CI starts exactly this setup for `localhost` and takes a song through it. What was never tried is a real droplet: how long a song takes there, and whether 8 GB is enough, are estimates until the agent has measured them.

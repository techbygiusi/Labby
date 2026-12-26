# Labby for Unraid

This repository contains the official Unraid Community Applications template for Labby.

## Container image

```text
techbygiusi/labby:1.0.15
```

## Default configuration

- Web interface: host port `8080` to container port `80`
- Persistent data: `/mnt/user/appdata/labby` to `/data`
- Network mode: `bridge`
- Privileged mode: disabled
- Optional (advanced): `CORS_ORIGINS`, comma-separated extra origins allowed to call the Labby API from a browser. Leave empty for normal use; the Labby Companion browser extension works without it.

Labby stores its configuration, resources, shared custom themes, credentials, local backups and backup key in `/data`. Credentials of resources are stored there in plain text, so restrict access to the appdata share.

## Trusted sources (from 1.0.16)

Saved passwords and SSH keys can only be read through the Agent API and used for SSH from a trusted source. API keys can only be created, changed or deleted from there too. Nothing is trusted until you set at least one of these variables. Add them with **Add another Path, Port, Variable, Label or Device** as type *Variable*:

| Variable | Example | Purpose |
| --- | --- | --- |
| `LABBY_TRUSTED_NETWORKS` | `10.10.20.0/24,192.168.1.0/24` | Networks of your own devices |
| `LABBY_TRUSTED_PROXIES` | `10.10.20.2/32` | Your own reverse proxies, if you use one |
| `LABBY_CF_ACCESS_TEAM_DOMAIN` | `myteam.cloudflareaccess.com` | Cloudflare Access team domain |
| `LABBY_CF_ACCESS_AUD` | Application Audience Tag | Cloudflare Access application |

If a device in a trusted network is refused, open the container log. The line `secret-access` with `"action":"refused"` shows the address Labby sees. Details are in the [README](README.md#trusted-sources).

## Links

- Project: https://github.com/techbygiusi/Labby
- Website: https://www.my-labby.com/
- Support: https://github.com/techbygiusi/Labby/issues
- Docker Hub: https://hub.docker.com/r/techbygiusi/labby

## License

Labby is licensed under the GNU Affero General Public License v3.0.

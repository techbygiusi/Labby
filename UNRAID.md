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

Labby stores its configuration, resources, shared custom themes, encrypted credentials, local backups and backup key in `/data`.

## Links

- Project: https://github.com/techbygiusi/Labby
- Website: https://www.my-labby.com/
- Support: https://github.com/techbygiusi/Labby/issues
- Docker Hub: https://hub.docker.com/r/techbygiusi/labby

## License

Labby is licensed under the GNU Affero General Public License v3.0.

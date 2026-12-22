# How chess.ruari.dev deploys

Merge or push to `main` and it's live within about five minutes. Cron on the VPS runs [`update.sh`](./update.sh), which pulls, runs the tests, builds into `releases/<commit>/` and moves the `releases/current` link that nginx serves.

- The old version is served until the new one is finished, and stays if a test, the build or the check after switching fails. A failure is tried twice more, then left until the next commit.
- Script and style files from earlier builds are kept for 30 days after they were last served, so a tab that was open during a deploy keeps working.
- Browsers check for a new page on every visit.
- It won't deploy if the server's copy has hand edits, isn't on `main`, or `main` was rewritten. It logs why.

Log: `~/logs/chess-feedback/deploy.log`. To deploy now instead of waiting:

```sh
~/apps/chess-feedback/deploy/update.sh
```

To go back a version, revert the commit on `main`.

`nginx-vps.conf` and the cron line aren't installed by a deploy. After changing the config, copy it over by hand:

```sh
sudo cp ~/apps/chess-feedback/deploy/nginx-vps.conf /etc/nginx/sites-available/chess-feedback
sudo nginx -t && sudo systemctl reload nginx
```

The cron line:

```
4-59/5 * * * * /home/deploy/apps/chess-feedback/deploy/update.sh >> /home/deploy/logs/chess-feedback/deploy.log 2>&1
```

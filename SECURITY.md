# Security

## Reporting a problem

If you find a security problem, don't open a public issue. Report it privately with GitHub: open the **Security** tab of this repository and choose **Report a vulnerability**.

## API keys

- Keep your TomTom key in `.env.local`, which git ignores. Never commit it or paste it into an issue, a pull request or a screenshot.
- `VITE_` variables are built into the public JavaScript bundle. Anyone who opens the site can see the key. Restrict it to your own domain in the TomTom developer dashboard.
- If a key is leaked, rotate it in the TomTom dashboard at once.

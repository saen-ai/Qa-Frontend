# DHQA browser

A browser for testing Salesforce and other web apps, with a workflow designer beside the page.

```bash
npm start              # build and open the app; it starts the backend in "../DH Qa Backend " by itself
npm test               # quick tests
npm run test:app       # tests that drive the real app
DHQA_HIDDEN=0 npm run test:app   # the same, with the windows showing
npm run contract:sync  # after the backend's openapi.json changes
```

Needs Node 22 or later, and [uv](https://docs.astral.sh/uv) for the backend.

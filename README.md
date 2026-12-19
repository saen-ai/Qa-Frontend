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

## Windows

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/saen-ai/Qa-Frontend/build/v1/scripts/setup-windows.ps1 -OutFile "$env:TEMP\setup-dhqa.ps1"
powershell -ExecutionPolicy Bypass -File "$env:TEMP\setup-dhqa.ps1"
```

This installs Git, Node and uv if they are missing, downloads both repos into `DHQA` in your user folder, and puts a DHQA shortcut on the desktop. The backend repo is private, so GitHub asks you to sign in. Run it again to update.

DHQA keeps its workflows, reports and test files in `%APPDATA%\DHQA` on Windows and `~/Library/Application Support/DHQA` on a Mac. Saved passwords and logins are encrypted for one computer and cannot be copied to another.

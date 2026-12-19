# Task 1 results: safe page control and Salesforce login

Date: 2026-12-19. Electron 45.8.2, Playwright 1.66.1.

## Proven by automated tests (8 of 8 pass)

- Playwright controls tabs through the in-app relay, from inside the app, and can reconnect.
- It finds controls by label, including inside open shadow roots.
- Two visible tabs are controlled separately.
- The relay refuses a wrong secret, any web page origin and a second client.
- The app listens only on 127.0.0.1, and neither debugging address answers.
- A login that lasts only for the session survives a normal restart, and its value is not readable in the app's files.

## Found along the way

- Chromium drops session cookies on close. `logins.ts` keeps them encrypted with a Keychain key. A crash or force quit still loses them.
- Ordinary cookies that a site marks as long-lasting are stored by Chromium without encryption by default. Turn on Electron's cookie encryption fuse before the app is packaged.

## Checked by the owner on real Salesforce, 2026-12-19: all worked

- [x] Lightning loads fully after a login by hand, including MFA.
- [x] Quitting with Cmd+Q and reopening keeps the login.
- [x] "List fields" shows the New Lead form's fields by label.

# @hospedar.me/hmt-wallet

The HMT auxiliary wallet owns its React UI, messages, typography and tokens. It is independent of the booking journey and template appearance. Version 0.1.0 extracts the existing HMT payer, balance, card, Pix, movements and OAuth flows.

Import HmtWalletWidget from /react only through your framework's client-side dynamic loader. Mount only when HMT is enabled and your environment is test or homologation. Pass enabled, environment, locale and operations. Production returns null; your server must omit the loader entirely for real-payment installations so the widget is not downloaded. Do not pass template colors, components, logo or styles.

The widget creates a ShadowRoot and injects its own compiled stylesheet. Drawer, select and dialog portals use the wallet portal container. React and ReactDOM are peer dependencies and are never bundled into the library.

## Server integration

Import createHmtConfig, createHmtSession, createHmtAuth and createHmtActions from /server. Supply explicit environment configuration, a cookie-store adapter, secureCookies and logger. Keep these on the server; wrap operations with your framework's Server Actions. OAuth callback paths remain /api/hmt-wallet/oauth/callback. HTTP-only cookies, state comparison, PKCE and popup-origin/source checks are preserved. The HMT provider client is the existing provider protocol, separate from the Hotel OpenAPI SDK.

## Migration from 0.1.0

Use the [HMT Live card contract](https://github.com/wesleyricardi/hotel-backend/blob/73bfe62a314af80cf81798c36353230fa44f1999/docs/documentacao_implementacao/HOSPEDAR_ME_TEST_PROVIDER.md#estado-e-ações-do-cartão) from backend #463 before adopting this change. Update fixtures and custom operations for create, list, detail and PATCH to return both `lifecycle` and `availableTransitions`. The provider determines expiration and available actions. The wallet displays `expired` as “Expirado” or “Expired”. Only `active`, `blocked` and `canceled` are PATCH targets. If HMT offers cancellation after expiry, the user can confirm it. A 409 discards stale actions and refreshes the list once. If the read fails, use Refresh cards to retry the read. PAYER identity, balances and Pix results still come from HMT.

Remove any re-export of `createHmtOAuthAuthorization` (including the Classic template's `src/features/hmt-wallet/server/hmt-live.auth.ts`) and imports of `HmtCreateOAuthAuthorizationRequest` or `HmtOAuthAuthorizationResponse` before upgrading. Start with `actionStartHmtOAuth` and open its `authorizationUrl` in the browser. The PMS bridge at `/oauth/hmt-wallet` handles PAR and delegates SSO to Auth. Keep the existing callback and server cookie adapter. Only Auth receives the code and PKCE verifier. The wallet no longer offers a JSON authorization request with a global bearer token.

## Build and verification

Inside the Docker Compose Node tooling container: npm ci, npm run lint, npm run build, npm test, npm pack. CSS is compiled at build time and embedded inside the widget, without any global CSS import in the template. Only dist and documentation are published. No caches, installations or credentials belong in this package.

## Publishing

Initial ownership of the public npm scope @hospedar.me is required. Configure a trusted publisher for hospedar-me/hmt-wallet, workflow publish.yml, environment npm. Tag v0.1.0 only after that setup. GitHub Actions uses Node24/npm11 and OIDC, without a permanent publishing token: https://docs.npmjs.com/trusted-publishers/. Public installs do not need an npm token. Versions are independent from booking-headless.

The HmtWalletOAuthReturn export owns the popup completion UI and acknowledgement protocol. A template route only provides its locale and existing callback path.

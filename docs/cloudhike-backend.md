# CloudHike backend setup

## Configure the connection

1. Register `https://<your-app-host>/api/cloudhike/callback` as an exact callback URL in the CloudHike developer app. For local development, register `http://localhost:3000/api/cloudhike/callback`.
2. Set `CLOUDHIKE_CLIENT_ID` and `CLOUDHIKE_CLIENT_SECRET` in the server environment.
3. Generate a 32-byte encryption key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` and set it as `CLOUDHIKE_TOKEN_ENCRYPTION_KEY`. Keep the key stable and private; changing it makes saved CloudHike tokens unreadable.
4. Set `NEXT_PUBLIC_APP_URL` to the app's canonical, publicly reachable origin and restart the app. Generated mobile apps use this URL to reach AppForge's authenticated data runtime; `localhost` is only suitable for simulator/local development and is not reachable from a physical device.
5. Run `npm run db:push` against the intended database to create the CloudHike connection and project-backend tables.

The CloudHike access token is encrypted with AES-256-GCM before it is stored. OAuth state is short-lived, signed, and bound to the signed-in AppForge user and project. Provisioning uses CloudHike's Streamable HTTP MCP endpoint with the token kept on the server.

## Workspace flow

Choose **Connect Backend** in the workspace header and approve AppForge in CloudHike. After returning to the workspace, open **Backend**, choose services, review the billing notice, and explicitly confirm deployment. CloudHike applies its own plan and usage limits. Already deployed services cannot be removed through this flow.

When Postgres and Auth are selected, AppForge derives a normalized relational schema from the app plan, creates project-specific Postgres tables, and stores the database URL encrypted on the server. Generated Expo apps use CloudHike Auth with tokens stored in Expo SecureStore, then access user-scoped records through AppForge's server-side runtime API. The generated app includes typed table metadata; database credentials and CloudHike Auth secret keys are never placed in client code.

The CloudHike `AUTH_URL` and publishable key are public client settings. The AppForge runtime verifies each bearer token before connecting to Postgres and scopes each query to that authenticated user. Keep `CLOUDHIKE_TOKEN_ENCRYPTION_KEY` stable and private. Updating an app's data model after provisioning requires a deliberate schema migration; the current flow keeps the provisioned model unchanged.

Until a backend is connected and ready, generated apps retain the local AsyncStorage adapter and do not sync those local records to CloudHike.

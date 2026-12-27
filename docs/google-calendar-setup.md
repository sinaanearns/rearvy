# Google Calendar connection

In Rearvy's Integrations page, open Google Calendar and select Connect Google Calendar. Sign in to Google and approve the requested Calendar access. Google sign-in and Gmail connections do not connect the island's calendar.

Enable Google Calendar API in the Cloud project that owns GOOGLE_CLIENT_ID. Configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in website/.env.local. Calendar shares the existing /api/integrations/google-analytics/callback OAuth callback.

For development at http://localhost:3000, register http://localhost:3000/api/integrations/google-analytics/callback in the existing OAuth client's authorized redirect URIs, and set GOOGLE_OAUTH_REDIRECT_ORIGIN and NEXT_PUBLIC_APP_URL to http://localhost:3000 locally. Keep production environment settings on the production origin. Restart the development server after environment changes. localhost and 127.0.0.1 are different origins.

Upcoming events are read live; no background sync is needed. Disconnect removes only the signed-in user's saved Calendar connection from Rearvy and preserves Google Calendar events and Gmail connections. Google account permissions can also be revoked from the Google account's connected-app settings.

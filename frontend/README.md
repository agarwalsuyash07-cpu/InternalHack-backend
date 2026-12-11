# TROVIO app

The Expo app (SDK 58, expo-router, TypeScript) for iPhone and Android. It runs in Expo Go and talks to the live backend
described in [../docs/frontend-contract.md](../docs/frontend-contract.md). Screens follow the Figma Make
file "Campus Ride Finder", which designs Home; the other screens use the same colours, type and parts.

## Run it

```bash
cd frontend
npm install
cp .env.example .env        # then fill in the Supabase URL, the sb_publishable_ key and the worker URL
npx expo start --tunnel     # phones on any network; scan the QR code with Expo Go (SDK 58)
```

Sign in with a `@vitstudent.ac.in` Google account.

**Browser preview on the local backend** (no prod data touched): run `npx supabase start` in the repo root, then start Expo
with the local URL and key in the environment; they win over `.env`:

```bash
EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:44321 EXPO_PUBLIC_SUPABASE_KEY=<ANON_KEY from `npx supabase status -o env`> \
EXPO_PUBLIC_WORKER_URL=http://127.0.0.1:8000 npx expo start --port 8083
```

An installed build for Android (not Expo Go) needs a Google Maps key under `plugins.react-native-maps.androidGoogleMapsApiKey`.

Worker calls (`/search`, `/estimate`, `/watches`) fail in a browser, because the worker sends no CORS headers.

## Check

```bash
npx tsc --noEmit
npm test                    # plain Node tests for the logic files
npx expo-doctor
```

## Layout

```
src/app/          index (splash), login, complete-profile, auth (sign-in redirect), results, host, trip/[id], settle/[id]
src/app/(tabs)/   the four tabs: home, trips, alerts, settings
src/components/   Poster (scales the 390x844 artwork to any phone), ScreenHeader, Sheet (bottom sheet), Field (form
                  box), Chip, Button, Note (empty and error states), TabBar, AlertsProvider (live alerts and banner),
                  icons.ts (one outline set)
src/lib/          supabase client, Google sign-in, profile rules, journey (stops, direction, date and time labels),
                  route (route line and map area), places, worker (signed-in calls to the worker),
                  results (sorting and labels of the trip cards), trips (status, fares, splits, updates), use-live (Realtime)
src/theme.ts      colours, type and the card from Figma; add new colours here, not in a screen
assets/images/    artwork exported from Figma, resized
```

`types/database.ts` in the repo root is imported for types only; regenerate it after each migration.

## Screens

| Screen | State |
|---|---|
| Splash, Login | Built, matched to Figma in a browser; needs a look on real phones |
| Complete your profile | Built, saves to `profiles`; shown once, while the profile is empty |
| Home | Built, with a live map of the chosen route (`JourneyMap`; blank in the browser preview). |
| Settings | Built, saves to `profiles`. Delete Account is left out on purpose |
| Results | Built: live search, the four pills, an alert for empty routes |
| Trip Details + Join | Built: live trip, riders' numbers after approval, updates, join / leave / cancel |
| Host a trip | Built: a ticket number suggests the departure time; Auto only for Katpadi |
| My Trips + Review | Built: upcoming and past, pending requests approved or declined in a sheet |
| Alerts | Built: live, with a banner on other screens; merge suggestions answered in a sheet |
| Settle Up | Built: equal or custom split, Pay via UPI, mark paid, confirm |

Trip Details to Settle Up were tested end to end in a browser against the local stack with two users. They still need a
look on real phones (maps, native time pickers, UPI apps and calls only exist there).

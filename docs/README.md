# RideShare VIT backend docs

| Doc | Read it when |
|---|---|
| [architecture.md](architecture.md) | You need to know how the pieces fit: data model, jobs, travel monitor, trip agent, notifier, fares, rate limits. |
| [frontend-contract.md](frontend-contract.md) | You build the Expo app: auth, tables, RPCs, Realtime channels, worker endpoints, error codes, alert types. |
| [operations.md](operations.md) | You run, deploy or debug it: environments, env vars, secrets, deploy steps, health checks, runbooks, cleanup. |
| [demo.md](demo.md) | You present it: the scripted demo, the `/demo/*` endpoints, and what to show in the app. |
| [decisions.md](decisions.md) | You wonder why something works the way it does, or what its limits are. |
| [remaining-work.md](remaining-work.md) | You want the current status and the list of what is still open before real students use it. |
| [RideShare VIT Backend Guide.pdf](RideShare%20VIT%20Backend%20Guide.pdf) | You want the whole backend in one printable guide. |

Generated DB types for the app are in [`../types/database.ts`](../types/database.ts). The worker's live API schema is at
`GET /openapi.json` (Swagger UI at `/docs`) on the worker URL.

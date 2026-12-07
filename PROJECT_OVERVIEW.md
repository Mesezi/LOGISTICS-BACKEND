# Project Overview

## What this project does

This repository contains the backend API for a logistics and delivery operations platform. It helps a delivery business organize customer requests, coordinate deliveries, track money in and out, and review operational performance. It is an API service, not a frontend application.

## Main business concepts

- **Account:** A logistics business and the boundary for its data.
- **User:** An account member with an `admin` or `staff` role.
- **Client:** A customer who requests deliveries.
- **Rider:** A delivery worker assigned to jobs.
- **Partner:** An external delivery provider that can be associated with a job.
- **Job:** A delivery with a client, pickup and drop-off details, status, assigned rider/partner, and charges.
- **Payment and refund:** Money collected for a job or returned to a customer.
- **Expense:** An operational cost associated with an office, rider, client, or job.
- **Audit log:** A record of changes to selected business data.

## Typical workflow

1. A user signs in through Clerk and sends a bearer token with API requests.
2. The API verifies the token, identifies the local user and account, and uses that identity to scope business operations.
3. Staff create clients and jobs. Jobs can be assigned to riders or partners and move through statuses such as pending, picked up, delivered, failed, or cancelled.
4. Payments, refunds, and expenses are recorded against the relevant account and job.
5. Account members use reports to review daily activity, income, rider and partner performance, failed jobs, debts, and client statements.

## How the code is organized

The application uses NestJS modules to separate business areas. Controllers define HTTP routes, DTOs describe and validate request data, and services implement business rules and database operations.

- `src/auth/` handles Clerk token verification, registration, invitations, and user synchronization.
- `src/accounts/`, `src/users/` manage the business account and its members.
- `src/clients/`, `src/riders/`, `src/partners/` manage delivery contacts and providers.
- `src/jobs/`, `src/payments/`, `src/expenses/` cover delivery and financial workflows.
- `src/audit-logs/`, `src/search/`, `src/reports/` provide supporting activity, lookup, and reporting features.
- `prisma/schema.prisma` defines the PostgreSQL data model; `prisma/migrations/` contains database migrations.

## Architecture and access control

NestJS exposes the HTTP API. A global authentication guard validates Clerk bearer tokens and loads the corresponding application user. Authenticated controllers receive the user and account context; service queries use that context to keep records scoped to the user's account. Admin-only operations use role-based guards.

Prisma accesses PostgreSQL through the PostgreSQL driver adapter. The database can be hosted on Neon; it is external to the application container. Swagger/OpenAPI documentation is available at `/api/docs` when the service is running.

## Technology

- TypeScript and NestJS
- PostgreSQL and Prisma ORM
- Clerk for identity and bearer-token verification
- Vitest for tests
- Docker for packaging and Docker Compose for local container runs
- GitHub Actions for linting, tests, production build, and Docker image build

## Configuration and running locally

Set these values in `.env`:

- `DATABASE_URL`: PostgreSQL connection string (Neon is supported)
- `CLERK_SECRET_KEY`: Clerk backend secret
- `FRONTEND_ORIGINS`: comma-separated allowed browser origins

Install dependencies, apply migrations, and start the API:

```bash
npm ci
npm run db:migrate
npm run start:dev
```

The API listens on port `8000`; `/health` is a public health check. Run `npm test` for unit tests and `npm run lint` for linting.

## Delivery pipeline

`.github/workflows/ci-cd.yml` runs on pull requests and pushes to `main`. It checks lint, tests, compiles the production application, and builds the Docker image. It currently does not publish the image or deploy the service.

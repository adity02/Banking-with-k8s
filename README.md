# NexaBank demo
A visual fintech dashboard starter with React/Vite frontend, Express/TypeScript backend and MySQL schema, designed as a learning/portfolio project for an AWS three-tier deployment.

## Folder structure
```
nexabank/
├── frontend/                 # React + Vite + TypeScript UI
│   ├── index.html
│   ├── package.json
│   └── src/ (App.tsx, main.tsx, style.css)
├── backend/                  # Express REST API
│   ├── src/server.ts
│   ├── package.json
│   ├── tsconfig.json
│   └── .env.example
├── database/schema.sql
└── README.md
```

## Local run
Prerequisites: Node.js 20+, MySQL 8.

1. Create the database and a user (tables are created automatically when the API starts):
   `mysql -u root -p < database/schema.sql`, then
   `CREATE USER 'nexabank'@'localhost' IDENTIFIED BY 'your_password'; GRANT ALL ON nexabank.* TO 'nexabank'@'localhost';`
2. Backend: `cd backend && npm install`, set `DB_PASSWORD` and `JWT_SECRET` in `.env` (see `.env.example`), then `npm run dev` (API on port 4000).
3. Frontend: `cd frontend && npm install && npm run dev` (UI on port 5173).

Open http://localhost:5173, create an account, then deposit, withdraw or send money. New users get a checking and a savings account (balance 0).

## Run the full stack with Docker Compose
Copy `.env.example` to `.env` and replace the example passwords and JWT secret. Then, from the project root, build and start the frontend, API, and MySQL database together:
```sh
docker compose up --build
```
Open http://localhost:8080 for the frontend; the API is available at http://localhost:4000. The database is initialized from `database/schema.sql` and persisted in a Docker volume. Stop the services with:
```sh
docker compose down
```
To use a different API URL, set `VITE_API_URL` in `.env` and rebuild. This URL must be reachable by the user's browser. Do not use the example secrets for production.

## API routes
All routes except health/auth need `Authorization: Bearer <token>`; users only ever see their own data.
- `GET /api/health` database health check
- `POST /api/auth/register` `{ fullName, email, password }` / `POST /api/auth/login` `{ email, password }` -> `{ token, user }`
- `GET /api/auth/me`
- `GET /api/accounts`, `GET /api/transactions?limit=50`
- `POST /api/accounts/:id/deposit` `{ amount, description? }`
- `POST /api/accounts/:id/withdraw` `{ amount, description? }` (rejects overdrafts)
- `POST /api/transfers` `{ fromAccountId, toAccountNumber, amount, description? }`

## AWS three-tier architecture (recommended)
- **Presentation tier:** public subnets, internet-facing Application Load Balancer. Serve frontend using a separate web tier (EC2/NGINX) or static hosting/CDN if adapting the design.
- **Application tier:** private subnets, EC2 Auto Scaling Group running Node API, reached only from ALB (or an internal ALB). API instances have no direct public IP.
- **Data tier:** private DB subnets, Amazon RDS MySQL Multi-AZ; DB security group allows port 3306 only from the application-tier security group.
- **Networking:** VPC, 2 AZs, public/private subnets, NAT gateways (or endpoints), route tables, internet gateway, DB subnet group.
- **Security:** HTTPS/TLS, Secrets Manager, IAM roles, least-privilege security groups, backups, CloudWatch logs/metrics, WAF optional.

### Example security group flow
1. ALB SG: inbound 443 from internet (80 only for redirect), outbound to app SG.
2. App SG: inbound app port (e.g. 4000) from ALB SG only; outbound to DB SG and required endpoints.
3. DB SG: inbound 3306 from app SG only. No public accessibility.

## Important security limitations
This starter is a visual/demo scaffold. It is **not production banking software**. The API transfer endpoint currently has no authentication/authorization and uses a demo user ID, so don't expose it to the internet or use real funds. Before production-like use, add identity/auth (JWT or managed auth), authorization and ownership checks, idempotency, audit trail, transfer limits, rate limiting, validation, CSRF protections where relevant, secure secrets, proper transaction ledger design, reconciliation, tests, and security review. UI transfer modal currently simulates a transfer locally and isn't connected to the API.

# LeaveFlow — Employee Leave Request & Approval System (Full-Stack + API Testing)

A compact, real-world **Mini Full-Stack Web Application & REST API** built with **Node.js, Express, SQLite (real SQL), and JWT Authentication**, paired with **18 Automated API Tests (Playwright APIRequestContext)** and a **Postman Collection**.

**Live Demo:** [leaveflow-api-app.onrender.com](https://leaveflow-api-app.onrender.com)

---

## Automated API Test Results (18/18 Passed)

All 18 API test cases (authentication, RBAC, SQL quota calculation, HR backdate leave policy, date overlap `409`, state guard `409`, cancellation, SQL `GROUP BY` summary, and demo reset) run against an isolated in-memory SQLite instance via Playwright `APIRequestContext`.

![Playwright API Test Report](docs/api-report-preview.png)

---

## Features & Business Logic

- **JWT Authentication & RBAC:** Separate `Employee` and `Manager` roles with password hashing (`bcryptjs`) and role middleware (`401 Unauthorized`, `403 Forbidden`).
- **Real SQLite Database (`node:sqlite`):** Two relational tables (`users`, `leave_requests`) with foreign keys, `JOIN` queries, and `GROUP BY / SUM` analytics.
- **Real HR Business Rules:**
  - **HR Backdate Policy (`400 Bad Request`):** Blocks past dates for `Annual` and `Personal` leave, while allowing `Sick` leave backdated up to **7 days** (Asia/Bangkok time).
  - **Quota Enforcement (`400 Bad Request`):** Automatically calculates remaining Annual / Sick / Personal leave days from SQL and blocks over-quota requests.
  - **Date Overlap Prevention (`409 Conflict`):** Prevents submitting overlapping leave dates against active (`pending` / `approved`) requests.
  - **State Machine Guard (`409 Conflict`):** Prevents approving, rejecting, or cancelling leaves that are no longer `pending`.
- **Responsive HR SaaS Frontend UI:** Clean vanilla HTML/CSS/JS client connected directly to the live REST API via `fetch()`, with 1-click Demo Reset and stable table height across filter tabs.

---

## API Endpoints

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Service health check |
| `POST` | `/api/auth/login` | Public | Authenticate & receive JWT + SQL leave balance |
| `GET` | `/api/auth/me` | Auth | Current user profile & real-time leave balance |
| `GET` | `/api/leaves` | Auth | List leaves (Employee: own, Manager: all team) with `?status=` / `?type=` |
| `POST` | `/api/leaves` | Auth | Submit leave request (HR backdate rule, overlap `409`, quota `400`) |
| `PATCH` | `/api/leaves/:id/decision` | Manager | Approve or reject a pending leave (`403` for Employee, `409` if finalized) |
| `DELETE` | `/api/leaves/:id` | Owner/Mgr | Cancel a pending leave request (`404` if missing, `403` if not owner) |
| `GET` | `/api/leaves/summary` | Manager | SQL `GROUP BY` summary by status and leave type |
| `POST` | `/api/demo/reset` | Auth | Reset demo leave records back to the 3 initial seeded requests |

---

## Demo Accounts (Seeded Automatically)

- **Employee:** `employee@leaveflow.local` / `emp1234`
- **Manager:** `manager@leaveflow.local` / `mgr1234`

---

## Run Locally

```bash
# 1. Install dependencies
npm install

# 2. Start the Full-Stack Server (http://127.0.0.1:3001)
npm start

# 3. Run all 18 Automated API Tests (uses isolated in-memory SQLite)
npm run test:api

# 4. Open interactive HTML test report
npm run report
```

You can also import `postman/LeaveFlow.postman_collection.json` directly into **Postman** to test every endpoint interactively.

---

**Author:** Patiphon Aobtom (ปฏิพล อบทม)  
Portfolio: [patiphon-portfolio.vercel.app](https://patiphon-portfolio.vercel.app) • GitHub: [@GoldenFrankies](https://github.com/GoldenFrankies)

# Contributing to QuantumIDE

Thank you for your interest in contributing! This document explains how to set up, develop, and submit changes to QuantumIDE.

---

## Getting Started

### Prerequisites

| Tool | Version | Purpose |
|------|---------|---------|
| Node.js | 18+ | Backend + Electron |
| npm | 9+ | Package management |
| g++ | Any | C++ compilation |
| Python 3 | Any | Python execution |
| JDK 11+ | Any | Java compilation |

### Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/ravindran-dev/quantum.git
   cd quantum
   ```

2. **Install all dependencies**
   ```bash
   npm run install-all
   ```

3. **Configure environment**
   ```bash
   cp .env.example backend/.env
   # Edit backend/.env and fill in your GEMINI_API_KEY
   ```

4. **Configure Firebase client** (required for auth and cloud sync)
   
   Create `frontend/src/firebase.js` using your Firebase project credentials:
   ```js
   import { initializeApp } from "firebase/app";
   import { getAuth, setPersistence, browserLocalPersistence } from "firebase/auth";
   import { getFirestore } from "firebase/firestore";
   import { getStorage } from "firebase/storage";

   const firebaseConfig = {
     apiKey: "YOUR_API_KEY",
     authDomain: "YOUR_PROJECT.firebaseapp.com",
     projectId: "YOUR_PROJECT_ID",
     storageBucket: "YOUR_PROJECT.firebasestorage.app",
     messagingSenderId: "YOUR_SENDER_ID",
     appId: "YOUR_APP_ID"
   };

   const app = initializeApp(firebaseConfig);
   export const auth = getAuth(app);
   if (typeof window !== 'undefined') {
     setPersistence(auth, browserLocalPersistence).catch(console.warn);
   }
   export const db = getFirestore(app);
   export const storage = getStorage(app);
   ```

5. **Place Firebase service account** (for backend cloud operations)
   
   Download `serviceAccountKey.json` from Firebase Console → Project Settings → Service Accounts, and place it at `backend/serviceAccountKey.json`.

6. **Start the development environment**
   ```bash
   npm run dev
   ```
   - Backend: http://localhost:5000
   - Frontend: http://localhost:3000

---

## Development Workflow

### Running the full stack
```bash
npm run dev                  # Browser-based development (recommended)
npm run dev:desktop          # Electron desktop development mode
npm run backend              # Backend only
npm run frontend             # Frontend only
```

### Building
```bash
npm run build:frontend       # Build React app (output: frontend/dist/)
npm run package:win          # Build Electron unpacked (output: dist-electron/)
npm run dist:win             # Full installer + portable (output: dist-electron/)
```

### Running Tests
```bash
# Start the backend first (cd backend && npm start), then:
node tests/test_ai_endpoints.js
node tests/test_fresh_compiles.js
node tests/test_offline_engine.js
node tests/test_reliability_audit.js
```

---

## Branch Strategy

| Branch | Purpose |
|--------|---------|
| `main` | Stable, production-ready |
| `feature/*` | New features |
| `fix/*` | Bug fixes |
| `docs/*` | Documentation changes |

Always branch from `main` and open a pull request back to `main`.

---

## Code Style

- **JavaScript**: No enforced linter (yet), but follow existing patterns
- **React**: Functional components with hooks only (no class components)
- **Commits**: Use [Conventional Commits](https://www.conventionalcommits.org/) format:
  - `feat:` New feature
  - `fix:` Bug fix
  - `chore:` Maintenance
  - `refactor:` Code restructuring
  - `docs:` Documentation

---

## Pull Requests

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes and test them
4. Verify the build: `npm run build:frontend`
5. Commit with a clear message
6. Push and open a pull request against `main`
7. Describe what was changed and why in the PR description

---

## Security

- **Never commit** `.env` files or `serviceAccountKey.json`
- **Never commit** `firebase.js` with real credentials
- See [SECURITY.md](SECURITY.md) for security reporting guidelines

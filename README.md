# QuantumIDE

**A modern, offline-first, multi-language IDE for Windows** — built with Electron, React, Monaco Editor, and a local Express backend. Write, compile, and run C++, Python, Java, and JavaScript locally with Firebase cloud sync, code history, conflict resolution, and Gemini-powered AI assistance.

![Version](https://img.shields.io/badge/version-2.1.0-blue)
![Electron](https://img.shields.io/badge/Electron-44.x-47848F?logo=electron)
![React](https://img.shields.io/badge/React-18.x-61DAFB?logo=react)
![Monaco](https://img.shields.io/badge/Monaco_Editor-4.x-00599C)
![License](https://img.shields.io/badge/license-MIT-green)

On Linux, see the [one-command QuantumIDE TUI installation](tui/README.md).

---

## What is QuantumIDE?

QuantumIDE is a VS Code-style development environment that runs as a native Windows application. It ships with a full-stack architecture in a single `.exe` — a local Express backend handles compilation and storage, while the React frontend provides a polished editing experience. All code runs on your machine. Firebase is optional, used only for authentication and cross-device workspace sync.

---

## Features

### Editor
- **Monaco Editor** — the same code editor that powers VS Code
- Syntax highlighting for C++, Python, Java, and JavaScript
- Offline-first: the editor works with no internet connection
- Persistent workspace: files survive restarts and page refreshes

### Multi-Language Execution
| Language | Compiler / Runtime |
|----------|-------------------|
| C++ | g++ (bundled or system) |
| Python | python3 (system) |
| Java | javac + java (system JDK) |
| JavaScript | Node.js (system) |

- Custom stdin support
- stdout / stderr display
- Execution timeout enforcement
- Real-time output display

### Workspace & Storage
- **Offline-first local workspace** — all files saved to `%APPDATA%\QuantumIDE\workspace\`
- **SQLite database** — code history and metadata stored locally
- **Cloud sync** — workspace files synced to Firebase Firestore when online
- File operations: new file, rename, delete, multi-file workspace

### Authentication
- Firebase Authentication (Google, Email/Password)
- Persistent login state across restarts
- Guest mode for offline use without an account

### History & Versioning
- Complete execution history per file
- Browse past runs with code, input, output, and timestamp
- History stored locally and synced to cloud

### Conflict Resolution
- Detects conflicts between local edits and cloud version
- Visual diff-based conflict resolution modal
- Choose local, cloud, or merge manually

### AI Assistance (Gemini)
- **Debug**: Analyze errors and suggest fixes
- **Explain**: Plain-language explanation of selected code
- **Fix**: Auto-generate corrected code
- Powered by Google Gemini API (requires `GEMINI_API_KEY`)

### Desktop Application (Windows)
- Native Windows application (`.exe`)
- NSIS installer with Start Menu and Desktop shortcuts
- Portable single-file executable (no installation required)
- Automatic backend lifecycle management
- Native file dialogs
- Window state persistence (size, position, maximized)

---

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                   QuantumIDE Desktop                          │
│                    (Electron Shell)                           │
│                                                              │
│  ┌───────────────────────┐   ┌─────────────────────────┐    │
│  │   React + Monaco      │   │   Local Express Backend │    │
│  │                       │◄──►                         │    │
│  │  • Editor             │   │  • C++ / Python / Java  │    │
│  │  • Workspace sidebar  │   │  • JavaScript / Node    │    │
│  │  • Console            │   │  • SQLite (history)     │    │
│  │  • AI panel           │   │  • Workspace files      │    │
│  │  • History viewer     │   │  • Gemini AI API        │    │
│  │  • Conflict UI        │   │  • Firebase Admin       │    │
│  └───────────────────────┘   └─────────────────────────┘    │
│                                                              │
└──────────────────────────────────┬───────────────────────────┘
                                   │ (when online)
                          ┌────────▼────────┐
                          │    Firebase     │
                          │  • Auth         │
                          │  • Firestore    │
                          └─────────────────┘
```

See [docs/architecture.md](docs/architecture.md) for the full technical breakdown.

---

## Project Structure

```
quantum/
├── frontend/               React + Vite frontend
│   ├── src/
│   │   ├── components/     UI components (Editor, Sidebar, Console, AI, etc.)
│   │   ├── utils/          Workspace store, API config
│   │   ├── App.jsx         Root application component
│   │   └── firebase.js     Firebase client config (gitignored — see setup)
│   ├── public/
│   │   └── monaco/         Bundled Monaco editor assets (offline)
│   └── package.json
│
├── backend/                Express backend
│   ├── server.js           All API routes, compilers, AI, workspace, history
│   ├── firebaseAdmin.js    Firebase Admin SDK setup
│   ├── Dockerfile          Docker support for cloud hosting
│   └── package.json
│
├── electron/               Electron desktop shell
│   ├── main.js             App lifecycle, window, backend spawning
│   ├── preload.js          Secure context bridge
│   ├── menu.js             Native application menu
│   └── dataManager.js      %APPDATA% management, migration, logging
│
├── scripts/                Utility scripts
│   ├── start.bat           Windows launcher
│   ├── start.sh            Linux/macOS launcher
│   ├── setup.sh            Dependency installer
│   └── migration/
│       └── migrateToFirebase.js
│
├── tests/                  Integration & functional tests
│   ├── test_ai_endpoints.js
│   ├── test_fresh_compiles.js
│   ├── test_offline_engine.js
│   └── test_reliability_audit.js
│
├── docs/                   Documentation
│   ├── architecture.md
│   └── deployment.md
│
├── assets/                 Application icons
├── quantum-launch.js       Unified full-stack dev launcher
├── package.json            Root — Electron + scripts orchestrator
├── .env.example            Environment variable template
├── README.md
├── CONTRIBUTING.md
├── SECURITY.md
└── LICENSE
```

---

## Getting Started

### Prerequisites

| Tool | Required for |
|------|-------------|
| [Node.js 18+](https://nodejs.org) | Backend + build |
| [g++](https://gcc.gnu.org) | C++ compilation |
| [Python 3](https://python.org) | Python execution |
| [JDK 11+](https://adoptium.net) | Java compilation |

### 1. Clone the repository

```bash
git clone https://github.com/ravindran-dev/quantum.git
cd quantum
```

### 2. Install dependencies

```bash
# Install root, backend, and frontend dependencies
npm run install-all
```

### 3. Configure environment

```bash
# Copy the example and add your API keys
cp .env.example backend/.env
```

Edit `backend/.env`:
```env
GEMINI_API_KEY=your_gemini_api_key_here
```

### 4. Configure Firebase (for auth and cloud sync)

Create `frontend/src/firebase.js` with your Firebase project config:
```js
import { initializeApp } from "firebase/app";
import { getAuth, setPersistence, browserLocalPersistence } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { getStorage } from "firebase/storage";

const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_API_KEY",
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

Place `serviceAccountKey.json` (downloaded from Firebase Console → Project Settings → Service Accounts) at `backend/serviceAccountKey.json`.

### 5. Start development

```bash
# Start both backend and frontend in one command
npm run dev
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:5000

For the **Electron desktop window** during development:
```bash
npm run dev:desktop
```

---

## Building the Windows Application

### Quick build (unpacked)
```bash
npm run package:win
# Output: dist-electron/win-unpacked/QuantumIDE.exe
```

### Full release (installer + portable)
```bash
npm run dist:win
# Output:
#   dist-electron/QuantumIDE Setup 2.1.0.exe   ← Installer
#   dist-electron/QuantumIDE-Portable.exe       ← Portable single-file
```

### Individual targets
```bash
npm run dist:nsis       # Installer only
npm run dist:portable   # Portable only
```

> **Note:** The compiled installer and portable `.exe` files are not committed to this repository. Download them from the [GitHub Releases](https://github.com/ravindran-dev/quantum/releases) page.

---

## Environment Variables

All environment variables go in `backend/.env` (never commit this file).

| Variable | Required | Description |
|----------|----------|-------------|
| `GEMINI_API_KEY` | For AI features | Google Gemini API key — [get one here](https://aistudio.google.com/app/apikey) |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | For cloud sync | Path to Firebase service account JSON |
| `PORT` | No | Backend port (default: 5000) |

---

## Offline Mode

QuantumIDE works completely offline:
- All code files are stored locally in `%APPDATA%\QuantumIDE\workspace\`
- History is stored in a local SQLite database
- The Monaco editor assets are bundled locally (no CDN)
- Cloud sync and AI features require an internet connection

---

## Compiler Requirements

QuantumIDE uses system-installed compilers. The backend checks availability at startup (`/api/compilers`):

| Language | Command checked |
|----------|----------------|
| C++ | `g++` or `clang++` |
| Python | `python3` or `python` |
| Java | `javac` + `java` |
| JavaScript | `node` |

Install compilers for your platform and make sure they are on `PATH`.

---

## Running Tests

Start the backend first, then run the test scripts:

```bash
cd backend && npm start   # In one terminal

# In another terminal:
node tests/test_fresh_compiles.js
node tests/test_ai_endpoints.js
node tests/test_offline_engine.js
node tests/test_reliability_audit.js
```

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, branch strategy, and pull request guidelines.

---

## Security

See [SECURITY.md](SECURITY.md) for the security policy, secret management rules, and vulnerability reporting.

---

## License

MIT — see [LICENSE](LICENSE)

<!-- about-the-author:start -->

<br />

<p align="center">
  <img src="https://raw.githubusercontent.com/ravindran-dev/ravindran-dev/main/assets/author-banner.svg" width="100%" alt="About the Author" />
</p>

<p align="center">
  <a href="https://github.com/ravindran-dev">
    <img src="https://avatars.githubusercontent.com/ravindran-dev?size=220" width="110" alt="Ravindran S" />
  </a>
</p>

<h3 align="center">Ravindran S</h3>

<p align="center">
  <b>AI &amp; ML Engineer · Linux Systems Builder · Full-Stack Developer</b><br />
  B.E. CSE (AI &amp; ML) at Chennai Institute of Technology, Chennai, India
</p>

<p align="center">
  I build keyboard-first Linux desktops, small and fast edge-AI models, and full-stack products.
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/ravindran-dev/ravindran-dev/main/assets/focus.svg" width="90%" alt="Linux and systems · Edge AI and ML · Full-stack · Open source (AWS s2n-tls contributor)" />
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=py,cpp,rust,go,ts,react,fastapi,pytorch,linux,arch,docker,aws&theme=dark" alt="Python, C++, Rust, Go, TypeScript, React, FastAPI, PyTorch, Linux, Arch, Docker, AWS" />
</p>

<p align="center">
  <a href="https://ravindran-dev.github.io"><img src="https://img.shields.io/badge/Portfolio-ravindran--dev.github.io-7C3AED?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Portfolio" /></a>
  <a href="https://github.com/ravindran-dev"><img src="https://img.shields.io/badge/GitHub-ravindran--dev-181717?style=for-the-badge&logo=github&logoColor=white" alt="GitHub" /></a>
  <a href="https://www.linkedin.com/in/ravindran-s-982702327"><img src="https://img.shields.io/badge/LinkedIn-Ravindran%20S-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white" alt="LinkedIn" /></a>
  <br />
  <a href="https://leetcode.com/u/ravindrans_dev/"><img src="https://img.shields.io/badge/LeetCode-ravindrans__dev-FFA116?style=for-the-badge&logo=leetcode&logoColor=111111" alt="LeetCode" /></a>
  <a href="https://stackoverflow.com/users/32134462/ravindran-s"><img src="https://img.shields.io/badge/Stack%20Overflow-Ravindran%20S-F58025?style=for-the-badge&logo=stackoverflow&logoColor=white" alt="Stack Overflow" /></a>
  <a href="mailto:ravindrans.dev@gmail.com"><img src="https://img.shields.io/badge/Email-ravindrans.dev%40gmail.com-EA4335?style=for-the-badge&logo=gmail&logoColor=white" alt="Email" /></a>
</p>

<p align="center">
  <sub>If this project helped you, a star on the repo means a lot.</sub>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/ravindran-dev/ravindran-dev/main/assets/footer.svg" width="100%" alt="" />
</p>

<!-- about-the-author:end -->

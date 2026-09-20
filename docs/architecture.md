# QuantumIDE — Architecture

## Overview

QuantumIDE is a Windows-first, offline-capable multi-language development environment. It uses an Electron shell that hosts a React frontend and manages a local Express backend. All code execution, storage, and synchronization happen locally; Firebase provides optional cloud authentication and workspace backup.

---

## Component Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                      QuantumIDE Desktop                          │
│                       (Electron Shell)                           │
│                                                                  │
│  ┌──────────────────────────┐   ┌────────────────────────────┐  │
│  │   React Frontend         │   │  Local Backend             │  │
│  │   (Monaco Editor)        │◄──►  (Express + Node.js)      │  │
│  │                          │   │                            │  │
│  │  Components:             │   │  Features:                 │  │
│  │  • Monaco Editor         │   │  • C++ (g++)               │  │
│  │  • Sidebar/Workspace     │   │  • Python 3                │  │
│  │  • Console / Output      │   │  • Java (javac/java)       │  │
│  │  • AI Panel              │   │  • JavaScript (Node.js)    │  │
│  │  • History Viewer        │   │  • SQLite workspace DB     │  │
│  │  • Conflict Resolution   │   │  • Code history            │  │
│  │  • Auth Page             │   │  • Gemini AI API           │  │
│  └──────────────────────────┘   │  • Firebase Admin          │  │
│                                  └────────────────────────────┘  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │              Electron IPC / Context Bridge               │   │
│  │  main.js ← preload.js ← contextBridge → React app       │   │
│  └──────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
                               │
                    (when online only)
                               │
                    ┌──────────▼──────────┐
                    │      Firebase        │
                    │  • Authentication   │
                    │  • Firestore        │
                    │    (workspace sync) │
                    └─────────────────────┘
```

---

## Layer Details

### Electron Layer (`electron/`)

| File | Responsibility |
|------|---------------|
| `main.js` | App lifecycle, BrowserWindow creation, backend process spawning, IPC handlers |
| `preload.js` | Secure context bridge — exposes whitelisted APIs to the renderer |
| `menu.js` | Native application menu (File, Edit, View, Run, Help) |
| `dataManager.js` | %APPDATA%\QuantumIDE data directory management, migration, logging, window state |

**Data directory** (`%APPDATA%\QuantumIDE\`):
```
workspace/    User code files (migrated from backend/workspace/)
database/     SQLite database copy
logs/         Application logs
settings/     Window state, migration manifest
backups/      Pre-migration snapshots
```

**Key behaviors:**
- On first launch, performs a safe idempotent migration of existing `backend/workspace/` data into `%APPDATA%\QuantumIDE\workspace/`
- Spawns the local backend Node.js process and waits for `/api/health` before loading the UI
- Passes the dynamic backend port to the frontend via `backendUrl` query parameter

---

### Frontend Layer (`frontend/src/`)

| Module | Responsibility |
|--------|---------------|
| `App.jsx` | Root component — workspace state, file management, sync orchestration |
| `components/AuthPage.jsx` | Firebase login/register UI |
| `components/Sidebar.jsx` | File tree, workspace navigation |
| `components/TopBar.jsx` | Language selector, run button, sync status |
| `components/Console.jsx` | Stdin input, stdout/stderr output display |
| `components/AIPanel.jsx` | Gemini AI debug / explain / fix panel |
| `components/History.jsx` | Code execution history viewer |
| `components/Modals.jsx` | All dialog modals (new file, rename, settings, shortcuts, history center) |
| `components/ConflictResolutionModal.jsx` | Local/cloud conflict resolution UI |
| `components/MenuBar.jsx` | Top menu bar |
| `components/StatusBar.jsx` | Bottom status bar (sync status, language, line/col) |
| `utils/workspaceStore.js` | Offline-first localStorage workspace engine |
| `utils/apiConfig.js` | Dynamic backend URL resolution (Electron bridge → env → localhost) |
| `firebase.js` | Firebase client initialization (gitignored — must be created locally) |

**Offline-first architecture:**
1. All edits are written to `localStorage` immediately via `workspaceStore.js`
2. Changes are queued as pending sync operations
3. When online + authenticated, the queue is flushed to the backend
4. On page load, local state and server state are compared — conflicts are surfaced via the ConflictResolutionModal

---

### Backend Layer (`backend/`)

| File | Responsibility |
|------|---------------|
| `server.js` | Express server — all API routes, compiler execution, Gemini AI, workspace CRUD |
| `firebaseAdmin.js` | Firebase Admin SDK initialization |

**API surface:**

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/health` | GET | Server health + cloud connectivity status |
| `/api/compilers` | GET | Available compiler binaries status |
| `/api/compile` | POST | Execute code (C++, Python, Java, JavaScript) |
| `/api/workspace/:uid` | GET | Load user workspace from disk |
| `/api/workspace/:uid` | POST | Save file to user workspace |
| `/api/workspace/:uid/:filename` | DELETE | Delete file from workspace |
| `/api/history/:uid` | GET | Get code execution history |
| `/api/history/:uid` | POST | Record code execution to history |
| `/api/history/:uid/:id` | DELETE | Delete history entry |
| `/api/ai/debug` | POST | Gemini AI debug analysis |
| `/api/ai/explain` | POST | Gemini AI code explanation |
| `/api/ai/fix` | POST | Gemini AI fix suggestion |
| `/api/sync/:uid` | POST | Cloud sync workspace with Firebase |

**Compiler execution model:**
- Code is written to a temp file in `backend/temp/`
- Compiled/run via `child_process.spawn()` with a configurable timeout
- stdout/stderr are streamed and returned as JSON
- Temp files are cleaned up after execution

---

## Data Flow: Code Execution

```
User clicks Run
    │
    ▼
Frontend (App.jsx)
    │  POST /api/compile { language, code, input }
    ▼
Backend (server.js)
    │  Write code to temp file
    │  spawn compiler/interpreter
    │  collect stdout/stderr with timeout
    ▼
Return { output, error, exitCode, executionTime }
    │
    ▼
Console.jsx displays result
    │
    ▼
workspaceStore.js records to history
```

---

## Data Flow: Cloud Sync

```
User edits file
    │
    ▼
workspaceStore.js writes to localStorage + queues sync op
    │
    ▼ (when online + Firebase auth active)
    │
    ├── POST /api/workspace/:uid  →  Backend saves to disk
    │
    └── Firestore update  →  Cloud copy of workspace metadata
```

---

## Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Desktop shell | Electron | 44.x |
| Frontend framework | React | 18.x |
| Code editor | Monaco Editor | 4.x |
| Build tool | Vite | 5.x |
| Backend framework | Express | 4.x |
| Local database | SQLite (better-sqlite3) | 11.x |
| Cloud auth | Firebase Auth | 12.x |
| Cloud storage | Firestore | 12.x |
| AI integration | Gemini API | REST |
| Installer | electron-builder | 26.x |

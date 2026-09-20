# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in QuantumIDE, please report it responsibly:

- **Do not** open a public GitHub issue for security vulnerabilities
- Email: **ravindrans.dev@gmail.com**
- Include a description of the vulnerability and steps to reproduce it
- Allow reasonable time for a fix before public disclosure

---

## Secrets & API Keys

### What must never be committed

| File | Contains | Action |
|------|----------|--------|
| `backend/.env` | Gemini API key, server config | **Never commit** — in `.gitignore` |
| `backend/serviceAccountKey.json` | Firebase private key | **Never commit** — in `.gitignore` |
| `frontend/src/firebase.js` | Firebase client config | **Never commit** — in `.gitignore` |

### If a secret is accidentally committed

1. **Rotate the key immediately** — deleting from the latest commit is not sufficient; the key remains in git history
   - [Rotate Gemini API key](https://aistudio.google.com/app/apikey)
   - [Rotate Firebase service account key](https://console.firebase.google.com/)
2. Use `git filter-repo` or BFG Repo Cleaner to remove the secret from history
3. Force push the cleaned history

---

## Compiler Execution Security

QuantumIDE executes user-supplied code locally using system compilers (g++, python3, javac/java, node). Be aware:

- Execution happens on the **local machine only** — no sandboxing or containerization is applied in the desktop version
- Execution timeout is enforced (default: 10 seconds) to prevent runaway processes
- Temporary compilation files are isolated to `backend/temp/` and cleaned up automatically
- **Do not run untrusted code** if you have sensitive files accessible to the Node.js process

For a cloud-hosted backend (Railway/Render), consider running the backend in a sandboxed environment.

---

## Firebase Security

- Firebase Authentication is used for identity — credentials are never stored locally in plaintext
- Firestore security rules should be configured to restrict user access to their own data
- The Firebase Admin SDK (backend) uses a service account with minimal required permissions
- Firebase client API keys are designed to be restricted by authorized domains in the Firebase Console

---

## Electron Security

- `contextIsolation` is enabled in the Electron renderer
- `nodeIntegration` is disabled in the renderer process
- Only explicitly whitelisted APIs are exposed via `contextBridge` in `preload.js`
- No remote modules are used

---

## Supported Versions

| Version | Supported |
|---------|-----------|
| 2.x | ✅ Yes |
| 1.x | ❌ No |

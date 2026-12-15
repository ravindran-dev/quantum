import React, { useState, useEffect, useRef, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import axios from 'axios';
import TopBar from './components/TopBar';
import Sidebar from './components/Sidebar';
import Console from './components/Console';
import AIPanel from './components/AIPanel';
import StatusBar from './components/StatusBar';
import {
  AuthModal,
  NewFileDialog,
  NewFolderDialog,
  RenameFileDialog,
  HistoryCenterModal,
  SettingsModal,
  ShortcutsModal,
  DebugModal,
  UnsavedChangesModal,
  DeleteConfirmationModal
} from './components/Modals';
import AuthPage from './components/AuthPage';
import ConflictResolutionModal from './components/ConflictResolutionModal';
import TestCasesPanel, { isRunnableFile } from './components/TestCasesPanel';
import ImportCasesDialog from './components/ImportCasesDialog';
import { starterFor } from './utils/boilerplate';
import { registerInlineCompletions } from './utils/inlineCompletion';
import { renameCases } from './utils/testCases';
import { saveViewState, loadViewState, renameViewState, forgetViewState } from './utils/viewState';
import {
  loadLocalWorkspace,
  saveLocalWorkspace,
  updateLocalFile,
  normalizeContent,
  computeContentHash,
  queuePendingAction,
  getPendingQueue,
  dequeuePendingAction,
  recordLocalHistory,
  getLocalHistory
} from './utils/workspaceStore';
import { getBackendUrl } from './utils/apiConfig';
import './App.css';

const BACKEND_URL = getBackendUrl();
const DEFAULT_EMAIL = 'developer@quantum.ide';

import { auth } from './firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';

// Automatically attach Firebase ID Token to all axios requests
axios.interceptors.request.use(async (config) => {
  if (auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      config.headers.Authorization = `Bearer ${token}`;
    } catch (e) {
      console.warn("Failed to attach Firebase token", e);
    }
  }
  return config;
});

const defaultCode = {
  cpp: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    cout << "Hello, Quantum C++!" << endl;\n    return 0;\n}`,
  python: `print("Hello, Quantum Python!")`,
  java: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, Quantum Java!");\n    }\n}`,
  javascript: `console.log("Hello, Quantum JavaScript (Node.js)!");`
};

function detectLanguage(fileName) {
  if (!fileName || typeof fileName !== 'string') return 'cpp';
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.c') || lower.endsWith('.h') || lower.endsWith('.hpp')) return 'cpp';
  return 'cpp'; // C++ is the canonical default language
}

function App() {
  // User Profile State (persisted in localStorage)
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('quantum_user');
      const isActive = localStorage.getItem('quantum_auth_active') === 'true';
      if (isActive && saved) {
        return JSON.parse(saved);
      }
      const isGuest = sessionStorage.getItem('quantum_guest_mode') === 'true';
      if (isGuest) {
        return { uid: 'guest', name: 'Guest Developer', email: 'guest@quantum.ide', bio: 'Guest account' };
      }
      return null;
    } catch (_) {
      return null;
    }
  });

  // Settings State
  const [settings, setSettings] = useState(() => {
    try {
      const saved = localStorage.getItem('quantum_settings');
      return saved ? JSON.parse(saved) : {
        fontSize: 14,
        tabSpaces: 4,
        wordWrap: 'off',
        minimap: false,
        cppStandard: 'c++17',
        optLevel: '-O0'
      };
    } catch (_) {
      return { fontSize: 14, tabSpaces: 4, wordWrap: 'off', minimap: false, cppStandard: 'c++17', optLevel: '-O0' };
    }
  });

  // Theme State
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('quantum_theme') || 'light';
  });

  // Current View: 'ide' or 'auth' (Dedicated login & history portal page)
  // Default when unauthenticated: 'auth' portal
  const [currentView, setCurrentView] = useState(() => {
    if (typeof window !== 'undefined') {
      if (window.location.hash === '#auth' || window.location.search.includes('auth')) {
        return 'auth';
      }
      const isActive = localStorage.getItem('quantum_auth_active') === 'true';
      const isGuest = sessionStorage.getItem('quantum_guest_mode') === 'true';
      if (isActive || isGuest) {
        return 'ide';
      }
    }
    return 'auth';
  });

  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === '#auth') {
        setCurrentView('auth');
      } else if (window.location.hash === '#ide' || window.location.hash === '') {
        const isActive = localStorage.getItem('quantum_auth_active') === 'true';
        const isGuest = sessionStorage.getItem('quantum_guest_mode') === 'true';
        if (isActive || isGuest) {
          setCurrentView('ide');
        } else {
          setCurrentView('auth');
          window.location.hash = '#auth';
        }
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Persistent Offline-First Local Workspace Initializer
  const initialLocalWs = (() => {
    try {
      const userSaved = localStorage.getItem('quantum_user');
      const uid = userSaved ? JSON.parse(userSaved).uid : 'guest';
      return loadLocalWorkspace(uid, 'default');
    } catch (_) {
      return null;
    }
  })();

  const [projectFiles, setProjectFiles] = useState(() => initialLocalWs?.files || []);
  const [activeFileName, setActiveFileName] = useState(() => initialLocalWs?.activeFileName || (initialLocalWs?.files?.[0]?.name || ''));
  const [openTabs, setOpenTabs] = useState(() => initialLocalWs?.openTabs || (initialLocalWs?.activeFileName ? [initialLocalWs.activeFileName] : []));
  const [closedTabsHistory, setClosedTabsHistory] = useState([]);
  const [language, setLanguage] = useState(() => {
    const active = initialLocalWs?.activeFileName;
    return active ? detectLanguage(active) : 'cpp';
  });
  const [folders, setFolders] = useState(() => initialLocalWs?.folders || []);
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState(null);
  const [confirmCloseTabModal, setConfirmCloseTabModal] = useState(null);
  
  // Connection & Synchronization State (Requirement 37)
  const [isOnline, setIsOnline] = useState(() => typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [syncStatus, setSyncStatus] = useState(() => (typeof navigator !== 'undefined' && !navigator.onLine) ? 'OFFLINE' : 'SYNCED');

  // Editor Code State
  const initialCode = initialLocalWs?.files?.find(f => f.name === initialLocalWs.activeFileName)?.content 
    || (initialLocalWs?.files?.[0]?.content) 
    || '';
  const codeRef = useRef(initialCode);
  const editorRef = useRef(null);
  const editorContainerRef = useRef(null);
  const isDirtyRef = useRef(false);
  const [isCopiedCode, setIsCopiedCode] = useState(false);

  // ResizeObserver for automatic editor reflow when panels open/close
  useEffect(() => {
    if (!editorContainerRef.current) return;
    const observer = new ResizeObserver(() => {
      if (editorRef.current) {
        editorRef.current.layout();
      }
    });
    observer.observe(editorContainerRef.current);
    return () => observer.disconnect();
  }, []);

  // Cloud ↔ Local 3-Way Conflict Resolution State (Requirements 10-13)
  const [conflictModalState, setConflictModalState] = useState({
    isOpen: false,
    fileName: '',
    baseContent: '',
    baseRevision: 1,
    localContent: '',
    cloudContent: '',
    localRevision: 1,
    cloudRevision: 1
  });

  const handleCopyCode = () => {
    const text = codeRef.current;
    if (text) {
      navigator.clipboard.writeText(text).catch(() => {});
      setIsCopiedCode(true);
      setTimeout(() => setIsCopiedCode(false), 2000);
    }
  };

  // Status Info
  const [cursorPos, setCursorPos] = useState({ line: 7, col: 1 });
  const [isSaved, setIsSaved] = useState(true);
  const [isSidebarVisible, setIsSidebarVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  const toggleFocusMode = () => {
    setIsFocusMode(prev => {
      const next = !prev;
      if (next) {
        setIsSidebarVisible(false);
        setConsoleSize('collapsed');
      } else {
        setIsSidebarVisible(true);
        setConsoleSize('normal');
      }
      setTimeout(() => {
        if (editorRef.current) editorRef.current.layout();
      }, 50);
      return next;
    });
  };

  // Console State
  const [activeConsoleTab, setActiveConsoleTab] = useState('console');
  // Test cases and Markdown import (ported from the TUI)
  const [showImportCases, setShowImportCases] = useState(false);
  const [testCaseState, setTestCaseState] = useState({ count: 0, running: false, summary: '' });
  const [testCaseReload, setTestCaseReload] = useState(0);
  const [testCaseRunRequest, setTestCaseRunRequest] = useState(0);
  const activeFileNameRef = useRef(activeFileName);
  activeFileNameRef.current = activeFileName;
  const projectFilesRef = useRef(projectFiles);
  projectFilesRef.current = projectFiles;
  const viewStateTimerRef = useRef(null);
  const inlineCompletionRef = useRef(null);
  const [consoleSize, setConsoleSize] = useState('normal'); // 'collapsed', 'normal', 'expanded'
  
  const [consoleHeight, setConsoleHeight] = useState(() => {
    return Number(localStorage.getItem('quantum_console_height')) || 270;
  });
  const consoleHeightRef = useRef(consoleHeight);
  
  useEffect(() => {
    consoleHeightRef.current = consoleHeight;
    localStorage.setItem('quantum_console_height', consoleHeight);
  }, [consoleHeight]);

  const handleResizeStart = (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = consoleHeightRef.current;
    
    const handleMove = (e2) => {
      const delta = startY - e2.clientY;
      const newHeight = startHeight + delta;
      if (newHeight >= 100 && newHeight <= window.innerHeight - 200) {
        setConsoleHeight(newHeight);
        if (consoleSize === 'collapsed') {
          setConsoleSize('normal');
        }
      }
    };
    
    const handleUp = () => {
      document.removeEventListener('pointermove', handleMove);
      document.removeEventListener('pointerup', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (editorRef.current) {
        editorRef.current.layout();
      }
    };

    document.addEventListener('pointermove', handleMove);
    document.addEventListener('pointerup', handleUp);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  };

  const [input, setInputState] = useState('');
  const inputRef = useRef('');
  const setInput = (val) => {
    setInputState(val);
    inputRef.current = val;
  };
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [executionStats, setExecutionStats] = useState('');
  const runRequestIdRef = useRef(0);

  // Modals & Panels Visibility
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState('editor');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  
  // File Dialogs Visibility
  const [showNewFileDialog, setShowNewFileDialog] = useState(false);
  const [showNewFolderDialog, setShowNewFolderDialog] = useState(false);
  const [renamingFileName, setRenamingFileName] = useState(null);
  const [fileToDelete, setFileToDelete] = useState(null);

  // Quantum AI Assistant States
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(false);
  const [aiMode, setAiMode] = useState('debug'); // 'debug' | 'explain' | 'fix' | 'optimize' | 'review' | 'summarize' | 'explain_selection'
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiStatus, setAiStatus] = useState('idle'); // 'idle' | 'loading' | 'success' | 'error'
  const [aiResult, setAiResult] = useState(null);
  const [aiError, setAiError] = useState(null);
  const aiAbortControllerRef = useRef(null);
  const aiRequestIdRef = useRef(0);
  const [authReady, setAuthReady] = useState(false);

  // Toast Helper
  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 2800);
  }, []);

  // Sync theme with DOM document element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('quantum_theme', theme);
  }, [theme]);

  // Auto-persist workspace state locally in browser storage (Requirement 6)
  useEffect(() => {
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    saveLocalWorkspace(effectiveUid, 'default', {
      files: projectFiles,
      openTabs,
      activeFileName,
      folders,
      input
    });
  }, [projectFiles, openTabs, activeFileName, folders, input, user]);

  // Safe online synchronization queue processor (Requirement 5, 38)
  const processSyncQueue = useCallback(async () => {
    if (!navigator.onLine) {
      setSyncStatus('OFFLINE');
      return;
    }
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    const queue = getPendingQueue(effectiveUid, 'default');

    if (queue.length === 0) {
      setSyncStatus('SYNCED');
      return;
    }

    setSyncStatus('SYNCING');
    let hasConflict = false;

    for (const item of queue) {
      try {
        if (item.type === 'SAVE') {
          const res = await axios.post(`${BACKEND_URL}/api/project-files/save`, {
            projectId: 'default',
            name: item.name,
            content: item.content,
            input: item.input || '',
            revision: item.revision,
            expectedRevision: item.baseRevision || item.revision,
            baseRevision: item.baseRevision,
            baseContentHash: item.baseContentHash,
            contentHash: item.contentHash,
            changeSource: item.changeSource || 'USER_SAVE'
          });
          dequeuePendingAction(effectiveUid, 'default', item.name, 'SAVE');
          if (res.data?.success && res.data?.revision) {
            setProjectFiles(prev => prev.map(f => f.name === item.name ? {
              ...f,
              revision: res.data.revision,
              contentHash: res.data.contentHash,
              baseRevision: res.data.revision,
              baseContentHash: res.data.contentHash,
              pendingSync: false
            } : f));
          }
        } else if (item.type === 'CREATE') {
          await axios.post(`${BACKEND_URL}/api/project-files/create`, {
            projectId: 'default',
            name: item.name,
            content: item.content
          });
          dequeuePendingAction(effectiveUid, 'default', item.name, 'CREATE');
        } else if (item.type === 'DELETE') {
          await axios.post(`${BACKEND_URL}/api/project-files/delete`, {
            projectId: 'default',
            name: item.name,
            filename: item.name,
            uid: effectiveUid
          });
          dequeuePendingAction(effectiveUid, 'default', item.name, 'DELETE');
        } else if (item.type === 'RENAME') {
          await axios.post(`${BACKEND_URL}/api/project-files/rename`, {
            projectId: 'default',
            oldName: item.oldName,
            newName: item.newName
          });
          dequeuePendingAction(effectiveUid, 'default', item.oldName, 'RENAME');
        }
      } catch (err) {
        if (err.response?.status === 409) {
          hasConflict = true;
          const { serverRevision, serverContent, baseContent } = err.response.data || {};
          const localNorm = normalizeContent(item.content || '');
          const serverNorm = normalizeContent(serverContent || '');
          if (computeContentHash(localNorm) === computeContentHash(serverNorm)) {
            dequeuePendingAction(effectiveUid, 'default', item.name, 'SAVE');
            setProjectFiles(prev => prev.map(f => f.name === item.name ? {
              ...f,
              revision: serverRevision,
              pendingSync: false
            } : f));
          } else {
            setSyncStatus('CONFLICT');
            setConflictModalState({
              isOpen: true,
              fileName: item.name,
              baseContent: baseContent || '',
              baseRevision: item.baseRevision || 1,
              localContent: item.content,
              cloudContent: serverContent || '',
              localRevision: item.revision,
              cloudRevision: serverRevision || (item.revision + 1)
            });
            break;
          }
        }
      }
    }

    if (!hasConflict) {
      setSyncStatus('SYNCED');
      showToast('All pending changes synchronized with cloud.');
    }
  }, [user, showToast]);

  // Online / Offline Connection Awareness with Proactive Backend Health Probing (Requirement 37)
  useEffect(() => {
    let isMounted = true;

    const probeConnectivity = async () => {
      try {
        const res = await axios.get(`${BACKEND_URL}/api/health`, { timeout: 2000 });
        if (!isMounted) return;
        const cloudOnline = !!res.data?.cloudOnline;
        setIsOnline(cloudOnline);

        const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
        const queue = getPendingQueue(effectiveUid, 'default');

        if (cloudOnline) {
          if (queue.length > 0 && syncStatus !== 'SYNCING') {
            processSyncQueue();
          } else if (syncStatus === 'OFFLINE' && queue.length === 0) {
            setSyncStatus('SYNCED');
          }
        } else {
          setSyncStatus('OFFLINE');
        }
      } catch (_) {
        if (isMounted) {
          setIsOnline(false);
          setSyncStatus('OFFLINE');
        }
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      setSyncStatus('SYNCING');
      showToast('Network connected. Synchronizing workspace...');
      processSyncQueue();
      probeConnectivity();
    };

    const handleOffline = () => {
      setIsOnline(false);
      setSyncStatus('OFFLINE');
      showToast('Working offline. All changes saved locally.');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Initial probe and recurring health checks every 8 seconds
    probeConnectivity();
    const interval = setInterval(probeConnectivity, 8000);

    return () => {
      isMounted = false;
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [processSyncQueue, showToast, user, syncStatus]);

  // Offline-First Workspace Loader (Requirements 4, 36)
  const loadWorkspace = useCallback(async (targetUid) => {
    const effectiveUid = targetUid || (auth.currentUser ? auth.currentUser.uid : 'guest');
    const localWs = loadLocalWorkspace(effectiveUid, 'default');

    // If offline: populate immediately from local persistent store
    if (!navigator.onLine) {
      if (localWs && localWs.files && localWs.files.length > 0) {
        setProjectFiles(localWs.files);
        if (localWs.folders) setFolders(localWs.folders);
        const target = localWs.files.find(f => f.name === localWs.activeFileName) || localWs.files[0];
        setActiveFileName(target.name);
        const lang = target.language || detectLanguage(target.name);
        setLanguage(lang);
        setOpenTabs(localWs.openTabs && localWs.openTabs.length > 0 ? localWs.openTabs : [target.name]);
        codeRef.current = target.content || '';
        isDirtyRef.current = false;
        setIsSaved(true);
        if (editorRef.current) editorRef.current.setValue(target.content || '');
      }
      setIsWorkspaceLoading(false);
      setSyncStatus('OFFLINE');
      return;
    }

    setIsWorkspaceLoading(true);
    setWorkspaceError(null);
    setSyncStatus('SYNCING');

    try {
      let headers = {};
      if (auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        } catch (_) {}
      }

      const response = await axios.get(`${BACKEND_URL}/api/project-files/${effectiveUid}/default`, { headers });
      const rawFiles = response.data?.files || [];
      const uniqueMap = new Map();
      rawFiles.forEach(f => {
        const cleanName = f.name.replace(/^(?:default|projects?)\//i, '');
        if (!uniqueMap.has(cleanName)) {
          const norm = normalizeContent(f.content || '');
          const hash = f.contentHash || computeContentHash(norm);
          uniqueMap.set(cleanName, {
            ...f,
            name: cleanName,
            contentHash: hash,
            baseContentHash: hash,
            baseRevision: f.revision || 1
          });
        }
      });
      let files = Array.from(uniqueMap.values());

      // If local store has files not yet in cloud or newer pending sync, preserve them
      if (localWs && localWs.files && localWs.files.length > 0) {
        localWs.files.forEach(loc => {
          if (!uniqueMap.has(loc.name)) {
            files.push(loc);
          } else {
            const cld = uniqueMap.get(loc.name);
            if (loc.pendingSync && (loc.revision || 1) > (cld.revision || 1)) {
              uniqueMap.set(loc.name, { ...cld, ...loc });
            }
          }
        });
        files = Array.from(uniqueMap.values());
      }

      files.sort((a, b) => a.name.localeCompare(b.name));
      setProjectFiles(files);

      if (files.length > 0) {
        const target = files.find(f => f.name === (activeFileName || localWs?.activeFileName)) || files[0];
        setActiveFileName(target.name);
        const lang = target.language || detectLanguage(target.name);
        setLanguage(lang);
        setOpenTabs(prev => {
          const valid = prev.filter(t => files.some(f => f.name === t));
          if (valid.length > 0) return valid;
          if (localWs?.openTabs && localWs.openTabs.length > 0) {
            const locValid = localWs.openTabs.filter(t => files.some(f => f.name === t));
            if (locValid.length > 0) return locValid;
          }
          return [target.name];
        });
        codeRef.current = target.content || '';
        isDirtyRef.current = false;
        setIsSaved(true);
        if (editorRef.current) {
          editorRef.current.setValue(target.content || '');
        }
      } else {
        setActiveFileName('');
        setOpenTabs([]);
        codeRef.current = '';
        isDirtyRef.current = false;
        setIsSaved(true);
        if (editorRef.current) {
          editorRef.current.setValue('');
        }
      }

      if (response.data?.offline) {
        setSyncStatus('OFFLINE');
      } else {
        setSyncStatus('SYNCED');
      }
    } catch (err) {
      console.warn('Cloud fetch failed, using local workspace store:', err);
      if (localWs && localWs.files && localWs.files.length > 0) {
        setProjectFiles(localWs.files);
        const target = localWs.files.find(f => f.name === localWs.activeFileName) || localWs.files[0];
        setActiveFileName(target.name);
        setLanguage(target.language || detectLanguage(target.name));
        setOpenTabs(localWs.openTabs || [target.name]);
        codeRef.current = target.content || '';
        if (editorRef.current) editorRef.current.setValue(target.content || '');
        setSyncStatus('OFFLINE');
      } else {
        setWorkspaceError(err.response?.data?.error || 'Workspace unavailable. Could not retrieve files.');
      }
    } finally {
      setIsWorkspaceLoading(false);
    }
  }, [activeFileName]);

  // Sync user profile & fetch real workspace on Firebase Auth state change
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        const authedProfile = {
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          name: firebaseUser.displayName || 'Developer',
          bio: 'Authenticated Developer'
        };
        setUser(authedProfile);
        localStorage.setItem('quantum_auth_active', 'true');
        localStorage.setItem('quantum_user', JSON.stringify(authedProfile));
        sessionStorage.removeItem('quantum_guest_mode');
        await loadWorkspace(firebaseUser.uid);
        if (window.location.hash !== '#auth') {
          setCurrentView('ide');
        }
      } else {
        const isGuest = sessionStorage.getItem('quantum_guest_mode') === 'true';
        if (isGuest) {
          const guestProfile = {
            uid: 'guest',
            name: 'Guest Developer',
            email: 'guest@quantum.ide',
            bio: 'Guest account'
          };
          setUser(guestProfile);
          await loadWorkspace('guest');
        } else {
          // If not logged in and not explicitly guest -> stay on / switch to auth portal
          setUser(null);
          localStorage.removeItem('quantum_auth_active');
          localStorage.removeItem('quantum_user');
          setCurrentView('auth');
        }
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, [loadWorkspace]);

  // Monaco editor configuration & mount
  const currentUid = () => user?.uid || auth.currentUser?.uid || 'guest';

  const restoreViewState = (fileName) => {
    const editor = editorRef.current;
    if (!editor || !fileName) return;
    const state = loadViewState(currentUid(), fileName);
    if (state) {
      try {
        editor.restoreViewState(state);
      } catch (_) {
        // A state saved for older content can point past the end; Monaco clamps most of it.
      }
    }
  };

  const flushViewState = (fileName) => {
    clearTimeout(viewStateTimerRef.current);
    if (fileName && editorRef.current) saveViewState(currentUid(), fileName, editorRef.current.saveViewState());
  };

  // Restore the cursor whenever another file becomes active (tab switch, reload, rename)
  useEffect(() => {
    if (activeFileName) restoreViewState(activeFileName);
  }, [activeFileName]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => inlineCompletionRef.current?.dispose(), []);

  const handleEditorDidMount = (editor, monaco) => {
    editorRef.current = editor;

    // Inline identifier completion (ghost text), ported from the TUI.
    // Other open tabs in the same language feed the suggestions.
    inlineCompletionRef.current?.dispose();
    inlineCompletionRef.current = registerInlineCompletions(monaco, (languageId) => {
      const current = activeFileNameRef.current;
      return projectFilesRef.current
        .filter((f) => f.name !== current && (f.language || detectLanguage(f.name)) === languageId)
        .map((f) => f.content || '');
    });

    // Remember the cursor and scroll position per file
    const rememberViewState = () => {
      clearTimeout(viewStateTimerRef.current);
      viewStateTimerRef.current = setTimeout(() => {
        const name = activeFileNameRef.current;
        if (name && editorRef.current) saveViewState(currentUid(), name, editorRef.current.saveViewState());
      }, 400);
    };
    editor.onDidChangeCursorPosition(rememberViewState);
    editor.onDidScrollChange(rememberViewState);
    restoreViewState(activeFileNameRef.current);

    // Track cursor position
    editor.onDidChangeCursorPosition((e) => {
      setCursorPos({
        line: e.position.lineNumber,
        col: e.position.column
      });
    });

    // Define themes
    monaco.editor.defineTheme('quantum-light', {
      base: 'vs',
      inherit: true,
      rules: [
        { token: 'keyword', foreground: '0000ff' },
        { token: 'string', foreground: 'a31515' },
        { token: 'comment', foreground: '008000', fontStyle: 'italic' },
        { token: 'number', foreground: '098658' }
      ],
      colors: {
        'editor.background': '#ffffff',
        'editor.lineHighlightBackground': '#f8fafc',
        'editorLineNumber.foreground': '#94a3b8',
        'editorLineNumber.activeForeground': '#2563eb'
      }
    });

    monaco.editor.defineTheme('quantum-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: '', background: '000000', foreground: 'd4d4d4' },
        { token: 'keyword', foreground: '569cd6' },
        { token: 'keyword.control', foreground: 'c586c0' },
        { token: 'keyword.directive', foreground: 'c586c0' },
        { token: 'type', foreground: '4ec9b0' },
        { token: 'type.identifier', foreground: '4ec9b0' },
        { token: 'string', foreground: 'ce9178' },
        { token: 'comment', foreground: '6a9955', fontStyle: 'italic' },
        { token: 'number', foreground: 'b5cea8' },
        { token: 'identifier', foreground: '9cdcfe' },
        { token: 'function', foreground: 'dcdcaa' },
        { token: 'delimiter', foreground: 'd4d4d4' },
        { token: 'operator', foreground: 'd4d4d4' }
      ],
      colors: {
        'editor.background': '#000000',
        'editorGutter.background': '#000000',
        'editor.lineHighlightBackground': '#0c0c0c',
        'editorLineNumber.foreground': '#555555',
        'editorLineNumber.activeForeground': '#e0e0e0',
        'editorCursor.foreground': '#ffffff',
        'editor.selectionBackground': '#2a2d32',
        'editor.inactiveSelectionBackground': '#1c1e22',
        'editorBracketMatch.background': '#202020',
        'editorBracketMatch.border': '#505050'
      }
    });

    monaco.editor.setTheme(theme === 'dark' ? 'quantum-dark' : 'quantum-light');

    // Register Quick AI Explain Selection Action in Monaco Context Menu
    editor.addAction({
      id: 'quantum-ai-explain-selection',
      label: 'Explain with Quantum AI',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 1.5,
      run: (ed) => {
        const selection = ed.getSelection();
        const selectedText = ed.getModel().getValueInRange(selection);
        if (selectedText && selectedText.trim()) {
          handleRunAiAnalysis('explain_selection', selectedText);
        } else {
          handleRunAiAnalysis('explain');
        }
      }
    });
  };

  // Update theme in Monaco when theme state changes
  useEffect(() => {
    if (editorRef.current && window.monaco) {
      window.monaco.editor.setTheme(theme === 'dark' ? 'quantum-dark' : 'quantum-light');
    }
  }, [theme]);

  const autoSaveTimerRef = useRef(null);
  const saveVersionRef = useRef(0);

  // Handle editor text change (lightweight - prevents whole app re-renders)
  const handleEditorChange = (value) => {
    codeRef.current = value || '';
    if (isDirtyRef.current === false) {
      isDirtyRef.current = true;
      setIsSaved(false);
    }
    
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    const capturedFileName = activeFileName;
    autoSaveTimerRef.current = setTimeout(() => {
      debouncedSave(value, capturedFileName);
    }, 1500);
  };

  const debouncedSave = useCallback(async (content, fileName) => {
    if (!fileName) return;
    saveVersionRef.current += 1;
    const currentVersion = saveVersionRef.current;

    const targetFile = projectFiles.find(f => f.name === fileName);
    const currentRev = targetFile?.revision || 1;
    const baseRev = targetFile?.baseRevision || currentRev;
    const norm = normalizeContent(content);
    const hash = computeContentHash(norm);
    const baseHash = targetFile?.baseContentHash || targetFile?.contentHash || hash;
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';

    // 1. Update local state immediately
    setProjectFiles(prev => prev.map(f => f.name === fileName ? {
      ...f,
      content,
      contentHash: hash,
      pendingSync: !navigator.onLine
    } : f));

    // Update browser persistent store
    updateLocalFile(effectiveUid, 'default', fileName, content, {
      revision: currentRev,
      baseRevision: baseRev,
      baseContentHash: baseHash,
      contentHash: hash,
      pendingSync: !navigator.onLine
    });

    if (currentVersion === saveVersionRef.current && activeFileName === fileName && codeRef.current === content) {
      isDirtyRef.current = false;
      setIsSaved(true);
    }

    // 2. If OFFLINE: never attempt cloud write, record local snapshot & queue
    if (!navigator.onLine) {
      setSyncStatus('OFFLINE');
      queuePendingAction(effectiveUid, 'default', {
        type: 'SAVE',
        name: fileName,
        content,
        input: inputRef.current,
        revision: currentRev,
        baseRevision: baseRev,
        baseContentHash: baseHash,
        contentHash: hash
      });
      return;
    }

    // 3. Online: Safe sync with revert-to-original detection
    try {
      setSyncStatus('SYNCING');
      const res = await axios.post(`${BACKEND_URL}/api/project-files/save`, {
        projectId: 'default',
        name: fileName,
        content,
        input: inputRef.current,
        revision: currentRev,
        expectedRevision: currentRev,
        baseRevision: baseRev,
        baseContentHash: baseHash,
        contentHash: hash,
        changeSource: 'USER_SAVE'
      });

      if (res.data?.success && res.data?.revision) {
        setProjectFiles(prev => prev.map(f => f.name === fileName ? {
          ...f,
          revision: res.data.revision,
          contentHash: res.data.contentHash,
          baseRevision: res.data.revision,
          baseContentHash: res.data.contentHash,
          updated_at: res.data.updated_at,
          pendingSync: false
        } : f));
        setSyncStatus('SYNCED');
      }
    } catch (e) {
      if (e.response?.status === 409) {
        const { serverRevision, serverContent, baseContent } = e.response.data || {};
        const serverNorm = normalizeContent(serverContent || '');
        const serverHash = computeContentHash(serverNorm);

        // Case C: Contents are identical or user reverted to original (Section 9)
        if (hash === serverHash || hash === baseHash) {
          setProjectFiles(prev => prev.map(f => f.name === fileName ? {
            ...f,
            revision: serverRevision,
            contentHash: serverHash,
            baseRevision: serverRevision,
            baseContentHash: serverHash,
            pendingSync: false
          } : f));
          setSyncStatus('SYNCED');
          return;
        }

        // Case D: Genuine conflict! (Section 10)
        setSyncStatus('CONFLICT');
        setConflictModalState({
          isOpen: true,
          fileName,
          baseContent: baseContent || '',
          baseRevision: baseRev,
          localContent: content,
          cloudContent: serverContent || '',
          localRevision: currentRev,
          cloudRevision: serverRevision || (currentRev + 1)
        });
        showToast(`⚠️ Conflict detected on ${fileName}. Save paused for resolution.`);
        setIsSaved(false);
        isDirtyRef.current = true;
      } else {
        setSyncStatus('SYNCED');
      }
    }
  }, [projectFiles, activeFileName, user, showToast]);

  // Explicit Save File to Disk & Cloud with Revision Protection
  const saveCurrentFile = useCallback(async () => {
    if (!activeFileName) return;
    const contentToSave = codeRef.current;
    const targetFile = projectFiles.find(f => f.name === activeFileName);
    const currentRev = targetFile?.revision || 1;
    const baseRev = targetFile?.baseRevision || currentRev;
    const norm = normalizeContent(contentToSave);
    const hash = computeContentHash(norm);
    const baseHash = targetFile?.baseContentHash || targetFile?.contentHash || hash;
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';

    // 1. Update local state and persistent storage
    setProjectFiles(prev => prev.map(f => f.name === activeFileName ? {
      ...f,
      content: contentToSave,
      contentHash: hash,
      pendingSync: !navigator.onLine
    } : f));
    isDirtyRef.current = false;
    setIsSaved(true);

    updateLocalFile(effectiveUid, 'default', activeFileName, contentToSave, {
      revision: currentRev,
      baseRevision: baseRev,
      baseContentHash: baseHash,
      contentHash: hash,
      pendingSync: !navigator.onLine
    });

    // Record local history snapshot (deduplicated)
    recordLocalHistory(effectiveUid, 'default', {
      filename: activeFileName,
      language: targetFile?.language || detectLanguage(activeFileName),
      code: contentToSave,
      input: inputRef.current,
      revision: currentRev,
      contentHash: hash,
      changeSource: 'USER_SAVE',
      message: 'Manual Save'
    });

    // 2. If OFFLINE: queue and exit
    if (!navigator.onLine) {
      setSyncStatus('OFFLINE');
      queuePendingAction(effectiveUid, 'default', {
        type: 'SAVE',
        name: activeFileName,
        content: contentToSave,
        input: inputRef.current,
        revision: currentRev,
        baseRevision: baseRev,
        baseContentHash: baseHash,
        contentHash: hash,
        changeSource: 'USER_SAVE'
      });
      showToast(`Saved locally: ${activeFileName} (Offline mode)`);
      return;
    }

    // 3. Online: Safe Cloud Save
    try {
      setSyncStatus('SYNCING');
      const res = await axios.post(`${BACKEND_URL}/api/project-files/save`, {
        projectId: 'default',
        name: activeFileName,
        content: contentToSave,
        input: inputRef.current,
        revision: currentRev,
        expectedRevision: currentRev,
        baseRevision: baseRev,
        baseContentHash: baseHash,
        contentHash: hash,
        changeSource: 'USER_SAVE'
      });

      if (res.data?.offline) {
        // Backend saved file locally because Firestore is unreachable
        setSyncStatus('OFFLINE');
        queuePendingAction(effectiveUid, 'default', {
          type: 'SAVE',
          name: activeFileName,
          content: contentToSave,
          input: inputRef.current,
          revision: res.data.revision || currentRev,
          baseRevision: baseRev,
          baseContentHash: baseHash,
          contentHash: hash,
          changeSource: 'USER_SAVE'
        });
        showToast(`Saved locally: ${activeFileName} (Offline mode)`);
        return;
      }

      if (res.data?.success && res.data?.revision) {
        setProjectFiles(prev => prev.map(f => f.name === activeFileName ? {
          ...f,
          revision: res.data.revision,
          contentHash: res.data.contentHash,
          baseRevision: res.data.revision,
          baseContentHash: res.data.contentHash,
          updated_at: res.data.updated_at,
          pendingSync: false
        } : f));
        setSyncStatus('SYNCED');
        showToast(`Saved ${activeFileName} (R${res.data.revision})`);
      }
    } catch (e) {
      if (e.response?.status === 409) {
        const { serverRevision, serverContent, baseContent } = e.response.data || {};
        const serverNorm = normalizeContent(serverContent || '');
        const serverHash = computeContentHash(serverNorm);

        if (hash === serverHash || hash === baseHash) {
          setProjectFiles(prev => prev.map(f => f.name === activeFileName ? {
            ...f,
            revision: serverRevision,
            contentHash: serverHash,
            baseRevision: serverRevision,
            baseContentHash: serverHash,
            pendingSync: false
          } : f));
          setSyncStatus('SYNCED');
          showToast(`Synchronized ${activeFileName} (R${serverRevision})`);
          return;
        }

        setSyncStatus('CONFLICT');
        setConflictModalState({
          isOpen: true,
          fileName: activeFileName,
          baseContent: baseContent || '',
          baseRevision: baseRev,
          localContent: contentToSave,
          cloudContent: serverContent || '',
          localRevision: currentRev,
          cloudRevision: serverRevision || (currentRev + 1)
        });
        showToast(`⚠️ Conflict detected on ${activeFileName}. Save paused for resolution.`);
        setIsSaved(false);
        isDirtyRef.current = true;
      } else {
        // Network or server offline: preserve local edits and queue for sync
        setSyncStatus('OFFLINE');
        queuePendingAction(effectiveUid, 'default', {
          type: 'SAVE',
          name: activeFileName,
          content: contentToSave,
          input: inputRef.current,
          revision: currentRev,
          baseRevision: baseRev,
          baseContentHash: baseHash,
          contentHash: hash,
          changeSource: 'USER_SAVE'
        });
        showToast(`Saved locally: ${activeFileName} (Offline mode)`);
      }
    }
  }, [activeFileName, projectFiles, user, showToast]);

  // Handle user decision in 3-Way Conflict Resolution UI (Requirements 12, 13)
  const handleResolveConflict = async (chosenContent, choiceType) => {
    const fileName = conflictModalState.fileName;
    const localRev = conflictModalState.localRevision;
    const cloudRev = conflictModalState.cloudRevision;
    const nextCanonicalRev = Math.max(Number(localRev) || 1, Number(cloudRev) || 1) + 1;
    const norm = normalizeContent(chosenContent);
    const hash = computeContentHash(norm);
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';

    // 1. Immediately apply resolution locally in editor & local store
    codeRef.current = chosenContent;
    if (editorRef.current && activeFileName === fileName) {
      editorRef.current.setValue(chosenContent);
    }
    setProjectFiles(prev => prev.map(f => f.name === fileName ? {
      ...f,
      content: chosenContent,
      revision: nextCanonicalRev,
      baseRevision: nextCanonicalRev,
      contentHash: hash,
      baseContentHash: hash,
      pendingSync: false
    } : f));
    isDirtyRef.current = false;
    setIsSaved(true);
    setConflictModalState(prev => ({ ...prev, isOpen: false }));

    updateLocalFile(effectiveUid, 'default', fileName, chosenContent, {
      revision: nextCanonicalRev,
      baseRevision: nextCanonicalRev,
      contentHash: hash,
      baseContentHash: hash,
      pendingSync: false
    });

    recordLocalHistory(effectiveUid, 'default', {
      filename: fileName,
      language: detectLanguage(fileName),
      code: chosenContent,
      input: inputRef.current,
      revision: nextCanonicalRev,
      contentHash: hash,
      changeSource: 'CONFLICT_RESOLUTION',
      message: `Conflict Resolved (${choiceType})`
    });

    // 2. Synchronize canonical version to cloud
    try {
      setSyncStatus('SYNCING');
      const res = await axios.post(`${BACKEND_URL}/api/project-files/resolve-conflict`, {
        projectId: 'default',
        name: fileName,
        content: chosenContent,
        input: inputRef.current,
        localRevision: localRev,
        cloudRevision: cloudRev,
        resolutionChoice: choiceType
      });

      if (res.data?.success) {
        const canonicalRev = res.data.revision || nextCanonicalRev;
        setProjectFiles(prev => prev.map(f => f.name === fileName ? {
          ...f,
          revision: canonicalRev,
          baseRevision: canonicalRev,
          contentHash: res.data.contentHash,
          baseContentHash: res.data.contentHash,
          updated_at: res.data.updated_at,
          pendingSync: false
        } : f));
        setSyncStatus('SYNCED');
        showToast(`✔ Conflict resolved: ${fileName} → Canonical R${canonicalRev}`);
      }
    } catch (err) {
      setSyncStatus('SYNCED');
      showToast(`Conflict resolved locally: ${fileName} (Canonical R${nextCanonicalRev})`);
    }
  };

  // Open file
  const openFile = (file) => {
    if (!file) return;
    if (activeFileName && activeFileName !== file.name) flushViewState(activeFileName);

    if (isDirtyRef.current && activeFileName && activeFileName !== file.name) {
      // Autosave current active file content before switching
      const prevName = activeFileName;
      const prevContent = codeRef.current;
      const prevTarget = projectFiles.find(f => f.name === prevName);
      const prevRev = prevTarget?.revision || 1;
      setProjectFiles(prev => prev.map(f => f.name === prevName ? { ...f, content: prevContent } : f));
      axios.post(`${BACKEND_URL}/api/project-files/save`, {
        projectId: 'default',
        name: prevName,
        content: prevContent,
        input: inputRef.current,
        revision: prevRev,
        expectedRevision: prevRev
      }).then(res => {
        if (res.data?.success && res.data?.revision) {
          setProjectFiles(prev => prev.map(f => f.name === prevName ? {
            ...f,
            revision: res.data.revision,
            contentHash: res.data.contentHash,
            updated_at: res.data.updated_at
          } : f));
        }
      }).catch(() => {});
    }

    setActiveFileName(file.name);
    const lang = file.language || detectLanguage(file.name);
    setLanguage(lang);
    codeRef.current = file.content || '';
    isDirtyRef.current = false;
    setIsSaved(true);

    if (editorRef.current) {
      editorRef.current.setValue(file.content || '');
      restoreViewState(file.name);
    }

    if (!openTabs.includes(file.name)) {
      setOpenTabs(prev => [...prev, file.name]);
    }
  };

  // Request close tab (checks dirty state)
  const requestCloseTab = (fileName, e) => {
    if (e) {
      e.stopPropagation();
      e.preventDefault();
    }
    // Check if the tab has unsaved changes
    if (activeFileName === fileName && isDirtyRef.current) {
      setConfirmCloseTabModal(fileName);
      return;
    }
    closeTabDirectly(fileName);
  };

  // Close tab directly with predictable adjacent tab activation
  const closeTabDirectly = (fileName) => {
    const tabIndex = openTabs.indexOf(fileName);
    const newTabs = openTabs.filter(t => t !== fileName);
    setOpenTabs(newTabs);
    setClosedTabsHistory(prev => [fileName, ...prev.filter(f => f !== fileName)].slice(0, 10));

    if (activeFileName === fileName) {
      if (newTabs.length > 0) {
        // Predictable selection: pick adjacent tab at same index, or previous if at end
        const nextTabName = tabIndex < newTabs.length ? newTabs[tabIndex] : newTabs[newTabs.length - 1];
        const nextFile = projectFiles.find(f => f.name === nextTabName);
        if (nextFile) openFile(nextFile);
      } else {
        setActiveFileName('');
        codeRef.current = '';
        isDirtyRef.current = false;
        setIsSaved(true);
        if (editorRef.current) editorRef.current.setValue('');
      }
    }
  };

  // Reopen last closed tab (Ctrl+Shift+T)
  const reopenClosedTab = useCallback(() => {
    if (closedTabsHistory.length === 0) {
      showToast('No recently closed tabs');
      return;
    }
    const [tabToReopen, ...rest] = closedTabsHistory;
    setClosedTabsHistory(rest);
    const targetFile = projectFiles.find(f => f.name === tabToReopen);
    if (targetFile) {
      openFile(targetFile);
      showToast(`Reopened ${tabToReopen}`);
    }
  }, [closedTabsHistory, projectFiles, showToast]);

  // Create new file (via dialog - Requirement 4)
  const handleCreateFile = async (rawName) => {
    const trimmed = (rawName || '').trim();
    if (!trimmed) return;
    
    // Default language is C++. If no extension provided, assign C++
    const cleanTrimmed = trimmed.replace(/^(?:default|projects?)\//i, '');
    const lang = detectLanguage(cleanTrimmed);
    const starter = starterFor(cleanTrimmed);
    const norm = normalizeContent(starter);
    const hash = computeContentHash(norm);
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    const newFile = {
      name: cleanTrimmed,
      language: lang,
      content: starter,
      revision: 1,
      baseRevision: 1,
      contentHash: hash,
      baseContentHash: hash,
      pendingSync: !navigator.onLine
    };

    setProjectFiles(prev => {
      const filtered = prev.filter(f => f.name !== cleanTrimmed);
      return [...filtered, newFile];
    });
    openFile(newFile);

    updateLocalFile(effectiveUid, 'default', cleanTrimmed, starter, {
      language: lang,
      revision: 1,
      contentHash: hash,
      pendingSync: !navigator.onLine
    });

    if (!navigator.onLine) {
      queuePendingAction(effectiveUid, 'default', {
        type: 'CREATE',
        name: cleanTrimmed,
        content: starter
      });
      showToast(`Created ${cleanTrimmed} (saved locally)`);
      return;
    }

    try {
      await axios.post(`${BACKEND_URL}/api/project-files/create`, {
        projectId: 'default',
        name: cleanTrimmed,
        content: starter
      });
      showToast(`Created ${cleanTrimmed}`);
    } catch (e) {
      showToast(`Created ${cleanTrimmed} (saved locally)`);
    }
  };

  // Upload file from computer
  const handleUploadFile = async (fileName, content, size) => {
    const cleanFileName = fileName.replace(/^(?:default|projects?)\//i, '');
    const lang = detectLanguage(cleanFileName);
    const norm = normalizeContent(content);
    const hash = computeContentHash(norm);
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    const uploaded = {
      name: cleanFileName,
      language: lang,
      content,
      revision: 1,
      baseRevision: 1,
      contentHash: hash,
      baseContentHash: hash,
      pendingSync: !navigator.onLine
    };

    setProjectFiles(prev => {
      const filtered = prev.filter(f => f.name.toLowerCase() !== cleanFileName.toLowerCase());
      return [...filtered, uploaded];
    });

    openFile(uploaded);

    updateLocalFile(effectiveUid, 'default', cleanFileName, content, {
      language: lang,
      revision: 1,
      contentHash: hash,
      pendingSync: !navigator.onLine
    });

    if (!navigator.onLine) {
      queuePendingAction(effectiveUid, 'default', {
        type: 'SAVE',
        name: cleanFileName,
        content,
        revision: 1,
        contentHash: hash
      });
      showToast(`Imported ${cleanFileName} (saved locally)`);
      return;
    }

    try {
      await axios.post(`${BACKEND_URL}/api/project-files/save`, {
        projectId: 'default',
        name: fileName,
        content,
        input: '',
        revision: 1
      });

      axios.post(`${BACKEND_URL}/api/import-history`, {
        uid: user?.uid || 'guest',
        filename: fileName,
        importSource: 'Local Upload',
        status: 'completed',
        fileSize: size || content.length
      }).catch(() => {});

      showToast(`Imported ${fileName}`);
    } catch (e) {
      showToast(`Imported ${fileName} (saved locally)`);
    }
  };

  // Create new folder
  const handleCreateFolder = async (folderName) => {
    setFolders(prev => [...prev, { name: folderName, expanded: true }]);
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    if (!navigator.onLine) {
      showToast(`Folder "${folderName}" created locally`);
      return;
    }
    try {
      await axios.post(`${BACKEND_URL}/api/project-files/folder`, {
        projectId: 'default',
        folderName
      });
      showToast(`Folder "${folderName}" created`);
    } catch (e) {
      showToast(`Folder "${folderName}" created locally`);
    }
  };

  const toggleFolder = (folderName) => {
    setFolders(prev => prev.map(f => f.name === folderName ? { ...f, expanded: !f.expanded } : f));
  };

  // Delete file - open custom modal
  const deleteFile = (fileName) => {
    if (!fileName) return;
    setFileToDelete(fileName);
  };

  // Perform Fast Atomic Local & Cloud Deletion
  const confirmDeleteFile = async (fileName) => {
    if (!fileName) return;
    const targetName = fileName;
    setFileToDelete(null);
    forgetViewState(currentUid(), targetName);

    // 1. Instant optimistic UI update
    setProjectFiles(prev => prev.filter(f => f.name !== targetName));
    if (openTabs.includes(targetName)) {
      closeTabDirectly(targetName);
    } else if (activeFileName === targetName) {
      setActiveFileName('');
      codeRef.current = '';
      if (editorRef.current) editorRef.current.setValue('');
    }

    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    const effectiveEmail = user?.email || auth.currentUser?.email || '';

    // Remove from local store
    const localWs = loadLocalWorkspace(effectiveUid, 'default') || { files: [] };
    localWs.files = (localWs.files || []).filter(f => f.name !== targetName);
    saveLocalWorkspace(effectiveUid, 'default', localWs);

    if (!navigator.onLine) {
      queuePendingAction(effectiveUid, 'default', {
        type: 'DELETE',
        name: targetName
      });
      showToast(`Deleted ${targetName} (local update)`);
      return;
    }

    // 2. Perform cloud deletion
    try {
      await axios.post(`${BACKEND_URL}/api/project-files/delete`, {
        projectId: 'default',
        name: targetName,
        filename: targetName,
        uid: effectiveUid,
        email: effectiveEmail
      });
      showToast(`Deleted ${targetName}`);
    } catch (e) {
      console.warn('Delete notice:', e);
      showToast(`Deleted ${targetName} (local update)`);
    }
  };

  // Rename file
  const handleRenameFile = async (oldName, newName) => {
    const lang = detectLanguage(newName);
    renameViewState(currentUid(), oldName, newName);
    try {
      const renamed = renameCases(currentUid(), oldName, newName);
      if (renamed) setTestCaseReload((n) => n + 1);
    } catch (e) {
      showToast(e.message);
    }
    setProjectFiles(prev => prev.map(f => f.name === oldName ? { ...f, name: newName, language: lang } : f));
    setOpenTabs(prev => prev.map(t => t === oldName ? newName : t));

    if (activeFileName === oldName) {
      setActiveFileName(newName);
      setLanguage(lang);
    }

    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    const localWs = loadLocalWorkspace(effectiveUid, 'default') || { files: [] };
    localWs.files = (localWs.files || []).map(f => f.name === oldName ? { ...f, name: newName, language: lang } : f);
    saveLocalWorkspace(effectiveUid, 'default', localWs);

    if (!navigator.onLine) {
      queuePendingAction(effectiveUid, 'default', {
        type: 'RENAME',
        oldName,
        newName
      });
      showToast(`Renamed to ${newName} (saved locally)`);
      return;
    }

    try {
      await axios.post(`${BACKEND_URL}/api/project-files/rename`, {
        projectId: 'default',
        oldName,
        newName
      });
      showToast(`Renamed to ${newName}`);
    } catch (e) {
      showToast(`Renamed to ${newName}`);
    }
  };

  // Duplicate file
  const duplicateFile = async (fileName) => {
    const orig = projectFiles.find(f => f.name === fileName);
    if (!orig) return;

    const parts = fileName.split('.');
    const ext = parts.length > 1 ? '.' + parts.pop() : '';
    const base = parts.join('.');
    const copyName = `${base}_copy${ext}`;

    const newFile = {
      name: copyName,
      language: orig.language,
      content: orig.content,
      revision: 1,
      baseRevision: 1,
      contentHash: orig.contentHash,
      baseContentHash: orig.contentHash,
      pendingSync: !navigator.onLine
    };
    setProjectFiles(prev => [...prev, newFile]);
    openFile(newFile);

    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
    updateLocalFile(effectiveUid, 'default', copyName, orig.content, {
      language: orig.language,
      revision: 1,
      contentHash: orig.contentHash,
      pendingSync: !navigator.onLine
    });

    if (!navigator.onLine) {
      queuePendingAction(effectiveUid, 'default', {
        type: 'CREATE',
        name: copyName,
        content: orig.content
      });
      showToast(`Duplicated locally to ${copyName}`);
      return;
    }

    try {
      await axios.post(`${BACKEND_URL}/api/project-files/create`, {
        projectId: 'default',
        name: copyName,
        content: orig.content
      });
      showToast(`Duplicated to ${copyName}`);
    } catch (e) {
      showToast(`Duplicated locally to ${copyName}`);
    }
  };

  // Download file to desktop
  const downloadFile = (file) => {
    const blob = new Blob([file.content || ''], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`Downloaded ${file.name}`);
  };

  // Refresh files from backend
  const refreshFiles = async () => {
    await loadWorkspace(user?.uid);
    showToast('Workspace refreshed');
  };

  // Change compiler language (Requirement 3)
  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    if (activeFileName) {
      setProjectFiles(prev => prev.map(f => f.name === activeFileName ? { ...f, language: newLang } : f));
      const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';
      updateLocalFile(effectiveUid, 'default', activeFileName, codeRef.current, { language: newLang });
    }
    showToast(`Compiler set to ${newLang.toUpperCase()}`);
  };

  // Compile & Run execution
  const handleRun = async () => {
    if (isRunning || !activeFileName) return;

    setIsRunning(true);
    setOutput('');
    setError('');
    setExecutionStats('Compiling...');

    // Save active file immediately in parallel (never blocks local execution)
    saveCurrentFile();

    const currentRequestId = ++runRequestIdRef.current;
    const startTime = performance.now();

    try {
      const response = await axios.post(`${BACKEND_URL}/api/compile`, {
        code: codeRef.current,
        language,
        input,
        filename: activeFileName,
        uid: user?.uid || 'guest'
      });

      // Prevent race conditions
      if (runRequestIdRef.current !== currentRequestId) return;

      const elapsedMs = Math.round(performance.now() - startTime);

      if (response.data.success) {
        setOutput(response.data.output || 'Execution completed with no output.');
        setExecutionStats(`${elapsedMs}ms • Success`);
        setActiveConsoleTab('console'); // Remain on split console
      } else {
        setError(response.data.error || 'Execution failed');
        setOutput(response.data.output || '');
        setExecutionStats(`${elapsedMs}ms • Error`);
        setActiveConsoleTab('errors'); // Auto-switch to Errors tab on failure
      }
    } catch (err) {
      if (runRequestIdRef.current !== currentRequestId) return;
      const elapsedMs = Math.round(performance.now() - startTime);
      setError(err.response?.data?.error || 'Failed to connect to execution engine. Ensure backend is running.');
      setExecutionStats(`${elapsedMs}ms • Network Error`);
      setActiveConsoleTab('errors');
    } finally {
      if (runRequestIdRef.current === currentRequestId) {
        setIsRunning(false);
      }
    }
  };

  // Quantum AI Assistant Analysis Engine
  const handleRunAiAnalysis = useCallback(async (targetMode = 'debug', selectionText = null) => {
    // 1. Abort previous in-flight request if any
    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    aiAbortControllerRef.current = controller;

    // 2. Monotonic request ID to prevent race conditions
    const requestId = ++aiRequestIdRef.current;

    setIsAiPanelOpen(true);
    setAiMode(targetMode);
    setIsAiLoading(true);
    setAiStatus('loading');
    setAiError(null);
    setAiResult(null);

    try {
      const payload = {
        mode: targetMode,
        language,
        code: codeRef.current,
        input,
        output,
        errors: error,
        compiler: language,
        filename: activeFileName,
        selection: selectionText
      };

      const response = await axios.post(`${BACKEND_URL}/api/ai/analyze`, payload, {
        signal: controller.signal
      });

      // Guard: Ignore if another request was launched in the meantime
      if (aiRequestIdRef.current === requestId) {
        if (response.data?.success && response.data?.result) {
          setAiResult(response.data.result);
          setAiStatus('success');
        } else {
          setAiError(response.data?.error || 'AI returned an unexpected response.');
          setAiStatus('error');
        }
      }
    } catch (err) {
      if (err.name === 'CanceledError' || err.name === 'AbortError' || axios.isCancel(err)) {
        return;
      }
      if (aiRequestIdRef.current === requestId) {
        const errorMsg = err.response?.data?.error || (err.response?.status === 429 ? 'AI request limit reached. Please wait a minute.' : 'AI service temporarily unavailable.');
        setAiError(errorMsg);
        setAiStatus('error');
      }
    } finally {
      if (aiRequestIdRef.current === requestId) {
        setIsAiLoading(false);
      }
    }
  }, [language, input, output, error, activeFileName]);

  const handleCloseAiPanel = useCallback(() => {
    if (aiAbortControllerRef.current) {
      aiAbortControllerRef.current.abort();
    }
    setIsAiPanelOpen(false);
    setIsAiLoading(false);
  }, []);

  const handleApplyAiFix = useCallback(async (suggestedCode, fixSummary) => {
    if (!suggestedCode || !activeFileName) return;

    const targetFile = projectFiles.find(f => f.name === activeFileName);
    const curRev = targetFile?.revision || 1;
    const newRev = curRev + 1;
    const norm = normalizeContent(suggestedCode);
    const hash = computeContentHash(norm);
    const effectiveUid = user?.uid || auth.currentUser?.uid || 'guest';

    // 1. Record history snapshot locally (Requirement 15, 21)
    recordLocalHistory(effectiveUid, 'default', {
      filename: activeFileName,
      language: targetFile?.language || detectLanguage(activeFileName),
      code: suggestedCode,
      input: inputRef.current,
      revision: newRev,
      contentHash: hash,
      changeSource: 'AI_FIX',
      message: `AI Fix: ${fixSummary || 'Suggested correction applied'}`
    });

    try {
      const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      await axios.post(`${BACKEND_URL}/api/project-files/history`, {
        filename: activeFileName,
        code: suggestedCode,
        input: inputRef.current,
        projectId: 'default',
        note: `AI Fix: ${fixSummary || 'Suggested correction applied'}`,
        changeSource: 'AI_FIX'
      }, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      }).catch(() => {});
    } catch (_) {}

    // 2. Update code in ref and Monaco editor directly without remounting! (Requirement 25)
    codeRef.current = suggestedCode;
    if (editorRef.current) {
      const model = editorRef.current.getModel();
      if (model && model.getValue() !== suggestedCode) {
        editorRef.current.setValue(suggestedCode);
      }
    }

    // 3. Update in projectFiles array and local store
    setProjectFiles(prev => prev.map(f => f.name === activeFileName ? {
      ...f,
      content: suggestedCode,
      revision: newRev,
      baseRevision: newRev,
      contentHash: hash,
      baseContentHash: hash,
      pendingSync: !navigator.onLine
    } : f));
    isDirtyRef.current = false;
    setIsSaved(true);

    updateLocalFile(effectiveUid, 'default', activeFileName, suggestedCode, {
      revision: newRev,
      baseRevision: newRev,
      contentHash: hash,
      baseContentHash: hash,
      pendingSync: !navigator.onLine
    });

    // 4. If online, sync to cloud
    if (navigator.onLine) {
      try {
        setSyncStatus('SYNCING');
        const res = await axios.post(`${BACKEND_URL}/api/project-files/save`, {
          projectId: 'default',
          name: activeFileName,
          content: suggestedCode,
          input: inputRef.current,
          revision: newRev,
          expectedRevision: curRev,
          baseRevision: curRev,
          baseContentHash: targetFile?.baseContentHash || targetFile?.contentHash || hash,
          contentHash: hash,
          changeSource: 'AI_FIX'
        });
        if (res.data?.success) {
          setSyncStatus('SYNCED');
        }
      } catch (_) {
        setSyncStatus('SYNCED');
      }
    } else {
      queuePendingAction(effectiveUid, 'default', {
        type: 'SAVE',
        name: activeFileName,
        content: suggestedCode,
        revision: newRev,
        changeSource: 'AI_FIX'
      });
      setSyncStatus('OFFLINE');
    }

    showToast("AI fix applied! New revision created.");
  }, [activeFileName, projectFiles, user, showToast]);

  // Toggle Fullscreen
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Toggle Theme
  const handleToggleTheme = () => {
    const nextTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(nextTheme);
    localStorage.setItem('quantum_theme', nextTheme);
    showToast(`Theme changed to ${nextTheme.toUpperCase()}`);
  };

  // Robust restore code version from History Center or Auth Portal
  const handleRestoreFromHistory = useCallback(async (restoredCode, restoredInput, restoredFilename) => {
    if (!restoredCode) return;
    const targetName = restoredFilename || activeFileName || (projectFiles.length > 0 ? projectFiles[0].name : 'solution.cpp');
    const lang = detectLanguage(targetName);

    // 1. Update project files
    setProjectFiles(prev => {
      const exists = prev.some(f => f.name === targetName);
      if (exists) {
        return prev.map(f => f.name === targetName ? { ...f, content: restoredCode, language: lang } : f);
      } else {
        return [...prev, { name: targetName, language: lang, content: restoredCode, revision: 1 }];
      }
    });

    // 2. Ensure tab is open and set as active
    setOpenTabs(prev => prev.includes(targetName) ? prev : [...prev, targetName]);
    setActiveFileName(targetName);
    setLanguage(lang);

    // 3. Update editor ref, code buffer & input without destroying Monaco
    codeRef.current = restoredCode;
    if (restoredInput !== undefined && restoredInput !== null) {
      setInput(restoredInput);
    }

    if (editorRef.current) {
      editorRef.current.setValue(restoredCode);
    }

    // 4. Persist restored state safely to cloud backend
    try {
      const res = await axios.post(`${BACKEND_URL}/api/history/restore`, {
        projectId: 'default',
        filename: targetName,
        code: restoredCode,
        input: restoredInput || '',
        language: lang
      });
      if (res.data?.success && res.data?.file) {
        const restoredFile = res.data.file;
        setProjectFiles(prev => prev.map(f => f.name === targetName ? {
          ...f,
          revision: restoredFile.revision,
          content: restoredFile.content,
          contentHash: restoredFile.contentHash,
          updated_at: restoredFile.updated_at
        } : f));
        showToast(`✔ Restored ${targetName} (Canonical R${restoredFile.revision})`);
      } else {
        showToast(`Restored ${targetName} to cloud workspace`);
      }
      isDirtyRef.current = false;
      setIsSaved(true);
    } catch (e) {
      isDirtyRef.current = false;
      setIsSaved(true);
      showToast(`Restored ${targetName} (local update)`);
    }
  }, [activeFileName, projectFiles, showToast]);

  // Test Cases panel toggle (F10), like the TUI's case panel
  const toggleTestCases = useCallback(() => {
    setConsoleSize((size) => (size === 'collapsed' ? 'normal' : size));
    setActiveConsoleTab((tab) => {
      if (tab === 'tests') {
        setTimeout(() => editorRef.current?.focus(), 0);
        return 'console';
      }
      setTimeout(() => document.querySelector('.tc-panel')?.focus(), 0);
      return 'tests';
    });
  }, []);

  // Desktop (Electron) application menu actions. The handler reads the latest
  // callbacks through a ref so it never runs a stale save or run.
  const menuActionRef = useRef(null);
  // When the page's own Ctrl+S / Ctrl+Enter handler already acted on a key
  // press, ignore the matching menu accelerator so nothing runs twice.
  const pageShortcutRef = useRef({ action: null, at: 0 });
  const handledByPage = (action) =>
    pageShortcutRef.current.action === action && Date.now() - pageShortcutRef.current.at < 300;
  menuActionRef.current = (action) => {
    if (action === 'new-file') setShowNewFileDialog(true);
    else if (action === 'open-file') document.getElementById('sidebar-file-upload-input')?.click();
    else if (action === 'save-file') { if (!handledByPage('save-file')) saveCurrentFile(); }
    else if (action === 'run-code') { if (!handledByPage('run-code')) handleRun(); }
    else if (action === 'show-shortcuts') setShowShortcuts(true);
    else if (action === 'show-about') setShowAboutModal(true);
    else if (action === 'toggle-test-cases') { if (!handledByPage('toggle-test-cases')) toggleTestCases(); }
    else if (action === 'import-test-cases') setShowImportCases(true);
    else if (action === 'run-test-cases') {
      setConsoleSize((size) => (size === 'collapsed' ? 'normal' : size));
      setActiveConsoleTab('tests');
      setTestCaseRunRequest((n) => n + 1);
    }
  };
  useEffect(() => {
    const native = window.quantumNative;
    if (!native?.onMenuAction) return undefined;
    const unsubscribe = native.onMenuAction((action) => menuActionRef.current?.(action));
    return typeof unsubscribe === 'function' ? unsubscribe : undefined;
  }, []);

  // Keep a record of each test run in local history
  const handleSuiteFinished = useCallback(({ fileName, code, summary }) => {
    const uid = user?.uid || auth.currentUser?.uid || 'guest';
    recordLocalHistory(uid, 'default', {
      filename: fileName,
      language: detectLanguage(fileName),
      code,
      input: '',
      output: summary,
      contentHash: `${computeContentHash(normalizeContent(code))}:tests:${Date.now()}`,
      changeSource: 'TEST_RUN',
      status: 'test_run',
      message: `Test cases: ${summary}`
    });
  }, [user]);

  const handleImportCases = useCallback((count) => {
    setTestCaseReload((n) => n + 1);
    setConsoleSize((size) => (size === 'collapsed' ? 'normal' : size));
    setActiveConsoleTab('tests');
    showToast(`Imported ${count} test case${count === 1 ? '' : 's'} into ${activeFileName}`);
  }, [activeFileName, showToast]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ctrl+S / Cmd+S -> Save
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        pageShortcutRef.current = { action: 'save-file', at: Date.now() };
        saveCurrentFile();
      }
      // Ctrl+Enter / Cmd+Enter -> Run
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        pageShortcutRef.current = { action: 'run-code', at: Date.now() };
        handleRun();
      }
      // Ctrl+Shift+T -> Reopen closed tab
      else if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        reopenClosedTab();
      }
      // Ctrl+B -> Toggle Sidebar
      else if ((e.ctrlKey || e.metaKey) && e.key === 'b') {
        e.preventDefault();
        setIsSidebarVisible(prev => !prev);
      }
      // F10 -> Toggle the Test Cases panel. The desktop window has no native menu
      // bar, so the page handles F10 there too.
      else if (e.key === 'F10' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        pageShortcutRef.current = { action: 'toggle-test-cases', at: Date.now() };
        toggleTestCases();
      }
      // Alt+I -> Import test cases from Markdown
      else if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'i' || e.key === 'I' || e.code === 'KeyI')) {
        e.preventDefault();
        setShowImportCases(true);
      }
      // Esc -> Close modals
      else if (e.key === 'Escape') {
        setShowProfileMenu(false);
        setShowAuthModal(false);
        setShowSettings(false);
        setShowShortcuts(false);
        setShowAboutModal(false);
        setShowHistoryModal(false);
        setShowNewFileDialog(false);
        setShowNewFolderDialog(false);
        setRenamingFileName(null);
        setShowImportCases(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveCurrentFile, reopenClosedTab, toggleTestCases]);

  // Explicit Continue as Guest Developer handler
  const handleContinueAsGuest = async () => {
    sessionStorage.setItem('quantum_guest_mode', 'true');
    localStorage.removeItem('quantum_auth_active');
    localStorage.removeItem('quantum_user');
    const guestProfile = {
      uid: 'guest',
      name: 'Guest Developer',
      email: 'guest@quantum.ide',
      bio: 'Guest account'
    };
    setUser(guestProfile);
    if (window.location.hash === '#auth') {
      window.location.hash = '';
    }
    setCurrentView('ide');
    await loadWorkspace('guest');
    showToast('Entered workspace as Guest Developer.');
  };

  // Explicit Sign Out handler
  const handleSignOut = async () => {
    try {
      await signOut(auth);
    } catch (err) {
      console.warn('SignOut error:', err);
    }
    localStorage.removeItem('quantum_auth_active');
    localStorage.removeItem('quantum_user');
    sessionStorage.removeItem('quantum_guest_mode');
    setUser(null);
    setProjectFiles([]);
    setActiveFileName('');
    setOpenTabs([]);
    setCurrentView('auth');
    window.location.hash = '#auth';
    showToast('Signed out successfully.');
  };

  if (currentView === 'auth') {
    return (
      <AuthPage 
        currentUser={user}
        onLoginSuccess={async (authedUser) => {
          setUser(authedUser);
          localStorage.setItem('quantum_auth_active', 'true');
          localStorage.setItem('quantum_user', JSON.stringify(authedUser));
          sessionStorage.removeItem('quantum_guest_mode');
          if (window.location.hash === '#auth') {
            window.location.hash = '';
          }
          setCurrentView('ide');
          await loadWorkspace(authedUser.uid);
          showToast(`Welcome back, ${authedUser.name}!`);
        }}
        onEnterWorkspace={() => {
          if (user?.uid && user.uid !== 'guest') {
            if (window.location.hash === '#auth') {
              window.location.hash = '';
            }
            setCurrentView('ide');
          } else {
            handleContinueAsGuest();
          }
        }}
        onContinueAsGuest={handleContinueAsGuest}
        currentTheme={theme}
        onToggleTheme={handleToggleTheme}
        onRestoreCodeToWorkspace={handleRestoreFromHistory}
      />
    );
  }

  return (
    <div className={`ide-shell ${isFullscreen ? 'fullscreen' : ''} ${theme === 'dark' ? 'dark-theme' : ''}`} data-theme={theme}>
      {/* Top Navigation */}
      <TopBar 
        language={language} 
        setLanguage={handleLanguageChange} 
        handleRun={handleRun} 
        isRunning={isRunning} 
        activeFileName={activeFileName}
        onToggleSidebar={() => setIsSidebarVisible(!isSidebarVisible)}
        onOpenSettings={(tab) => { setSettingsInitialTab(tab || 'editor'); setShowSettings(true); }}
        onOpenDebug={() => setIsAiPanelOpen(true)}
        aiStatus={aiStatus}
        isAiLoading={isAiLoading}
        syncStatus={syncStatus}
        onOpenHistory={() => setShowHistoryModal(true)}
        onOpenAuthPortal={() => {
          window.location.hash = '#auth';
          setCurrentView('auth');
        }}
        currentTheme={theme}
        onToggleTheme={handleToggleTheme}
        user={user}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onSignIn={() => {
          window.location.hash = '#auth';
          setCurrentView('auth');
        }}
        onSignOut={handleSignOut}
        showProfileMenu={showProfileMenu}
        setShowProfileMenu={setShowProfileMenu}
        // Integrated MenuBar actions
        onNewFile={() => setShowNewFileDialog(true)}
        onOpenFile={() => document.getElementById('sidebar-file-upload-input')?.click()}
        onSaveFile={saveCurrentFile}
        onCloseCurrentTab={() => activeFileName && requestCloseTab(activeFileName)}
        onToggleConsole={() => {
          setConsoleSize(prev => prev === 'collapsed' ? 'normal' : 'collapsed');
        }}
        onToggleFocusMode={toggleFocusMode}
        onToggleFullscreen={toggleFullscreen}
        onUndo={() => editorRef.current?.trigger('keyboard', 'undo', null)}
        onRedo={() => editorRef.current?.trigger('keyboard', 'redo', null)}
        onSelectAll={() => editorRef.current?.trigger('keyboard', 'editor.action.selectAll', null)}
        onOpenAbout={() => setShowAboutModal(true)}
        onToggleTestCases={toggleTestCases}
        onRunTestCases={() => menuActionRef.current?.('run-test-cases')}
        onImportTestCases={() => setShowImportCases(true)}
      />
      
      {/* Main IDE Body */}
      <div className="ide-body">
        {/* Left Sidebar Card */}
        {isSidebarVisible && (
          <Sidebar 
            files={projectFiles}
            activeFileName={activeFileName}
            openFile={openFile}
            onOpenNewFileModal={() => setShowNewFileDialog(true)}
            onOpenNewFolderModal={() => setShowNewFolderDialog(true)}
            onOpenRenameModal={(fn) => setRenamingFileName(fn)}
            uploadFile={handleUploadFile}
            deleteFile={deleteFile}
            duplicateFile={duplicateFile}
            downloadFile={downloadFile}
            refreshFiles={refreshFiles}
            folders={folders}
            toggleFolder={toggleFolder}
            recentFiles={projectFiles.slice(0, 3).map(f => f.name)}
            isLoading={isWorkspaceLoading}
            workspaceError={workspaceError}
            onRetry={() => loadWorkspace(user.uid)}
          />
        )}

        {/* Right Main Container */}
        <div className="editor-main-container">
          {/* Top Card: Editor */}
          <div className="editor-card">
            {/* Editor Header Bar */}
            <div className="editor-header">
              {/* Left: Tab List */}
              <div className="editor-tabs-group" id="editor-tabs-container">
                {openTabs.map(tab => {
                  const isActive = activeFileName === tab;
                  return (
                    <div 
                      key={tab} 
                      data-tab={tab}
                      className={`editor-tab-item ${isActive ? 'active' : ''}`}
                      onClick={() => {
                        const file = projectFiles.find(f => f.name === tab);
                        if (file) openFile(file);
                      }}
                      title={tab}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                      <span className="tab-name">{tab}</span>
                      {isActive && !isSaved && <span className="dirty-indicator" title="Unsaved changes">●</span>}
                      <button 
                        className="tab-close-btn" 
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          requestCloseTab(tab, e);
                        }}
                        title="Close tab (Ctrl+W)"
                        aria-label={`Close ${tab}`}
                      >
                        ✕
                      </button>
                    </div>
                  );
                })}

                {/* New Tab Button */}
                <button 
                  className="editor-new-tab-btn" 
                  onClick={() => setShowNewFileDialog(true)}
                  title="Create New File"
                  aria-label="Create New File"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19"/>
                    <line x1="5" y1="12" x2="19" y2="12"/>
                  </svg>
                </button>
              </div>

              {/* Right: Editor Status & Actions */}
              <div className="editor-meta-group">
                {/* Copy Code Button */}
                <button 
                  className="editor-fullscreen-btn" 
                  onClick={handleCopyCode}
                  title="Copy code"
                  style={{ display: 'flex', alignItems: 'center', gap: '4px' }}
                >
                  {isCopiedCode ? (
                    <span style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--accent-blue)' }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="20 6 9 17 4 12"/></svg>
                      Copied
                    </span>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                  )}
                </button>

                {/* Saved / Unsaved Status Indicator */}
                <div 
                  className="editor-saved-indicator clickable" 
                  onClick={saveCurrentFile}
                  title="Click to save file (Ctrl+S)"
                >
                  {isSaved ? (
                    <>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                        <circle cx="12" cy="12" r="10" fill="var(--success-green)"/>
                        <path d="m8.5 12.5 2.5 2.5 5-5" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                      <span>Saved</span>
                    </>
                  ) : (
                    <>
                      <span className="unsaved-badge">●</span>
                      <span>Unsaved (Ctrl+S)</span>
                    </>
                  )}
                </div>

                {/* Line & Column */}
                <span className="editor-stat-item">Ln {cursorPos.line}, Col {cursorPos.col}</span>

                {/* Tab Size */}
                <span className="editor-stat-item">Spaces: {settings.tabSpaces}</span>

                {/* Encoding */}
                <span className="editor-stat-item">UTF-8</span>

                {/* Focus / Zen Mode Button */}
                <button 
                  className={`editor-fullscreen-btn ${isFocusMode ? 'active' : ''}`}
                  onClick={toggleFocusMode}
                  title={isFocusMode ? "Exit Focus Mode (Restore Panels)" : "Focus Mode (Maximize Editor View)"}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    {isFocusMode ? (
                      <>
                        <polyline points="4 14 10 14 10 20"/>
                        <polyline points="20 10 14 10 14 4"/>
                        <line x1="14" y1="10" x2="21" y2="3"/>
                        <line x1="3" y1="21" x2="10" y2="14"/>
                      </>
                    ) : (
                      <>
                        <polyline points="15 3 21 3 21 9"/>
                        <polyline points="9 21 3 21 3 15"/>
                        <line x1="21" y1="3" x2="14" y2="10"/>
                        <line x1="3" y1="21" x2="10" y2="14"/>
                      </>
                    )}
                  </svg>
                </button>

                {/* Fullscreen Button */}
                <button 
                  className="editor-fullscreen-btn" 
                  onClick={toggleFullscreen}
                  title={isFullscreen ? 'Exit Fullscreen' : 'Toggle Fullscreen'}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>
                  </svg>
                </button>
              </div>
            </div>

            {/* Monaco Code Editor Area */}
            <div className="editor-body">
              {isWorkspaceLoading ? (
                <div className="workspace-overlay-center">
                  <div className="workspace-spinner" />
                  <span className="workspace-loading-text">Loading workspace...</span>
                </div>
              ) : workspaceError ? (
                <div className="workspace-overlay-center">
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                  <h4 style={{ margin: '8px 0 4px 0', color: 'var(--text-primary)' }}>Workspace Unavailable</h4>
                  <p style={{ margin: '0 0 12px 0', fontSize: '13px', color: 'var(--text-muted)' }}>{workspaceError}</p>
                  <button className="state-retry-btn" onClick={() => loadWorkspace(user.uid)}>Retry</button>
                </div>
              ) : projectFiles.length === 0 ? (
                <div className="workspace-overlay-center">
                  <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.3">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  <h4 style={{ margin: '12px 0 6px 0', color: 'var(--text-primary)' }}>Workspace is Empty</h4>
                  <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: 'var(--text-muted)' }}>No files in your project. Create or upload a file to begin coding.</p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button className="state-primary-btn" onClick={() => setShowNewFileDialog(true)}>+ New File</button>
                    <button className="state-secondary-btn" onClick={() => document.getElementById('sidebar-file-upload-input')?.click()}>Upload File</button>
                  </div>
                </div>
              ) : null}

              <div ref={editorContainerRef} style={{ width: '100%', height: '100%', display: (isWorkspaceLoading || workspaceError || projectFiles.length === 0) ? 'none' : 'block' }}>
                <Editor
                  height="100%"
                  language={language === 'cpp' ? 'cpp' : language === 'javascript' ? 'javascript' : language}
                  defaultValue={codeRef.current}
                  onMount={handleEditorDidMount}
                  onChange={handleEditorChange}
                  theme={theme === 'dark' ? 'quantum-dark' : 'quantum-light'}
                  options={{
                    fontSize: settings.fontSize,
                    tabSize: settings.tabSpaces,
                    wordWrap: settings.wordWrap,
                    minimap: { enabled: settings.minimap },
                    fontFamily: "'JetBrains Mono', 'Consolas', monospace",
                    scrollBeyondLastLine: false,
                    padding: { top: 12 },
                    cursorBlinking: 'smooth',
                    cursorWidth: 2,
                    smoothScrolling: true,
                    lineNumbers: 'on',
                    lineNumbersMinChars: 3,
                    glyphMargin: false,
                    folding: true,
                    automaticLayout: true,
                    renderLineHighlight: 'all',
                    selectOnLineNumbers: true,
                    cursorSmoothCaretAnimation: 'on',
                    multiCursorModifier: 'alt',
                    // Inline completion shows as ghost text (Tab accepts, Alt+] / Alt+[ cycle);
                    // the suggestion list still opens with Ctrl+Space.
                    quickSuggestions: false,
                    inlineSuggest: { enabled: true, mode: 'prefix', showToolbar: 'onHover' },
                    acceptSuggestionOnEnter: 'on',
                    // Auto-pairs and indentation, matching the TUI editor
                    insertSpaces: true,
                    detectIndentation: false,
                    autoIndent: 'full',
                    autoClosingBrackets: 'languageDefined',
                    autoClosingQuotes: 'languageDefined',
                    autoClosingOvertype: 'always',
                    autoClosingDelete: 'always',
                    autoSurround: 'languageDefined',
                    scrollbar: {
                      verticalScrollbarSize: 8,
                      horizontalScrollbarSize: 8
                    }
                  }}
                />
              </div>
            </div>
          </div>

          {/* Drag Handle for Resizable Console */}
          <div 
            className="console-resizer" 
            onPointerDown={handleResizeStart}
            title="Drag to resize console"
          >
            <div className="resizer-line"></div>
          </div>

          {/* Bottom Card: Split Console */}
          <Console 
            activeTab={activeConsoleTab}
            setActiveTab={setActiveConsoleTab}
            input={input}
            setInput={setInput}
            output={output}
            error={error}
            isRunning={isRunning}
            clearConsole={() => { setOutput(''); setError(''); setInput(''); setExecutionStats(''); }}
            clearInput={() => setInput('')}
            clearOutput={() => setOutput('')}
            clearErrors={() => setError('')}
            executionStats={executionStats}
            consoleSize={consoleSize}
            setConsoleSize={setConsoleSize}
            consoleHeight={consoleHeight}
            theme={theme}
            onOpenAiDebug={(targetMode) => handleRunAiAnalysis(targetMode || 'debug')}
            testCaseState={testCaseState}
            testCasesPanel={
              <TestCasesPanel
                uid={user?.uid || auth.currentUser?.uid || 'guest'}
                sourceFile={activeFileName}
                getCode={() => editorRef.current?.getValue() ?? codeRef.current}
                backendUrl={BACKEND_URL}
                projectFiles={projectFiles}
                onOpenFile={openFile}
                onRequestImport={() => setShowImportCases(true)}
                onSuiteFinished={handleSuiteFinished}
                onFocusEditor={() => editorRef.current?.focus()}
                onStateChange={setTestCaseState}
                showToast={showToast}
                reloadToken={testCaseReload}
                runRequest={testCaseRunRequest}
              />
            }
          />
        </div>

        {/* Integrated Quantum AI Developer Chatbot Panel (Requirement 17) */}
        {isAiPanelOpen && (
          <AIPanel 
            isOpen={isAiPanelOpen}
            onClose={handleCloseAiPanel}
            activeFileName={activeFileName}
            language={language}
            code={codeRef.current}
            input={input}
            output={output}
            error={error}
            exitCode={0}
            onApplyFix={handleApplyAiFix}
            onRunAgain={handleRun}
            theme={theme}
          />
        )}
      </div>

      {/* VS Code-style Status & Task Bar */}
      <StatusBar 
        isRunning={isRunning}
        activeFileName={activeFileName}
        syncStatus={syncStatus}
        cursorPos={cursorPos}
        tabSpaces={settings.tabSpaces}
        language={language}
        onLanguageClick={() => {
          const langs = ['cpp', 'python', 'java', 'javascript'];
          const nextIdx = (langs.indexOf(language) + 1) % langs.length;
          handleLanguageChange(langs[nextIdx]);
        }}
        aiStatus={aiStatus}
        isAiLoading={isAiLoading}
        errorCount={error ? 1 : 0}
        warningCount={0}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenSettings={() => { setSettingsInitialTab('editor'); setShowSettings(true); }}
      />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="toast-notification">
          {toastMessage}
        </div>
      )}

      {/* Auth Modal */}
      {showAuthModal && (
        <AuthModal 
          onClose={() => setShowAuthModal(false)}
          onAuthSuccess={(authedUser) => {
            setUser(authedUser);
            showToast(`Welcome back, ${authedUser.name}!`);
          }}
        />
      )}


      {/* History & Code Comparison Center Modal */}
      {showHistoryModal && (
        <HistoryCenterModal 
          userUid={user.uid}
          userEmail={user.email}
          activeFileName={activeFileName}
          activeCode={codeRef.current}
          onClose={() => setShowHistoryModal(false)}
          onRestoreCode={handleRestoreFromHistory}
          showToast={showToast}
        />
      )}

      {/* New File Dialog */}
      {showNewFileDialog && (
        <NewFileDialog 
          onClose={() => setShowNewFileDialog(false)}
          onCreate={handleCreateFile}
          existingFiles={projectFiles}
        />
      )}

      {/* New Folder Dialog */}
      {showNewFolderDialog && (
        <NewFolderDialog 
          onClose={() => setShowNewFolderDialog(false)}
          onCreate={handleCreateFolder}
          existingFolders={folders}
        />
      )}

      {/* Rename File Dialog */}
      {renamingFileName && (
        <RenameFileDialog 
          oldName={renamingFileName}
          onClose={() => setRenamingFileName(null)}
          onRename={handleRenameFile}
          existingFiles={projectFiles}
        />
      )}

      {/* Delete File Confirmation Modal */}
      {fileToDelete && (
        <DeleteConfirmationModal
          fileName={fileToDelete}
          onConfirm={() => confirmDeleteFile(fileToDelete)}
          onCancel={() => setFileToDelete(null)}
        />
      )}


      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal 
          settings={settings}
          initialTab={settingsInitialTab}
          onUpdateSettings={(key, val) => setSettings(prev => ({ ...prev, [key]: val }))}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Shortcuts Modal */}
      {showShortcuts && (
        <ShortcutsModal onClose={() => setShowShortcuts(false)} />
      )}

      {/* Import Test Cases from Markdown (Alt+I) */}
      {showImportCases && (
        <ImportCasesDialog
          uid={user?.uid || auth.currentUser?.uid || 'guest'}
          targetFile={activeFileName}
          targetRunnable={isRunnableFile(activeFileName)}
          projectFiles={projectFiles}
          onClose={() => setShowImportCases(false)}
          onImported={handleImportCases}
        />
      )}

      {/* Unsaved Changes Tab Close Modal */}
      {confirmCloseTabModal && (
        <UnsavedChangesModal
          fileName={confirmCloseTabModal}
          onSaveAndClose={async () => {
            await saveCurrentFile();
            const target = confirmCloseTabModal;
            setConfirmCloseTabModal(null);
            closeTabDirectly(target);
          }}
          onDiscardAndClose={() => {
            const target = confirmCloseTabModal;
            const savedFile = projectFiles.find(f => f.name === target);
            if (savedFile) {
              codeRef.current = savedFile.content || '';
              if (editorRef.current) editorRef.current.setValue(savedFile.content || '');
            }
            isDirtyRef.current = false;
            setIsSaved(true);
            setConfirmCloseTabModal(null);
            closeTabDirectly(target);
          }}
          onCancel={() => setConfirmCloseTabModal(null)}
        />
      )}

      {/* Cloud ↔ Local 3-Way Conflict Resolution Modal (Requirements 10-13) */}
      <ConflictResolutionModal 
        isOpen={conflictModalState.isOpen}
        fileName={conflictModalState.fileName}
        baseContent={conflictModalState.baseContent}
        baseRevision={conflictModalState.baseRevision}
        localContent={conflictModalState.localContent}
        cloudContent={conflictModalState.cloudContent}
        localRevision={conflictModalState.localRevision}
        cloudRevision={conflictModalState.cloudRevision}
        onResolve={handleResolveConflict}
        onCancel={() => {
          setConflictModalState(prev => ({ ...prev, isOpen: false }));
          setSyncStatus('CONFLICT');
        }}
      />

      {/* About QuantumIDE Modal */}
      {showAboutModal && (
        <div className="modal-backdrop" onClick={() => setShowAboutModal(false)}>
          <div className="modal-container about-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '440px', background: 'var(--bg-panel, #0f172a)', border: '1px solid var(--border-color, rgba(255,255,255,0.1))', borderRadius: '12px', boxShadow: '0 20px 40px rgba(0,0,0,0.5)', overflow: 'hidden' }}>
            <div className="modal-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid var(--border-color, rgba(255,255,255,0.08))' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ fontSize: '18px' }}>⚡</span>
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: 'var(--text-primary)' }}>About QuantumIDE</h3>
              </div>
              <button className="modal-close-btn" onClick={() => setShowAboutModal(false)} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', fontSize: '16px', cursor: 'pointer' }}>✕</button>
            </div>
            <div className="modal-body" style={{ padding: '18px', fontSize: '13px', lineHeight: '1.6', color: 'var(--text-primary)' }}>
              <p style={{ margin: '0 0 10px 0', fontWeight: 700, fontSize: '15px', color: '#38bdf8' }}>
                QuantumIDE Windows Native Desktop v2.1.0
              </p>
              <p style={{ margin: '0 0 14px 0', color: 'var(--text-secondary, #94a3b8)' }}>
                Desktop IDE with local compiler execution (C++, Python, Java, JavaScript), Monaco Code Editor, Gemini AI Debugger, and offline-first cloud synchronization.
              </p>
              <div style={{ background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.06)', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div><strong style={{ color: 'var(--text-primary)' }}>App Version:</strong> 2.1.0 (Windows Native)</div>
                <div><strong style={{ color: 'var(--text-primary)' }}>Runtime Engine:</strong> Electron Shell + Isolated Node Backend</div>
                <div><strong style={{ color: 'var(--text-primary)' }}>Editor:</strong> Monaco Code Engine (Offline)</div>
                <div><strong style={{ color: 'var(--text-primary)' }}>AI Assistant:</strong> Google Gemini 2.5 Flash</div>
                <div><strong style={{ color: 'var(--text-primary)' }}>Workspace:</strong> %APPDATA%\QuantumIDE</div>
              </div>
            </div>
            <div className="modal-footer" style={{ padding: '12px 18px', borderTop: '1px solid var(--border-color, rgba(255,255,255,0.08))', display: 'flex', justifyContent: 'flex-end' }}>
              <button className="state-primary-btn" onClick={() => setShowAboutModal(false)} style={{ padding: '6px 16px', borderRadius: '6px', cursor: 'pointer' }}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
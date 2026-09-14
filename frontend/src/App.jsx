import React, { useState, useEffect, useRef, useCallback } from 'react';
import Editor from '@monaco-editor/react';
import axios from 'axios';
import TopBar from './components/TopBar';
import Sidebar from './components/Sidebar';
import Console from './components/Console';
import {
  AuthModal,
  ChangePasswordModal,
  NewFileDialog,
  NewFolderDialog,
  RenameFileDialog,
  HistoryCenterModal,
  EditProfileModal,
  SettingsModal,
  ShortcutsModal,
  HelpModal,
  AboutModal,
  ShareModal,
  DebugModal
} from './components/Modals';
import AuthPage from './components/AuthPage';
import './App.css';

const BACKEND_URL = 'http://localhost:5000';
const DEFAULT_EMAIL = 'developer@quantum.ide';

import { auth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';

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
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.c') || lower.endsWith('.h') || lower.endsWith('.hpp')) return 'cpp';
  return 'cpp';
}

function App() {
  // User Profile State (persisted in localStorage)
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem('quantum_user');
      return saved ? JSON.parse(saved) : { name: 'Ravindran', email: DEFAULT_EMAIL, bio: 'Competitive programmer' };
    } catch (_) {
      return { name: 'Ravindran', email: DEFAULT_EMAIL, bio: 'Competitive programmer' };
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
  const [currentView, setCurrentView] = useState('ide');

  // Project Files State
  const [projectFiles, setProjectFiles] = useState([
    { name: 'main.cpp', language: 'cpp', content: defaultCode.cpp },
    { name: 'main.py', language: 'python', content: defaultCode.python },
    { name: 'Main.java', language: 'java', content: defaultCode.java }
  ]);
  const [activeFileName, setActiveFileName] = useState('main.cpp');
  const [openTabs, setOpenTabs] = useState(['main.cpp']);
  const [closedTabsHistory, setClosedTabsHistory] = useState([]);
  const [language, setLanguage] = useState('cpp');
  const [folders, setFolders] = useState([]);
  
  // Editor Code State
  const codeRef = useRef(defaultCode.cpp);
  const editorRef = useRef(null);
  const isDirtyRef = useRef(false);
  const [isCopiedCode, setIsCopiedCode] = useState(false);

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
  const [toastMessage, setToastMessage] = useState('');

  // Console State
  const [activeConsoleTab, setActiveConsoleTab] = useState('input');
  const [consoleSize, setConsoleSize] = useState('normal'); // 'collapsed', 'normal', 'expanded'
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [executionStats, setExecutionStats] = useState('');
  const runRequestIdRef = useRef(0);

  // Modals & Panels Visibility
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState('editor');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  
  // File Dialogs Visibility
  const [showNewFileDialog, setShowNewFileDialog] = useState(false);
  const [showNewFolderDialog, setShowNewFolderDialog] = useState(false);
  const [renamingFileName, setRenamingFileName] = useState(null);

  // Share & Debug States
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [isGeneratingShare, setIsGeneratingShare] = useState(false);
  const [showDebugModal, setShowDebugModal] = useState(false);
  const [isDebugLoading, setIsDebugLoading] = useState(false);
  const [diagnosticResult, setDiagnosticResult] = useState(null);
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

  // Sync user profile with Firebase Auth
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser) {
        // Sync user state with firebase user
        setUser(prev => ({
          ...prev,
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          name: firebaseUser.displayName || prev.name || 'Developer'
        }));
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Sync user profile to localStorage
  useEffect(() => {
    localStorage.setItem('quantum_user', JSON.stringify(user));
  }, [user]);

  // Sync settings to localStorage
  useEffect(() => {
    localStorage.setItem('quantum_settings', JSON.stringify(settings));
  }, [settings]);

  // Load project files from Backend on mount & handle ?share=ID URL query
  useEffect(() => {
    if (!authReady) return;

    const initWorkspace = async () => {
      // 1. Check for shared project in URL query
      const urlParams = new URLSearchParams(window.location.search);
      const shareId = urlParams.get('share');
      if (shareId) {
        try {
          const res = await axios.get(`${BACKEND_URL}/api/share/${shareId}`);
          if (res.data?.success && res.data.project) {
            const p = res.data.project;
            const ext = p.language === 'cpp' ? 'cpp' : p.language === 'python' ? 'py' : p.language === 'javascript' ? 'js' : 'java';
            const sharedFileName = `shared_${p.language}.${ext}`;
            const sharedFile = { name: sharedFileName, language: p.language, content: p.code };
            setProjectFiles(prev => [sharedFile, ...prev.filter(f => f.name !== sharedFileName)]);
            setActiveFileName(sharedFileName);
            setLanguage(p.language);
            setInput(p.input || '');
            codeRef.current = p.code;
            setOpenTabs([sharedFileName]);
            showToast(`Loaded shared project: ${p.title || shareId}`);
            return;
          }
        } catch (e) {
          console.error('Failed to load shared project:', e);
        }
      }

      // 2. Fetch files from backend user workspace
      try {
        const response = await axios.get(`${BACKEND_URL}/api/project-files/${encodeURIComponent(user.email)}`);
        if (response.data?.files && response.data.files.length > 0) {
          setProjectFiles(response.data.files);
          const firstFile = response.data.files[0];
          setActiveFileName(firstFile.name);
          setLanguage(firstFile.language || detectLanguage(firstFile.name));
          setOpenTabs([firstFile.name]);
          codeRef.current = firstFile.content || '';
        }
      } catch (err) {
        console.warn('Backend workspace fetch notice: using starter files.');
      }
    };

    initWorkspace();
  }, [user.email, showToast, authReady]);

  // Monaco editor configuration & mount
  const handleEditorDidMount = (editor, monaco) => {
    editorRef.current = editor;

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

    monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'quantum-light');
  };

  // Update theme in Monaco when theme state changes
  useEffect(() => {
    if (editorRef.current && window.monaco) {
      window.monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'quantum-light');
    }
  }, [theme]);

  // Handle editor text change (lightweight - prevents whole app re-renders)
  const handleEditorChange = (value) => {
    codeRef.current = value || '';
    if (isDirtyRef.current === false) {
      isDirtyRef.current = true;
      setIsSaved(false);
    }
  };

  // Explicit Save File to Disk & Database with Versioning
  const saveCurrentFile = useCallback(async () => {
    if (!activeFileName) return;
    const contentToSave = codeRef.current;
    
    // Update local state
    setProjectFiles(prev => prev.map(f => f.name === activeFileName ? { ...f, content: contentToSave } : f));
    isDirtyRef.current = false;
    setIsSaved(true);

    // Persist to backend physical workspace & SQLite DB
    try {
      await axios.post(`${BACKEND_URL}/api/project-files/save`, {
        email: user.email,
        name: activeFileName,
        content: contentToSave
      });
      showToast(`Saved ${activeFileName}`);
    } catch (e) {
      console.warn('Backend save notice: saved locally in state.');
    }
  }, [activeFileName, user.email, showToast]);

  // Open file
  const openFile = (file) => {
    if (isDirtyRef.current && activeFileName) {
      // Autosave current active file content before switching
      const prevName = activeFileName;
      const prevContent = codeRef.current;
      setProjectFiles(prev => prev.map(f => f.name === prevName ? { ...f, content: prevContent } : f));
      axios.post(`${BACKEND_URL}/api/project-files/save`, {
        email: user.email,
        name: prevName,
        content: prevContent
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
    }

    if (!openTabs.includes(file.name)) {
      setOpenTabs(prev => [...prev, file.name]);
    }
  };

  // Close tab
  const closeTab = (fileName, e) => {
    if (e) e.stopPropagation();
    const newTabs = openTabs.filter(t => t !== fileName);
    setOpenTabs(newTabs);
    setClosedTabsHistory(prev => [fileName, ...prev.filter(f => f !== fileName)].slice(0, 10));

    if (activeFileName === fileName) {
      if (newTabs.length > 0) {
        const nextFile = projectFiles.find(f => f.name === newTabs[newTabs.length - 1]);
        if (nextFile) openFile(nextFile);
      } else {
        setActiveFileName('');
        codeRef.current = '';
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

  // Create new file (via dialog)
  const handleCreateFile = (trimmed) => {
    const lang = detectLanguage(trimmed);
    const starter = defaultCode[lang] || `// ${trimmed}\n`;
    const newFile = { name: trimmed, language: lang, content: starter };

    setProjectFiles(prev => [...prev, newFile]);
    openFile(newFile);

    // Save to backend database & disk
    axios.post(`${BACKEND_URL}/api/project-files/save`, {
      email: user.email,
      name: trimmed,
      content: starter
    }).catch(() => {});

    showToast(`Created ${trimmed}`);
  };

  // Upload file from computer
  const handleUploadFile = (fileName, content, size) => {
    const lang = detectLanguage(fileName);
    const uploaded = { name: fileName, language: lang, content };

    setProjectFiles(prev => {
      const filtered = prev.filter(f => f.name.toLowerCase() !== fileName.toLowerCase());
      return [...filtered, uploaded];
    });

    openFile(uploaded);

    // Save file and record in import_history
    axios.post(`${BACKEND_URL}/api/project-files/save`, {
      email: user.email,
      name: fileName,
      content
    }).catch(() => {});

    axios.post(`${BACKEND_URL}/api/import-history`, {
      email: user.email,
      filename: fileName,
      importSource: 'Local Upload',
      status: 'completed',
      fileSize: size || content.length
    }).catch(() => {});

    showToast(`Imported ${fileName}`);
  };

  // Create new folder
  const handleCreateFolder = (folderName) => {
    setFolders(prev => [...prev, { name: folderName, expanded: true }]);
    showToast(`Folder "${folderName}" created`);
  };

  const toggleFolder = (folderName) => {
    setFolders(prev => prev.map(f => f.name === folderName ? { ...f, expanded: !f.expanded } : f));
  };

  // Delete file
  const deleteFile = async (fileName) => {
    if (projectFiles.length <= 1) {
      alert("Cannot delete the only remaining file in the project.");
      return;
    }

    const confirm = window.confirm(`Are you sure you want to delete ${fileName}?`);
    if (!confirm) return;

    setProjectFiles(prev => prev.filter(f => f.name !== fileName));
    if (openTabs.includes(fileName)) {
      closeTab(fileName);
    }

    try {
      await axios.delete(`${BACKEND_URL}/api/project-files/${encodeURIComponent(user.email)}/${encodeURIComponent(fileName)}`);
    } catch (e) {}

    showToast(`Deleted ${fileName}`);
  };

  // Rename file
  const handleRenameFile = async (oldName, newName) => {
    const lang = detectLanguage(newName);
    setProjectFiles(prev => prev.map(f => f.name === oldName ? { ...f, name: newName, language: lang } : f));
    setOpenTabs(prev => prev.map(t => t === oldName ? newName : t));

    if (activeFileName === oldName) {
      setActiveFileName(newName);
      setLanguage(lang);
    }

    try {
      await axios.post(`${BACKEND_URL}/api/project-files/rename`, {
        email: user.email,
        oldName,
        newName
      });
    } catch (e) {}

    showToast(`Renamed to ${newName}`);
  };

  // Duplicate file
  const duplicateFile = (fileName) => {
    const orig = projectFiles.find(f => f.name === fileName);
    if (!orig) return;

    const parts = fileName.split('.');
    const ext = parts.length > 1 ? '.' + parts.pop() : '';
    const base = parts.join('.');
    const copyName = `${base}_copy${ext}`;

    const newFile = { name: copyName, language: orig.language, content: orig.content };
    setProjectFiles(prev => [...prev, newFile]);
    openFile(newFile);

    axios.post(`${BACKEND_URL}/api/project-files/save`, {
      email: user.email,
      name: copyName,
      content: orig.content
    }).catch(() => {});

    showToast(`Duplicated to ${copyName}`);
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
    try {
      const response = await axios.get(`${BACKEND_URL}/api/project-files/${encodeURIComponent(user.email)}`);
      if (response.data?.files) {
        setProjectFiles(response.data.files);
        showToast('Workspace files refreshed');
      }
    } catch (e) {
      showToast('Files up to date');
    }
  };

  // Change compiler language
  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    showToast(`Compiler set to ${newLang.toUpperCase()}`);
  };

  // Compile & Run execution
  const handleRun = async () => {
    if (isRunning || !activeFileName) return;

    setIsRunning(true);
    setOutput('');
    setError('');
    setExecutionStats('Compiling...');

    // Save active file before execution
    await saveCurrentFile();

    const currentRequestId = ++runRequestIdRef.current;
    const startTime = performance.now();

    try {
      const response = await axios.post(`${BACKEND_URL}/api/compile`, {
        code: codeRef.current,
        language,
        input,
        filename: activeFileName,
        email: user.email
      });

      // Prevent race conditions
      if (runRequestIdRef.current !== currentRequestId) return;

      const elapsedMs = Math.round(performance.now() - startTime);

      if (response.data.success) {
        setOutput(response.data.output || 'Execution completed with no output.');
        setExecutionStats(`${elapsedMs}ms • Success`);
        setActiveConsoleTab('input'); // Remain on split console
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

  // Real Debug Diagnostics
  const handleOpenDebug = async () => {
    setShowDebugModal(true);
    setIsDebugLoading(true);
    setDiagnosticResult(null);

    try {
      const response = await axios.post(`${BACKEND_URL}/api/debug`, {
        code: codeRef.current,
        language,
        input,
        filename: activeFileName
      });
      setDiagnosticResult(response.data);
    } catch (err) {
      setDiagnosticResult({
        success: false,
        diagnostics: [],
        summary: 'Failed to connect to diagnostic engine.',
        raw: err.message
      });
    } finally {
      setIsDebugLoading(false);
    }
  };

  // Real Project Sharing
  const handleShare = async () => {
    setShowShareModal(true);
    setIsGeneratingShare(true);

    try {
      const res = await axios.post(`${BACKEND_URL}/api/share`, {
        title: activeFileName || 'Quantum Project',
        language,
        code: codeRef.current,
        input
      });

      if (res.data?.shareId) {
        const fullShareUrl = `${window.location.origin}/?share=${res.data.shareId}`;
        setShareUrl(fullShareUrl);
      } else {
        setShareUrl(window.location.href);
      }
    } catch (err) {
      setShareUrl(window.location.href);
    } finally {
      setIsGeneratingShare(false);
    }
  };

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
    const targetName = restoredFilename || activeFileName || 'main.cpp';
    const lang = detectLanguage(targetName);

    // 1. Update project files
    setProjectFiles(prev => {
      const exists = prev.some(f => f.name === targetName);
      if (exists) {
        return prev.map(f => f.name === targetName ? { ...f, content: restoredCode, language: lang } : f);
      } else {
        return [...prev, { name: targetName, language: lang, content: restoredCode }];
      }
    });

    // 2. Ensure tab is open and set as active
    setOpenTabs(prev => prev.includes(targetName) ? prev : [...prev, targetName]);
    setActiveFileName(targetName);
    setLanguage(lang);

    // 3. Update editor ref, code buffer & input
    codeRef.current = restoredCode;
    if (restoredInput !== undefined && restoredInput !== null) {
      setInput(restoredInput);
    }
    
    // Mark as unsaved so user can explicitly save it
    isDirtyRef.current = true;
    setIsSaved(false);

    if (editorRef.current) {
      editorRef.current.setValue(restoredCode);
    }

    // Note: Do not save to DB automatically. Let the user explicitly save the restored version.
    showToast(`Restored ${targetName} to editor. Please save to confirm.`);
  }, [activeFileName, showToast]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ctrl+S / Cmd+S -> Save
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        saveCurrentFile();
      }
      // Ctrl+Enter / Cmd+Enter -> Run
      else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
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
      // Esc -> Close modals
      else if (e.key === 'Escape') {
        setShowProfileMenu(false);
        setShowAuthModal(false);
        setShowChangePasswordModal(false);
        setShowEditProfile(false);
        setShowSettings(false);
        setShowShortcuts(false);
        setShowHelp(false);
        setShowAbout(false);
        setShowHistoryModal(false);
        setShowNewFileDialog(false);
        setShowNewFolderDialog(false);
        setRenamingFileName(null);
        setShowShareModal(false);
        setShowDebugModal(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveCurrentFile, reopenClosedTab]);

  if (currentView === 'auth') {
    return (
      <AuthPage 
        currentUser={user}
        onLoginSuccess={(authedUser) => {
          setUser(authedUser);
          showToast(`Welcome back, ${authedUser.name}!`);
        }}
        onEnterWorkspace={() => setCurrentView('ide')}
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
        onOpenDebug={handleOpenDebug}
        onOpenHistory={() => setShowHistoryModal(true)}
        onOpenAuthPortal={() => setCurrentView('auth')}
        onShare={handleShare}
        currentTheme={theme}
        onToggleTheme={handleToggleTheme}
        user={user}
        onOpenEditProfile={() => setShowEditProfile(true)}
        onOpenChangePassword={() => setShowChangePasswordModal(true)}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenHelp={() => setShowHelp(true)}
        onOpenAbout={() => setShowAbout(true)}
        onSignIn={() => setCurrentView('auth')}
        onSignOut={() => {
          setUser({ name: 'Guest Developer', email: 'guest@quantum.ide', bio: 'Guest account' });
          showToast("Signed out. Switched to Guest account.");
          setCurrentView('auth');
        }}
        showProfileMenu={showProfileMenu}
        setShowProfileMenu={setShowProfileMenu}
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
          />
        )}

        {/* Right Main Container */}
        <div className="editor-main-container">
          {/* Top Card: Editor */}
          <div className="editor-card">
            {/* Editor Header Bar */}
            <div className="editor-header">
              {/* Left: Tab List */}
              <div className="editor-tabs-group">
                {openTabs.map(tab => {
                  const isActive = activeFileName === tab;
                  return (
                    <div 
                      key={tab} 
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
                        onClick={(e) => closeTab(tab, e)}
                        title="Close tab (Ctrl+W)"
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
              <Editor
                height="100%"
                language={language === 'cpp' ? 'cpp' : language === 'javascript' ? 'javascript' : language}
                defaultValue={codeRef.current}
                onMount={handleEditorDidMount}
                onChange={handleEditorChange}
                theme={theme === 'dark' ? 'vs-dark' : 'quantum-light'}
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
                  scrollbar: {
                    verticalScrollbarSize: 8,
                    horizontalScrollbarSize: 8
                  }
                }}
              />
            </div>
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
          />
        </div>
      </div>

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

      {/* Change Password Modal */}
      {showChangePasswordModal && (
        <ChangePasswordModal 
          userEmail={user.email}
          onClose={() => setShowChangePasswordModal(false)}
          onSuccess={(msg) => showToast(msg)}
        />
      )}

      {/* History & Code Comparison Center Modal */}
      {showHistoryModal && (
        <HistoryCenterModal 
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

      {/* Edit Profile Modal */}
      {showEditProfile && (
        <EditProfileModal 
          user={user} 
          onSave={async (updated) => { 
            setUser(updated); 
            try {
              await axios.post(`${BACKEND_URL}/api/auth/profile`, {
                email: updated.email,
                name: updated.name,
                bio: updated.bio
              });
            } catch (_) {}
            showToast('Profile updated'); 
          }} 
          onClose={() => setShowEditProfile(false)} 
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

      {/* Help Modal */}
      {showHelp && (
        <HelpModal onClose={() => setShowHelp(false)} />
      )}

      {/* About Modal */}
      {showAbout && (
        <AboutModal onClose={() => setShowAbout(false)} />
      )}

      {/* Share Modal */}
      {showShareModal && (
        <ShareModal 
          shareUrl={shareUrl}
          isGenerating={isGeneratingShare}
          onClose={() => setShowShareModal(false)}
          onCopy={(url) => {
            navigator.clipboard.writeText(url);
            showToast('Share link copied to clipboard!');
          }}
        />
      )}

      {/* Debug Modal */}
      {showDebugModal && (
        <DebugModal 
          diagnosticResult={diagnosticResult}
          isLoading={isDebugLoading}
          onClose={() => setShowDebugModal(false)}
          onRunNow={handleRun}
        />
      )}
    </div>
  );
}

export default App;
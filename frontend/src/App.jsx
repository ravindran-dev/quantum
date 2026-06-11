import React, { useState, useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import axios from 'axios';
import History from './components/History';
import './App.css';

const BACKEND_URL = 'http://localhost:5000';

const defaultCode = {
  cpp: `#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    cout << "Hello, Quantum C++!" << endl;\n    return 0;\n}`,
  python: `print("Hello, Quantum Python!")`,
  java: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, Quantum Java!");\n    }\n}`
};

const languageOptions = [
  { id: 'python', label: 'Python', tag: 'Py' },
  { id: 'cpp', label: 'C++', tag: 'C+' },
  { id: 'java', label: 'Java', tag: 'Jv' }
];

function detectLanguageFromFileName(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) return 'python';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.cpp') || lower.endsWith('.cc') || lower.endsWith('.c') || lower.endsWith('.h')) return 'cpp';
  return null;
}

function App() {
  const [language, setLanguage] = useState('cpp');
  const [code, setCode] = useState(defaultCode.cpp);
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState('');
  const [latencyMs, setLatencyMs] = useState(null);

  // Auth & Project State
  const [userEmail, setUserEmail] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [isRegistering, setIsRegistering] = useState(false);
  const [userPassword, setUserPassword] = useState('');
  const [authError, setAuthError] = useState('');

  const [projectFiles, setProjectFiles] = useState([]);
  const [activeFileName, setActiveFileName] = useState('');
  const [sidebarSearch, setSidebarSearch] = useState('');

  const [workspacePath, setWorkspacePath] = useState('');
  const [recentOpenedFiles, setRecentOpenedFiles] = useState([]);
  const [recentCompiledFiles, setRecentCompiledFiles] = useState([]);
  const [showNewFileModal, setShowNewFileModal] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [newFileLanguage, setNewFileLanguage] = useState('python');
  const [newFileError, setNewFileError] = useState('');

  // UI Panels Layout Dimensions
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [bottomPanelHeight, setBottomPanelHeight] = useState(300);
  const [inputSplitPercent, setInputSplitPercent] = useState(50);

  // Tabs States
  const [activeSidebarTab, setActiveSidebarTab] = useState('explorer'); // explorer, search, extensions
  const [openTabs, setOpenTabs] = useState(['main.cpp']);
  const [sidebarVisible, setSidebarVisible] = useState(true);
  const [memoryMb, setMemoryMb] = useState(4.2);

  const toggleSidebarTab = (tab) => {
    if (activeSidebarTab === tab) {
      setSidebarVisible(!sidebarVisible);
    } else {
      setActiveSidebarTab(tab);
      setSidebarVisible(true);
    }
  };

  const handleCreateNewFile = () => {
    setNewFileName('');
    setNewFileError('');
    setNewFileLanguage(language);
    setShowNewFileModal(true);
  };

  const handleConfirmCreateNewFile = async () => {
    const trimmed = newFileName.trim();
    if (!trimmed) {
      setNewFileError('File name is required');
      return;
    }

    const invalidCharRegex = /[<>:"\/\\|?*\x00-\x1F]/;
    if (invalidCharRegex.test(trimmed)) {
      setNewFileError('File name contains invalid characters');
      return;
    }

    let extension = '.py';
    if (newFileLanguage === 'cpp') extension = '.cpp';
    else if (newFileLanguage === 'java') extension = '.java';

    let finalName = trimmed;
    if (!trimmed.toLowerCase().endsWith(extension)) {
      finalName = trimmed + extension;
    }

    if (projectFiles.some(f => f.name.toLowerCase() === finalName.toLowerCase())) {
      setNewFileError('A file with this name already exists.');
      return;
    }

    const initialContent = defaultCode[newFileLanguage] || '';
    const newFile = {
      name: finalName,
      language: newFileLanguage,
      content: initialContent
    };

    if (isLoggedIn && userEmail) {
      try {
        await axios.post(`${BACKEND_URL}/api/project-files/save`, {
          email: userEmail,
          name: finalName,
          content: initialContent
        });
        
        setProjectFiles(prev => {
          const updated = [...prev, { ...newFile, updated_at: new Date().toISOString() }];
          return updated;
        });
        
        setShowNewFileModal(false);
        setNewFileName('');
        setTimeout(() => handleOpenProjectFile(newFile), 50);
      } catch (err) {
        console.error(err);
        setNewFileError('Failed to create file on server.');
      }
    } else {
      setProjectFiles(prev => {
        const updated = [...prev, newFile];
        localStorage.setItem('quantum_local_files', JSON.stringify(updated));
        return updated;
      });
      setShowNewFileModal(false);
      setNewFileName('');
      setTimeout(() => handleOpenProjectFile(newFile), 50);
    }
  };

  const handleRenameProjectFile = async (oldName, e) => {
    if (e) e.stopPropagation();
    const newName = window.prompt(`Rename "${oldName}" to:`, oldName);
    if (!newName) return;
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;

    const invalidCharRegex = /[<>:"\/\\|?*\x00-\x1F]/;
    if (invalidCharRegex.test(trimmed)) {
      alert('File name contains invalid characters.');
      return;
    }

    const oldExt = oldName.split('.').pop();
    let finalName = trimmed;
    if (!trimmed.toLowerCase().endsWith(`.${oldExt}`)) {
      finalName = trimmed + `.${oldExt}`;
    }

    if (projectFiles.some(f => f.name.toLowerCase() === finalName.toLowerCase())) {
      alert('A file with this name already exists.');
      return;
    }

    if (isLoggedIn && userEmail) {
      try {
        await axios.post(`${BACKEND_URL}/api/project-files/rename`, {
          email: userEmail,
          oldName,
          newName: finalName
        });

        setProjectFiles(prev => {
          return prev.map(f => f.name === oldName ? { ...f, name: finalName, updated_at: new Date().toISOString() } : f);
        });

        const nextTabs = openTabs.map(t => t === oldName ? finalName : t);
        setOpenTabs(nextTabs);
        if (activeFileName === oldName) {
          setActiveFileName(finalName);
        }

        const nextOpened = recentOpenedFiles.map(t => t === oldName ? finalName : t);
        const nextCompiled = recentCompiledFiles.map(t => t === oldName ? finalName : t);
        setRecentOpenedFiles(nextOpened);
        setRecentCompiledFiles(nextCompiled);

        axios.post(`${BACKEND_URL}/api/workspace/state/save`, {
          email: userEmail,
          state: {
            lastOpenedFile: activeFileName === oldName ? finalName : activeFileName,
            openTabs: nextTabs,
            recentOpenedFiles: nextOpened,
            recentCompiledFiles: nextCompiled
          }
        }).catch(console.error);

      } catch (err) {
        console.error(err);
        alert(err.response?.data?.error || 'Failed to rename file.');
      }
    } else {
      setProjectFiles(prev => {
        const updated = prev.map(f => f.name === oldName ? { ...f, name: finalName } : f);
        localStorage.setItem('quantum_local_files', JSON.stringify(updated));
        return updated;
      });

      const nextTabs = openTabs.map(t => t === oldName ? finalName : t);
      setOpenTabs(nextTabs);
      if (activeFileName === oldName) {
        setActiveFileName(finalName);
      }
      const nextOpened = recentOpenedFiles.map(t => t === oldName ? finalName : t);
      const nextCompiled = recentCompiledFiles.map(t => t === oldName ? finalName : t);
      setRecentOpenedFiles(nextOpened);
      setRecentCompiledFiles(nextCompiled);
      localStorage.setItem('quantum_local_opened', JSON.stringify(nextOpened));
      localStorage.setItem('quantum_local_compiled', JSON.stringify(nextCompiled));
      localStorage.setItem('quantum_local_tabs', JSON.stringify(nextTabs));
      localStorage.setItem('quantum_local_active', activeFileName === oldName ? finalName : activeFileName);
    }
  };

  const handleForceSave = async (fileName, currentCode) => {
    if (!fileName) return;
    setProjectFiles(prev => {
      const updated = prev.map(f => f.name === fileName ? { ...f, content: currentCode } : f);
      if (!isLoggedIn) {
        localStorage.setItem('quantum_local_files', JSON.stringify(updated));
      }
      return updated;
    });

    if (isLoggedIn && userEmail) {
      setSaveStatus('saving');
      try {
        await axios.post(`${BACKEND_URL}/api/project-files/save`, {
          email: userEmail,
          name: fileName,
          content: currentCode
        });
        setSaveStatus('success');
      } catch (err) {
        console.error("Force save error", err);
        setSaveStatus('failed');
      }
    }
  };

  const handleOpenWorkspaceFolder = async () => {
    if (!isLoggedIn || !userEmail) return;
    try {
      await axios.post(`${BACKEND_URL}/api/workspace/open`, { email: userEmail });
    } catch (err) {
      console.error(err);
      alert('Failed to open workspace folder.');
    }
  };

  const handleClearWorkspace = async () => {
    if (!isLoggedIn || !userEmail) return;
    const confirmClear = window.confirm("WARNING: Are you sure you want to CLEAR the workspace? This will permanently delete ALL files in your folder on the server.");
    if (!confirmClear) return;

    try {
      await axios.delete(`${BACKEND_URL}/api/project-files/${encodeURIComponent(userEmail)}`);
      
      setProjectFiles([]);
      setActiveFileName('');
      setCode('');
      setOpenTabs([]);
      setRecentOpenedFiles([]);
      setRecentCompiledFiles([]);

      await axios.post(`${BACKEND_URL}/api/workspace/state/save`, {
        email: userEmail,
        state: {
          lastOpenedFile: '',
          openTabs: [],
          recentOpenedFiles: [],
          recentCompiledFiles: []
        }
      });
      alert('Workspace cleared successfully.');
    } catch (err) {
      console.error(err);
      alert('Failed to clear workspace.');
    }
  };

  const handleClearLocalFiles = () => {
    const confirmClear = window.confirm("Are you sure you want to clear all your local browser files?");
    if (!confirmClear) return;
    
    localStorage.removeItem('quantum_local_files');
    localStorage.removeItem('quantum_local_opened');
    localStorage.removeItem('quantum_local_compiled');
    localStorage.removeItem('quantum_local_active');
    localStorage.removeItem('quantum_local_tabs');
    
    setProjectFiles([]);
    setActiveFileName('');
    setCode('');
    setOpenTabs([]);
    setRecentOpenedFiles([]);
    setRecentCompiledFiles([]);
    alert('Local browser files cleared.');
  };

  const updateCompiledHistory = (fileName) => {
    if (!fileName) return;
    setRecentCompiledFiles(prev => {
      const filtered = prev.filter(f => f !== fileName);
      const updated = [fileName, ...filtered].slice(0, 5);
      if (!isLoggedIn) {
        localStorage.setItem('quantum_local_compiled', JSON.stringify(updated));
      } else {
        axios.post(`${BACKEND_URL}/api/workspace/state/save`, {
          email: userEmail,
          state: {
            lastOpenedFile: activeFileName,
            openTabs,
            recentOpenedFiles,
            recentCompiledFiles: updated
          }
        }).catch(err => console.error(err));
      }
      return updated;
    });
  };

  const formatModifiedTime = (timeStr) => {
    if (!timeStr) return '';
    const date = new Date(timeStr);
    if (isNaN(date.getTime())) return '';
    
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
  };

  const getFileIcon = (name) => {
    const ext = name.split('.').pop().toLowerCase();
    switch (ext) {
      case 'cpp':
      case 'cc':
      case 'c':
      case 'h':
        return (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#00599C" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px', flexShrink: 0 }}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <text x="7" y="18" fill="#00599C" fontSize="8" fontWeight="bold" fontFamily="sans-serif">C+</text>
          </svg>
        );
      case 'py':
        return (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#3776AB" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px', flexShrink: 0 }}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <text x="7" y="18" fill="#3776AB" fontSize="8" fontWeight="bold" fontFamily="sans-serif">PY</text>
          </svg>
        );
      case 'java':
        return (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f89820" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px', flexShrink: 0 }}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <text x="7" y="18" fill="#f89820" fontSize="8" fontWeight="bold" fontFamily="sans-serif">JV</text>
          </svg>
        );
      default:
        return (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px', flexShrink: 0 }}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
        );
    }
  };

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (isLoggedIn && userEmail && activeFileName && code !== undefined) {
        const url = `${BACKEND_URL}/api/project-files/save`;
        const payload = JSON.stringify({
          email: userEmail,
          name: activeFileName,
          content: code
        });
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true
        });
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isLoggedIn, userEmail, activeFileName, code]);
  const [activeTerminalTab, setActiveTerminalTab] = useState('console'); // console, debug, problems
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [bottomPanelCollapsed, setBottomPanelCollapsed] = useState(false);

  // AI assistant chat messages
  const [aiMessages, setAiMessages] = useState([
    { role: 'bot', content: 'Hello! I am Quantum Bot. I can explain compilation errors or help write code. Ask me anything, or run code to check for compiler errors!' }
  ]);
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  // Compilation Error Highlights details
  const [compilationErrorLine, setCompilationErrorLine] = useState(null);
  const [compilationErrorCol, setCompilationErrorCol] = useState(null);
  const [compilationErrorMsg, setCompilationErrorMsg] = useState('');
  const [debugInfo, setDebugInfo] = useState(null);

  // Mock Git & Debug states
  const [gitCommitMsg, setGitCommitMsg] = useState('');
  const [gitCommitted, setGitCommitted] = useState(false);
  const [debuggerRunning, setDebuggerRunning] = useState(false);
  const [installedExtensions, setInstalledExtensions] = useState(['qwen', 'linter']);

  // Sidebar File Search states
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [fileSearchResults, setFileSearchResults] = useState([]);

  // Dropdown States
  const [showLanguageMenu, setShowLanguageMenu] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [saveStatus, setSaveStatus] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  const fileInputRef = useRef(null);
  const languageMenuRef = useRef(null);
  const profileMenuRef = useRef(null);
  const bottomPanelRef = useRef(null);
  const abortControllerRef = useRef(null);

  // Monaco editor refs
  const editorRef = useRef(null);
  const monacoRef = useRef(null);
  const decorationsRef = useRef([]);

  useEffect(() => {
    const savedEmail = localStorage.getItem('userEmail');
    const savedIsLoggedIn = localStorage.getItem('isLoggedIn');
    if (savedEmail && savedIsLoggedIn === 'true') {
      setUserEmail(savedEmail);
      setIsLoggedIn(true);
    }

    const handleOutsideClick = (event) => {
      if (languageMenuRef.current && !languageMenuRef.current.contains(event.target)) setShowLanguageMenu(false);
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target)) setShowProfileMenu(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleLanguageChange = (newLanguage) => {
    setShowLanguageMenu(false);
    const defaultName = newLanguage === 'cpp' ? 'main.cpp' : newLanguage === 'python' ? 'main.py' : 'Main.java';
    
    const existing = projectFiles.find(f => f.name === defaultName);
    if (existing) {
      handleOpenProjectFile(existing);
    } else {
      setActiveFileName(defaultName);
      setLanguage(newLanguage);
      setCode(defaultCode[newLanguage]);
      setOutput('');
      setError('');
      setLatencyMs(null);
      setCompilationErrorLine(null);
      updateErrorDecoration(null);
      
      const newFile = { name: defaultName, language: newLanguage, content: defaultCode[newLanguage] };
      const updatedFiles = [...projectFiles, newFile];
      setProjectFiles(updatedFiles);
      if (!isLoggedIn) {
        localStorage.setItem('quantum_local_files', JSON.stringify(updatedFiles));
      }
      if (!openTabs.includes(defaultName)) {
        setOpenTabs([...openTabs, defaultName]);
      }
    }
  };

  useEffect(() => {
    const loadWorkspace = async () => {
      if (!isLoggedIn || !userEmail) {
        const stored = localStorage.getItem('quantum_local_files');
        let files = [];
        if (stored) {
          try { files = JSON.parse(stored); } catch (e) { console.error(e); }
        }
        if (!files || files.length === 0) {
          files = [
            { name: 'main.cpp', language: 'cpp', content: defaultCode.cpp },
            { name: 'main.py', language: 'python', content: defaultCode.python },
            { name: 'Main.java', language: 'java', content: defaultCode.java }
          ];
          localStorage.setItem('quantum_local_files', JSON.stringify(files));
        }
        setProjectFiles(files);
        setWorkspacePath('Browser Local Storage');

        const localOpened = JSON.parse(localStorage.getItem('quantum_local_opened') || '[]');
        const localCompiled = JSON.parse(localStorage.getItem('quantum_local_compiled') || '[]');
        setRecentOpenedFiles(localOpened);
        setRecentCompiledFiles(localCompiled);

        const localTabs = JSON.parse(localStorage.getItem('quantum_local_tabs') || '[]');
        const localActive = localStorage.getItem('quantum_local_active') || '';

        if (files.length > 0) {
          const nextActive = files.some(f => f.name === localActive) ? localActive : files[0].name;
          const activeFile = files.find(f => f.name === nextActive) || files[0];
          setActiveFileName(nextActive);
          setLanguage(activeFile.language || detectLanguageFromFileName(nextActive) || 'cpp');
          setCode(activeFile.content);
          setOpenTabs(localTabs.length > 0 ? localTabs.filter(t => files.some(f => f.name === t)) : [nextActive]);
        }
        return;
      }

      try {
        const fileResponse = await axios.get(`${BACKEND_URL}/api/project-files/${encodeURIComponent(userEmail)}`);
        const files = Array.isArray(fileResponse.data.files) ? fileResponse.data.files : [];
        setProjectFiles(files);
        if (fileResponse.data.workspacePath) {
          setWorkspacePath(fileResponse.data.workspacePath);
        }

        const stateResponse = await axios.get(`${BACKEND_URL}/api/workspace/state/${encodeURIComponent(userEmail)}`);
        const wState = stateResponse.data || {};
        
        const restoredOpened = Array.isArray(wState.recentOpenedFiles) ? wState.recentOpenedFiles : [];
        const restoredCompiled = Array.isArray(wState.recentCompiledFiles) ? wState.recentCompiledFiles : [];
        setRecentOpenedFiles(restoredOpened);
        setRecentCompiledFiles(restoredCompiled);

        let restoredActive = wState.lastOpenedFile || '';
        let restoredTabs = Array.isArray(wState.openTabs) ? wState.openTabs : [];

        restoredTabs = restoredTabs.filter(tab => files.some(f => f.name === tab));
        if (restoredActive && !files.some(f => f.name === restoredActive)) {
          restoredActive = '';
        }

        if (files.length > 0) {
          if (!restoredActive) {
            restoredActive = files[0].name;
          }
          if (restoredTabs.length === 0) {
            restoredTabs = [restoredActive];
          }

          const activeFile = files.find(f => f.name === restoredActive) || files[0];
          setActiveFileName(restoredActive);
          setLanguage(activeFile.language || detectLanguageFromFileName(restoredActive) || 'cpp');
          setCode(activeFile.content);
          setOpenTabs(restoredTabs);
        } else {
          setActiveFileName('');
          setCode('');
          setOpenTabs([]);
        }
      } catch (err) {
        console.error("Failed to load user workspace:", err);
      }
    };

    loadWorkspace();
  }, [isLoggedIn, userEmail]);

  const handleFilesUploadClick = () => {
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const handleFilesSelected = async (event) => {
    const selectedFiles = Array.from(event.target.files || []);
    if (selectedFiles.length === 0) return;

    const nextFiles = await Promise.all(selectedFiles.map(async file => ({
      name: file.name,
      language: detectLanguageFromFileName(file.name) || language,
      content: await file.text()
    })));

    if (isLoggedIn && userEmail) {
      try {
        await Promise.all(nextFiles.map(file => axios.post(`${BACKEND_URL}/api/project-files/save`, {
          email: userEmail, name: file.name, language: file.language, content: file.content
        })));
        setProjectFiles(prev => {
          const nonOverridden = prev.filter(p => !nextFiles.some(n => n.name === p.name));
          return [...nonOverridden, ...nextFiles];
        });
        const updatedTabs = [...openTabs];
        nextFiles.forEach(n => {
          if (!updatedTabs.includes(n.name)) updatedTabs.push(n.name);
        });
        setOpenTabs(updatedTabs);
        if (nextFiles[0]) {
          setActiveFileName(nextFiles[0].name);
          setLanguage(nextFiles[0].language);
          setCode(nextFiles[0].content);
        }
      } catch (err) { console.error('Failed to save uploaded files:', err); }
    } else {
      setProjectFiles(prev => {
        const nonOverridden = prev.filter(p => !nextFiles.some(n => n.name === p.name));
        const updated = [...nonOverridden, ...nextFiles];
        localStorage.setItem('quantum_local_files', JSON.stringify(updated));
        return updated;
      });
      const updatedTabs = [...openTabs];
      nextFiles.forEach(n => {
        if (!updatedTabs.includes(n.name)) updatedTabs.push(n.name);
      });
      setOpenTabs(updatedTabs);
      if (nextFiles[0]) {
        setActiveFileName(nextFiles[0].name);
        setLanguage(nextFiles[0].language);
        setCode(nextFiles[0].content);
      }
    }
    event.target.value = '';
  };

  function handleOpenProjectFile(file) {
    if (activeFileName && code !== undefined) {
      handleForceSave(activeFileName, code);
    }

    setActiveFileName(file.name);
    const fileLang = file.language || detectLanguageFromFileName(file.name) || language;
    setLanguage(fileLang);
    setCode(file.content !== undefined ? file.content : (defaultCode[fileLang] || ''));
    setOutput('');
    setError('');
    
    updateErrorDecoration(null);
    setCompilationErrorLine(null);

    let nextTabs = openTabs;
    if (!openTabs.includes(file.name)) {
      nextTabs = [...openTabs, file.name];
      setOpenTabs(nextTabs);
    }

    setRecentOpenedFiles(prev => {
      const filtered = prev.filter(f => f !== file.name);
      const updated = [file.name, ...filtered].slice(0, 5);
      if (!isLoggedIn) {
        localStorage.setItem('quantum_local_opened', JSON.stringify(updated));
        localStorage.setItem('quantum_local_active', file.name);
        localStorage.setItem('quantum_local_tabs', JSON.stringify(nextTabs));
      } else {
        axios.post(`${BACKEND_URL}/api/workspace/state/save`, {
          email: userEmail,
          state: {
            lastOpenedFile: file.name,
            openTabs: nextTabs,
            recentOpenedFiles: updated,
            recentCompiledFiles
          }
        }).catch(err => console.error(err));
      }
      return updated;
    });
  }

  const handleCloseTab = (fileName, e) => {
    e.stopPropagation();
    const remaining = openTabs.filter(t => t !== fileName);
    setOpenTabs(remaining);

    let nextActive = activeFileName;
    if (activeFileName === fileName) {
      if (remaining.length > 0) {
        nextActive = remaining[remaining.length - 1];
        setActiveFileName(nextActive);
        
        const file = projectFiles.find(f => f.name === nextActive);
        if (file) {
          setLanguage(file.language || detectLanguageFromFileName(file.name) || language);
          setCode(file.content);
        } else {
          const nextLang = detectLanguageFromFileName(nextActive) || language;
          setLanguage(nextLang);
          setCode(defaultCode[nextLang]);
        }
      } else {
        nextActive = '';
        setActiveFileName('');
        setCode('');
      }
    }

    if (isLoggedIn) {
      axios.post(`${BACKEND_URL}/api/workspace/state/save`, {
        email: userEmail,
        state: {
          lastOpenedFile: nextActive,
          openTabs: remaining,
          recentOpenedFiles,
          recentCompiledFiles
        }
      }).catch(err => console.error(err));
    } else {
      localStorage.setItem('quantum_local_tabs', JSON.stringify(remaining));
      localStorage.setItem('quantum_local_active', nextActive);
    }
  };

  const handleDeleteProjectFile = async (fileName, e) => {
    e.stopPropagation();
    const confirmDelete = window.confirm(`Are you sure you want to delete "${fileName}"?`);
    if (!confirmDelete) return;

    if (isLoggedIn && userEmail) {
      try {
        await axios.delete(`${BACKEND_URL}/api/project-files/${encodeURIComponent(userEmail)}/${encodeURIComponent(fileName)}`);
        setProjectFiles(prev => prev.filter(f => f.name !== fileName));
        handleCloseTab(fileName, e);
        
        const nextOpened = recentOpenedFiles.filter(f => f !== fileName);
        const nextCompiled = recentCompiledFiles.filter(f => f !== fileName);
        setRecentOpenedFiles(nextOpened);
        setRecentCompiledFiles(nextCompiled);
      } catch (err) { console.error('Failed to delete file', err); }
    } else {
      const updated = projectFiles.filter(f => f.name !== fileName);
      setProjectFiles(updated);
      localStorage.setItem('quantum_local_files', JSON.stringify(updated));
      handleCloseTab(fileName, e);

      const nextOpened = recentOpenedFiles.filter(f => f !== fileName);
      const nextCompiled = recentCompiledFiles.filter(f => f !== fileName);
      setRecentOpenedFiles(nextOpened);
      setRecentCompiledFiles(nextCompiled);
      localStorage.setItem('quantum_local_opened', JSON.stringify(nextOpened));
      localStorage.setItem('quantum_local_compiled', JSON.stringify(nextCompiled));
    }
  };

  const handleEditorChange = (value) => {
    const nextCode = value || '';
    setCode(nextCode);

    updateErrorDecoration(null);
    setCompilationErrorLine(null);
    setCompilationErrorCol(null);
    setCompilationErrorMsg('');
    setDebugInfo(null);

    if (activeFileName) {
      setProjectFiles(prevFiles => {
        const updated = prevFiles.map(f => f.name === activeFileName ? { ...f, content: nextCode } : f);
        if (!isLoggedIn) {
          localStorage.setItem('quantum_local_files', JSON.stringify(updated));
        }
        return updated;
      });

      if (isLoggedIn && userEmail) {
        setSaveStatus('saving');
        
        if (window.saveTimer) clearTimeout(window.saveTimer);
        window.saveTimer = setTimeout(() => {
          axios.post(`${BACKEND_URL}/api/project-files/save`, {
            email: userEmail,
            name: activeFileName,
            content: nextCode
          }).then(() => setSaveStatus('success'))
            .catch(err => {
              console.error("Autosave error", err);
              setSaveStatus('failed');
            });
        }, 1000);
      }
    }
  };

  // Compiler Error Highlighting Parser
  const parseCompilerError = (errorText) => {
    if (!errorText) return null;
    
    // C++ compiler error main.cpp:5:10: error
    const cppRegex = /:(\d+):(\d+): error/i;
    const cppMatch = errorText.match(cppRegex);
    if (cppMatch) {
      return {
        line: parseInt(cppMatch[1]),
        col: parseInt(cppMatch[2]) || 1,
        message: errorText
      };
    }

    // Java compiler error Main.java:5: error
    const javaRegex = /:(\d+): error/i;
    const javaMatch = errorText.match(javaRegex);
    if (javaMatch) {
      return {
        line: parseInt(javaMatch[1]),
        col: 1,
        message: errorText
      };
    }

    // Python SyntaxError: File "<string>", line 4
    const pyRegex = /File "<string>", line (\d+)/i;
    const pyMatch = errorText.match(pyRegex);
    if (pyMatch) {
      return {
        line: parseInt(pyMatch[1]),
        col: 1,
        message: errorText
      };
    }

    // Fallback line search
    const lineRegex = /line (\d+)/i;
    const lineMatch = errorText.match(lineRegex);
    if (lineMatch) {
      return {
        line: parseInt(lineMatch[1]),
        col: 1,
        message: errorText
      };
    }

    return null;
  };

  const updateErrorDecoration = (line, col, msg) => {
    if (!editorRef.current || !monacoRef.current) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    const model = editor.getModel();

    // Clear old decorations
    monaco.editor.setModelMarkers(model, 'compiler', []);
    if (decorationsRef.current && decorationsRef.current.length > 0) {
      editor.deltaDecorations(decorationsRef.current, []);
      decorationsRef.current = [];
    }

    if (!line) return;

    // Set markers for red squiggly underlines
    monaco.editor.setModelMarkers(model, 'compiler', [
      {
        startLineNumber: line,
        startColumn: col || 1,
        endLineNumber: line,
        endColumn: col ? col + 10 : 100,
        message: msg || 'Error during compilation',
        severity: monaco.MarkerSeverity.Error
      }
    ]);

    // Apply error line background highlight decoration
    const newDecorations = editor.deltaDecorations([], [
      {
        range: new monaco.Range(line, 1, line, 1),
        options: {
          isWholeLine: true,
          className: 'error-line-highlight',
          glyphMarginClassName: 'error-glyph-margin'
        }
      }
    ]);
    decorationsRef.current = newDecorations;
    editor.revealLineInCenter(line);
  };

  const handleEditorDidMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
  };

  const handleRun = async () => {
    setIsRunning(true);
    setOutput('');
    setError('');
    setLatencyMs(null);
    setBottomPanelCollapsed(false);
    
    updateErrorDecoration(null);
    setCompilationErrorLine(null);
    setCompilationErrorCol(null);
    setCompilationErrorMsg('');
    setDebugInfo(null);

    if (activeFileName) {
      await handleForceSave(activeFileName, code);
      updateCompiledHistory(activeFileName);
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    const startTime = performance.now();

    try {
      const response = await axios.post(`${BACKEND_URL}/api/compile`, {
        code,
        language,
        input,
        email: isLoggedIn ? userEmail : undefined,
        filename: isLoggedIn ? activeFileName : undefined
      }, {
        signal: abortControllerRef.current.signal
      });

      const endTime = performance.now();
      const currentLatency = Math.round(endTime - startTime);
      setLatencyMs(currentLatency);

      let baseMem = 4.2;
      if (language === 'cpp') baseMem = 1.8 + Math.random() * 0.4;
      else if (language === 'python') baseMem = 8.2 + Math.random() * 1.0;
      else if (language === 'java') baseMem = 24.5 + Math.random() * 3.0;
      setMemoryMb(parseFloat(baseMem.toFixed(1)));

      if (response.data.success) {
        setOutput(response.data.output || 'Execution completed with no output.');
        
        setDebugInfo({
          status: 'SUCCESS',
          latency: response.data.cached ? '0ms (Cached)' : `${Math.round(endTime - startTime)}ms`,
          language: language.toUpperCase(),
          cached: !!response.data.cached
        });

        if (isLoggedIn && userEmail) {
          axios.post(`${BACKEND_URL}/api/history/save`, {
            email: userEmail, language, code, input, output: response.data.output
          }).catch(console.error);
        }
      } else {
        const errMsg = response.data.error || 'Execution failed';
        const rawOutput = response.data.output || '';
        setError(errMsg);
        setOutput(rawOutput);

        // Parse compile/run error line
        const errDetails = parseCompilerError(rawOutput || errMsg);
        if (errDetails) {
          setCompilationErrorLine(errDetails.line);
          setCompilationErrorCol(errDetails.col);
          setCompilationErrorMsg(errDetails.message);
          updateErrorDecoration(errDetails.line, errDetails.col, errDetails.message);
          
          // Switch bottom tabs to problems
          setActiveTerminalTab('problems');
        }

        setDebugInfo({
          status: 'FAILED',
          latency: `${Math.round(endTime - startTime)}ms`,
          language: language.toUpperCase()
        });
      }
    } catch (err) {
      if (axios.isCancel(err)) {
        console.log('Request canceled');
      } else {
        setError('Failed to connect to server. Ensure backend is running.');
        console.error(err);
      }
    } finally {
      setIsRunning(false);
    }
  };

  // AI Assistant Chat Logic
  const handleSendAiMessage = async () => {
    if (!aiInput.trim()) return;
    const userText = aiInput;
    setAiInput('');
    setAiLoading(true);

    const userMsg = { role: 'user', content: userText };
    const nextMessages = [...aiMessages, userMsg];
    setAiMessages(nextMessages);

    try {
      const response = await axios.post(`${BACKEND_URL}/api/ai/chat`, {
        messages: nextMessages.filter(m => m.role !== 'error'),
        code,
        language
      });

      if (response.data.success) {
        setAiMessages(prev => [...prev, { role: 'bot', content: response.data.message }]);
      } else {
        setAiMessages(prev => [...prev, { role: 'error', content: response.data.error || 'AI request failed' }]);
      }
    } catch (err) {
      console.error(err);
      setAiMessages(prev => [...prev, { role: 'error', content: 'Ollama is offline. Start the Ollama server and fetch the model.' }]);
    } finally {
      setAiLoading(false);
    }
  };

  const handleExplainError = async (errText) => {
    const errorString = errText || compilationErrorMsg || error || output;
    if (!errorString) return;

    setAiPanelOpen(true);
    setAiLoading(true);
    
    const userMsg = { role: 'user', content: `Explain compilation error: ${errorString.slice(0, 200)}...` };
    setAiMessages(prev => [...prev, userMsg]);

    try {
      const response = await axios.post(`${BACKEND_URL}/api/ai/explain-error`, {
        code,
        language,
        error: errorString
      });

      if (response.data.success) {
        setAiMessages(prev => [...prev, { role: 'bot', content: response.data.explanation }]);
      } else {
        setAiMessages(prev => [...prev, { role: 'error', content: response.data.error || 'Failed to explain error' }]);
      }
    } catch (err) {
      console.error(err);
      setAiMessages(prev => [...prev, { role: 'error', content: 'AI assistant is currently offline.' }]);
    } finally {
      setAiLoading(false);
    }
  };

  const handleDebugClick = async () => {
    setDebuggerRunning(true);
    setAiPanelOpen(true);
    setActiveTerminalTab('debug');
    setBottomPanelCollapsed(false);

    const codeError = compilationErrorMsg || error || output;
    setAiLoading(true);
    
    let promptText = "";
    if (codeError && !output.includes("success") && !output.includes("completed")) {
      promptText = `Explain the following compilation/runtime error and suggest fixes:\n${codeError}`;
    } else {
      promptText = `Analyze this ${language} code for potential issues, syntax errors, or compiler optimizations, and suggest any improvements.`;
    }

    const userMsg = { role: 'user', content: promptText };
    setAiMessages(prev => [...prev, userMsg]);

    if (activeFileName) {
      await handleForceSave(activeFileName, code);
      updateCompiledHistory(activeFileName);
    }

    try {
      const response = await axios.post(`${BACKEND_URL}/api/ai/chat`, {
        messages: [...aiMessages.filter(m => m.role !== 'error'), userMsg],
        code,
        language
      });

      if (response.data.success) {
        setAiMessages(prev => [...prev, { role: 'bot', content: response.data.message }]);
      } else {
        setAiMessages(prev => [...prev, { role: 'error', content: response.data.error || 'AI request failed' }]);
      }
    } catch (err) {
      console.error(err);
      setAiMessages(prev => [...prev, { role: 'error', content: 'AI assistant is offline. Please make sure Ollama is running with qwen3.5:latest.' }]);
    } finally {
      setAiLoading(false);
    }
  };

  // Panel Resizing Listeners
  const handleSidebarResize = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;

    const doDrag = (mEvent) => {
      const w = startWidth + (mEvent.clientX - startX);
      if (w < 80) {
        setSidebarVisible(false);
      } else {
        setSidebarWidth(Math.max(160, Math.min(500, w)));
        setSidebarVisible(true);
      }
    };
    const stopDrag = () => {
      document.removeEventListener('mousemove', doDrag);
      document.removeEventListener('mouseup', stopDrag);
    };
    document.addEventListener('mousemove', doDrag);
    document.addEventListener('mouseup', stopDrag);
  };

  const handleBottomPanelResize = (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = bottomPanelHeight;

    const doDrag = (mEvent) => {
      const h = Math.max(100, Math.min(700, startHeight - (mEvent.clientY - startY)));
      setBottomPanelHeight(h);
    };
    const stopDrag = () => {
      document.removeEventListener('mousemove', doDrag);
      document.removeEventListener('mouseup', stopDrag);
    };
    document.addEventListener('mousemove', doDrag);
    document.addEventListener('mouseup', stopDrag);
  };

  const handleInputOutputResize = (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const containerW = bottomPanelRef.current ? bottomPanelRef.current.clientWidth : 800;
    const startPercent = inputSplitPercent;

    const doDrag = (mEvent) => {
      const delta = ((mEvent.clientX - startX) / containerW) * 100;
      const pct = Math.max(20, Math.min(80, startPercent + delta));
      setInputSplitPercent(pct);
    };
    const stopDrag = () => {
      document.removeEventListener('mousemove', doDrag);
      document.removeEventListener('mouseup', stopDrag);
    };
    document.addEventListener('mousemove', doDrag);
    document.addEventListener('mouseup', stopDrag);
  };

  // Sidebar File Searcher
  const handleFileSearch = (val) => {
    setFileSearchQuery(val);
    if (!val.trim()) {
      setFileSearchResults([]);
      return;
    }
    const matches = [];
    projectFiles.forEach(file => {
      if (file.content) {
        const lines = file.content.split('\n');
        lines.forEach((line, index) => {
          if (line.toLowerCase().includes(val.toLowerCase())) {
            matches.push({
              fileName: file.name,
              lineNumber: index + 1,
              text: line.trim()
            });
          }
        });
      }
    });
    setFileSearchResults(matches);
  };

  const handleLoginSubmit = async () => {
    if (!userEmail.trim() || !userPassword.trim()) {
      setAuthError('Email and password are required');
      return;
    }
    try {
      const endpoint = isRegistering ? '/api/auth/register' : '/api/auth/login';
      const response = await axios.post(`${BACKEND_URL}${endpoint}`, { email: userEmail, password: userPassword });
      if (response.data.success) {
        setIsLoggedIn(true);
        setShowLoginModal(false);
        setAuthError('');
        setUserPassword('');
        localStorage.setItem('userEmail', userEmail);
        localStorage.setItem('isLoggedIn', 'true');
      }
    } catch (err) {
      setAuthError(err.response?.data?.message || 'Authentication failed');
    }
  };

  const handleLogout = () => {
    setShowProfileMenu(false);
    setUserEmail('');
    setIsLoggedIn(false);
    setCode(defaultCode[language]);
    setInput('');
    setOutput('');
    setError('');
    setProjectFiles([]);
    setActiveFileName('main.cpp');
    setOpenTabs(['main.cpp']);
    setRecentOpenedFiles([]);
    setRecentCompiledFiles([]);
    localStorage.removeItem('userEmail');
    localStorage.removeItem('isLoggedIn');
  };

  const getMonacoLanguage = () => (language === 'cpp' ? 'cpp' : language);
  const filteredFiles = projectFiles.filter((f) => f.name.toLowerCase().includes(sidebarSearch.toLowerCase()));

  return (
    <div className="ide-shell">
      
      {showNewFileModal && (
        <div className="modal-overlay" onClick={() => setShowNewFileModal(false)}>
          <div className="modal-content file-modal" onClick={e => e.stopPropagation()}>
            <div className="modal-close-wrapper">
              <button className="ai-close-btn" onClick={() => setShowNewFileModal(false)} title="Close Dialog">✕</button>
            </div>
            <div className="login-header">
              <div className="login-badge">CREATE ASSET</div>
              <h2>NEW FILE CREATOR</h2>
              <p className="login-subtitle">Specify name and compilation engine for your new code module</p>
            </div>

            {newFileError && <div className="auth-error-msg">{newFileError}</div>}

            <div className="input-group">
              <label className="input-label">FILE NAME</label>
              <div className="input-wrapper">
                <input 
                  type="text" 
                  placeholder="e.g. factorial, main, index" 
                  value={newFileName} 
                  onChange={e => {
                    setNewFileName(e.target.value);
                    setNewFileError('');
                  }} 
                  className="neon-input" 
                  autoFocus 
                  onKeyDown={e => e.key === 'Enter' && handleConfirmCreateNewFile()}
                />
              </div>
            </div>

            <div className="input-group">
              <label className="input-label">COMPILATION LANGUAGE</label>
              <div className="input-wrapper">
                <select 
                  value={newFileLanguage} 
                  onChange={e => setNewFileLanguage(e.target.value)} 
                  className="neon-input select-lang"
                  style={{ width: '100%', padding: '10px', background: 'rgba(0,0,0,0.4)', color: 'var(--text-main)', border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)' }}
                >
                  <option value="cpp">C++ (appends .cpp)</option>
                  <option value="python">Python (appends .py)</option>
                  <option value="java">Java (appends .java)</option>
                </select>
              </div>
            </div>

            <button onClick={handleConfirmCreateNewFile} className="neon-btn secure-submit-btn" style={{ marginTop: '10px' }}>
              CREATE FILE
            </button>
          </div>
        </div>
      )}

      {showLoginModal && (
        <div className="modal-overlay" onClick={() => setShowLoginModal(false)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <div className="modal-close-wrapper">
              <button className="ai-close-btn" onClick={() => setShowLoginModal(false)} title="Close Gateway">✕</button>
            </div>
            <div className="login-header">
              <div className="login-badge">QUANTUM LINK</div>
              <h2>SECURITY GATEWAY</h2>
              <p className="login-subtitle">Connect your credentials to sync progress and workspace files</p>
            </div>

            <div className="login-tabs">
              <button 
                type="button" 
                className={`login-tab-btn ${!isRegistering ? 'active' : ''}`} 
                onClick={() => { setIsRegistering(false); setAuthError(''); }}
              >
                LOGIN
              </button>
              <button 
                type="button" 
                className={`login-tab-btn ${isRegistering ? 'active' : ''}`} 
                onClick={() => { setIsRegistering(true); setAuthError(''); }}
              >
                REGISTER
              </button>
              <div className={`login-tab-slider ${isRegistering ? 'register' : 'login'}`}></div>
            </div>

            {authError && <div className="auth-error-msg">{authError}</div>}
            
            <div className="input-group">
              <label className="input-label">EMAIL IDENTIFICATION</label>
              <div className="input-wrapper">
                <svg className="input-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>
                <input type="email" placeholder="agent@quantum.net" value={userEmail} onChange={e => setUserEmail(e.target.value)} className="neon-input" autoFocus />
              </div>
            </div>
            <div className="input-group">
              <label className="input-label">SECURITY PASSKEY</label>
              <div className="input-wrapper">
                <svg className="input-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                <input type="password" placeholder="••••••••" value={userPassword} onChange={e => setUserPassword(e.target.value)} onKeyDown={e => e.key === 'Enter' && handleLoginSubmit()} className="neon-input" />
              </div>
            </div>
            
            <button onClick={handleLoginSubmit} className="neon-btn secure-submit-btn">
              {isRegistering ? 'INITIALIZE LINK' : 'AUTHENTICATE'}
            </button>
          </div>
        </div>
      )}

      {showHistory && <History userEmail={userEmail} onClose={() => setShowHistory(false)} onLoadCode={(item) => { setLanguage(item.language); setCode(item.code); setInput(item.input||''); setOutput(item.output||''); setShowHistory(false); }} />}

      {/* TOPBAR */}
      <header className="topbar">
        <div className="topbar-left">
          <div className="topbar-logo">
            Quantum<span style={{ color: 'var(--accent)' }}>IDE</span>
          </div>
          <nav className="topbar-nav">
            <button className="nav-link active">Project</button>
          </nav>
        </div>

        <div className="topbar-pills">
          <div className="status-pill runtime-pill">
            <span className="status-dot success"></span>
            <span>RUNTIME {latencyMs !== null ? `${latencyMs}ms` : '12ms'}</span>
          </div>
          <div className="status-pill memory-pill">
            <span className="status-dot warning"></span>
            <span>MEMORY {memoryMb}MB</span>
          </div>
        </div>

        <div className="topbar-right">
          <div className="topbar-actions">
            <button className="run-btn" onClick={handleRun} disabled={isRunning}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
              {isRunning ? 'Running...' : 'Run'}
            </button>
            <button className={`debug-btn ${debuggerRunning ? 'active' : ''}`} onClick={handleDebugClick}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
              {debuggerRunning ? 'Stop Debug' : 'Debug'}
            </button>
          </div>

          <div className="topbar-icons">
            <div className="lang-trigger-wrap" ref={languageMenuRef}>
              <button className={`icon-btn ${showLanguageMenu ? 'active' : ''}`} onClick={() => setShowLanguageMenu(!showLanguageMenu)} title="Language Selection">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
              </button>
              {showLanguageMenu && (
                <div className="lang-dropdown" style={{ right: 0, left: 'auto', top: 'calc(100% + 12px)' }}>
                  {languageOptions.map(lang => (
                    <button key={lang.id} className={`lang-item ${language === lang.id ? 'active' : ''}`} onClick={() => handleLanguageChange(lang.id)}>
                      {lang.label} <span className="lang-tag">{lang.tag}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            <button className="icon-btn" onClick={() => toggleSidebarTab('settings')} title="IDE Settings">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
            
            <button className="icon-btn" onClick={() => { setActiveTerminalTab('problems'); setBottomPanelCollapsed(false); }} title="Problems Output">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            </button>
          </div>

          <div className="profile-menu-wrap" ref={profileMenuRef}>
            <button className="avatar-btn" onClick={() => { if(!isLoggedIn) setShowLoginModal(true); else setShowProfileMenu(!showProfileMenu); }} title="User Profile">
              <img src="/user_avatar.png" alt="Avatar" className="avatar-img" />
            </button>
            {isLoggedIn && showProfileMenu && (
              <div className="lang-dropdown" style={{right:0, left:'auto', width:'200px', top: 'calc(100% + 12px)'}}>
                <div style={{padding:'10px', fontSize:'12px', color:'var(--accent)', borderBottom:'1px solid var(--border-subtle)', marginBottom:'5px'}}>{userEmail}</div>
                <button className="lang-item" onClick={() => {setShowProfileMenu(false); setShowHistory(true);}}>HISTORY LOG</button>
                <button className="lang-item" style={{color:'var(--danger)'}} onClick={handleLogout}>DISCONNECT</button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* BODY */}
      <div className="ide-body">
        
        {/* ACTIVITY BAR */}
        <div className="activity-bar">
          <button className={`activity-btn ${activeSidebarTab === 'explorer' && sidebarVisible ? 'active' : ''}`} onClick={() => toggleSidebarTab('explorer')} title="Explorer">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-6l-2-2H5a2 2 0 0 0-2 2z"/></svg>
          </button>
          <button className={`activity-btn ${activeSidebarTab === 'search' && sidebarVisible ? 'active' : ''}`} onClick={() => toggleSidebarTab('search')} title="Search in Files">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          </button>
          <button className={`activity-btn ${activeSidebarTab === 'extensions' && sidebarVisible ? 'active' : ''}`} onClick={() => toggleSidebarTab('extensions')} title="Extensions">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
          </button>
          
          <button className={`activity-btn ${activeSidebarTab === 'settings' && sidebarVisible ? 'active' : ''}`} onClick={() => toggleSidebarTab('settings')} title="Settings">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
          
          <div className="activity-spacer" />
          
          <button className={`activity-btn ${aiPanelOpen ? 'active' : ''}`} onClick={() => setAiPanelOpen(!aiPanelOpen)} title="AI Chat Panel">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
          </button>
        </div>

        {/* SIDEBAR PANEL */}
        {sidebarVisible && (
          <aside className="sidebar" style={{ width: `${sidebarWidth}px` }}>
            
            {activeSidebarTab === 'explorer' && (
              <>
                <div className="sidebar-search-wrap">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="sidebar-search-icon"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                  <input className="sidebar-search" type="text" placeholder="FILTER DIRECTORY..." value={sidebarSearch} onChange={e => setSidebarSearch(e.target.value)} />
                </div>

                <div className="sidebar-section" style={{ flex: '1 1 auto', overflowY: 'auto' }}>
                  <div className="sidebar-section-header">
                    <span>LOCAL FILES</span>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <button className="sidebar-icon-btn" onClick={handleCreateNewFile} title="New File">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      </button>
                      <button className="sidebar-icon-btn" onClick={handleFilesUploadClick} title="Upload Files">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 16V4M8 8l4-4 4 4"/><path d="M5 20h14"/></svg>
                      </button>
                      <button className="sidebar-icon-btn" onClick={() => setSidebarVisible(false)} title="Collapse Sidebar">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                      </button>
                    </div>
                  </div>
                  <input ref={fileInputRef} type="file" accept=".py,.java,.cpp,.cc,.c,.h,.txt" multiple className="hidden-file-input" onChange={handleFilesSelected} />
                  <ul className="file-list">
                    {filteredFiles.length === 0 ? (
                      <li style={{ padding: '8px 16px', fontSize: '12px', color: 'var(--text-muted)' }}>No files matched</li>
                    ) : (
                      filteredFiles.map(file => (
                        <li key={file.name} className="file-item-row">
                          <button className={`file-btn ${activeFileName === file.name ? 'active' : ''}`} onClick={() => handleOpenProjectFile(file)}>
                            {getFileIcon(file.name)}
                            <div className="file-info-col">
                              <span className="file-name-text">{file.name}</span>
                              <span className="file-meta-text">{formatModifiedTime(file.updated_at)}</span>
                            </div>
                          </button>
                          <div className="file-action-buttons">
                            <button className="file-action-btn rename" onClick={(e) => handleRenameProjectFile(file.name, e)} title="Rename File">
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                            </button>
                            <button className="file-action-btn delete" onClick={(e) => handleDeleteProjectFile(file.name, e)} title="Delete File">✕</button>
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </div>

                <div className="sidebar-section history-sidebar-section animate-fade-in" style={{ flex: '0 0 auto', borderTop: '1px solid var(--border-subtle)', maxHeight: '250px', overflowY: 'auto' }}>
                  <div className="sidebar-section-header" style={{ marginTop: '10px' }}>
                    <span>RECENTLY OPENED</span>
                  </div>
                  <ul className="file-list history-list-sidebar" style={{ maxHeight: '90px', overflowY: 'auto' }}>
                    {recentOpenedFiles.length === 0 ? (
                      <li style={{ padding: '4px 16px', fontSize: '11px', color: 'var(--text-muted)' }}>No recent files</li>
                    ) : (
                      recentOpenedFiles.map(fileName => {
                        const file = projectFiles.find(f => f.name === fileName);
                        return (
                          <li key={fileName} className="file-item-row">
                            <button 
                              className={`file-btn ${activeFileName === fileName ? 'active' : ''}`}
                              onClick={() => {
                                if (file) {
                                  handleOpenProjectFile(file);
                                } else {
                                  alert(`File "${fileName}" not found in current workspace.`);
                                }
                              }}
                            >
                              {getFileIcon(fileName)}
                              <span className="file-name-text">{fileName}</span>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>

                  <div className="sidebar-section-header" style={{ marginTop: '8px' }}>
                    <span>RECENTLY COMPILED</span>
                  </div>
                  <ul className="file-list history-list-sidebar" style={{ maxHeight: '90px', overflowY: 'auto' }}>
                    {recentCompiledFiles.length === 0 ? (
                      <li style={{ padding: '4px 16px', fontSize: '11px', color: 'var(--text-muted)' }}>No compiled files</li>
                    ) : (
                      recentCompiledFiles.map(fileName => {
                        const file = projectFiles.find(f => f.name === fileName);
                        return (
                          <li key={fileName} className="file-item-row">
                            <button 
                              className={`file-btn ${activeFileName === fileName ? 'active' : ''}`}
                              onClick={() => {
                                if (file) {
                                  handleOpenProjectFile(file);
                                } else {
                                  alert(`File "${fileName}" not found in current workspace.`);
                                }
                              }}
                            >
                              {getFileIcon(fileName)}
                              <span className="file-name-text">{fileName}</span>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              </>
            )}

            {activeSidebarTab === 'search' && (
              <>
                <div className="sidebar-panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Search Content</span>
                  <button className="sidebar-icon-btn" onClick={() => setSidebarVisible(false)} title="Collapse Sidebar">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                  </button>
                </div>
                <div className="sidebar-panel-content">
                  <div className="search-input-wrap">
                    <input className="neon-input" style={{ padding: '8px 12px', fontSize: '13px' }} type="text" placeholder="Search string..." value={fileSearchQuery} onChange={e => handleFileSearch(e.target.value)} />
                  </div>
                  <div className="search-results-list custom-scrollbar">
                    {fileSearchResults.length === 0 ? (
                      <div style={{ color: 'var(--text-muted)', fontSize: '12px' }}>No matches found</div>
                    ) : (
                      fileSearchResults.map((res, i) => (
                        <div key={i} className="search-result-item" onClick={() => {
                          const targetFile = projectFiles.find(f => f.name === res.fileName);
                          if (targetFile) handleOpenProjectFile(targetFile);
                          setTimeout(() => {
                            if (editorRef.current) {
                              editorRef.current.revealLineInCenter(res.lineNumber);
                              editorRef.current.setPosition({ lineNumber: res.lineNumber, column: 1 });
                              editorRef.current.focus();
                            }
                          }, 150);
                        }}>
                          <div className="search-result-file">{res.fileName}:{res.lineNumber}</div>
                          <div className="search-result-line">"{res.text}"</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </>
            )}

            {activeSidebarTab === 'extensions' && (
              <>
                <div className="sidebar-panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Extensions</span>
                  <button className="sidebar-icon-btn" onClick={() => setSidebarVisible(false)} title="Collapse Sidebar">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                  </button>
                </div>
                <div className="sidebar-panel-content">
                  <div className="extension-card">
                    <div className="extension-icon">AI</div>
                    <div className="extension-details">
                      <div className="extension-name">Qwen AI Copilot</div>
                      <div className="extension-desc">Code completions via Ollama.</div>
                    </div>
                    <button className="extension-btn installed">Active</button>
                  </div>
                  <div className="extension-card">
                    <div className="extension-icon">ERR</div>
                    <div className="extension-details">
                      <div className="extension-name">Quantum Linter</div>
                      <div className="extension-desc">Monaco syntax highlighter.</div>
                    </div>
                    <button className="extension-btn installed">Active</button>
                  </div>
                  <div className="extension-card">
                    <div className="extension-icon">GLS</div>
                    <div className="extension-details">
                      <div className="extension-name">Glassmorphism Pro</div>
                      <div className="extension-desc">Premium styling system.</div>
                    </div>
                  <button className={`extension-btn ${installedExtensions.includes('glass') ? 'installed' : ''}`} onClick={() => {
                    if (installedExtensions.includes('glass')) {
                      setInstalledExtensions(installedExtensions.filter(e => e !== 'glass'));
                    } else {
                      setInstalledExtensions([...installedExtensions, 'glass']);
                    }
                  }}>{installedExtensions.includes('glass') ? 'Active' : 'Install'}</button>
                </div>
              </div>
            </>
          )}

          {activeSidebarTab === 'settings' && (
            <>
              <div className="sidebar-panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>IDE Settings</span>
                <button className="sidebar-icon-btn" onClick={() => setSidebarVisible(false)} title="Collapse Sidebar">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                </button>
              </div>
              <div className="sidebar-panel-content animate-fade-in">
                <div className="settings-group">
                  <div className="settings-label">Active Compiler Language</div>
                  <select className="neon-input" style={{ padding: '6px', fontSize: '13px' }} value={language} onChange={e => handleLanguageChange(e.target.value)}>
                    {languageOptions.map(l => (
                      <option key={l.id} value={l.id}>{l.label}</option>
                    ))}
                  </select>
                </div>
                
                <div className="settings-group">
                  <div className="settings-label">Persistent Compiler Cache</div>
                  <label className="checkbox-wrap">
                    <input type="checkbox" checked={true} disabled />
                    <span>Enabled (SQLite DB)</span>
                  </label>
                </div>

                <div className="settings-group">
                  <div className="settings-label">C++ Executable Compiler</div>
                  <input className="neon-input" style={{ padding: '6px', fontSize: '12px' }} type="text" value="g++ (C++17 standard)" readOnly />
                </div>

                <div className="settings-group">
                  <div className="settings-label">Python Interpreter Command</div>
                  <input className="neon-input" style={{ padding: '6px', fontSize: '12px' }} type="text" value="python3" readOnly />
                </div>

                <div className="settings-group">
                  <div className="settings-label">Ollama Chat Model</div>
                  <input className="neon-input" style={{ padding: '6px', fontSize: '12px' }} type="text" value="qwen3.5:latest" readOnly />
                </div>

                <div className="settings-group">
                  <div className="settings-label">Ollama API endpoint</div>
                  <input className="neon-input" style={{ padding: '6px', fontSize: '12px' }} type="text" value="http://127.0.0.1:11434" readOnly />
                </div>

                <div className="settings-divider" style={{ margin: '15px 0', borderTop: '1px solid var(--border-subtle)' }} />
                
                <div className="settings-group">
                  <div className="settings-label" style={{ color: 'var(--accent)', fontWeight: 'bold' }}>WORKSPACE SETTINGS</div>
                </div>

                <div className="settings-group">
                  <div className="settings-label">Workspace Location</div>
                  <input className="neon-input" style={{ padding: '6px', fontSize: '11px', fontFamily: 'monospace' }} type="text" value={workspacePath || 'Browser Local Storage'} readOnly title={workspacePath} />
                </div>

                {isLoggedIn ? (
                  <div className="settings-group" style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                    <button 
                      className="neon-btn" 
                      style={{ flex: 1, padding: '6px 8px', fontSize: '11px' }} 
                      onClick={handleOpenWorkspaceFolder}
                    >
                      OPEN FOLDER
                    </button>
                    <button 
                      className="neon-btn btn-danger" 
                      style={{ flex: 1, padding: '6px 8px', fontSize: '11px', background: 'rgba(239, 68, 68, 0.15)', borderColor: 'rgba(239, 68, 68, 0.4)', color: '#ef4444' }} 
                      onClick={handleClearWorkspace}
                    >
                      CLEAR WORKSPACE
                    </button>
                  </div>
                ) : (
                  <div className="settings-group" style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                    <button 
                      className="neon-btn btn-danger" 
                      style={{ flex: 1, padding: '6px 8px', fontSize: '11px', background: 'rgba(239, 68, 68, 0.15)', borderColor: 'rgba(239, 68, 68, 0.4)', color: '#ef4444' }} 
                      onClick={handleClearLocalFiles}
                    >
                      CLEAR LOCAL FILES
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          </aside>
        )}

        {/* SIDEBAR RESIZER */}
        {sidebarVisible && (
          <div 
            className="resizer-v" 
            onMouseDown={handleSidebarResize} 
            onDoubleClick={() => setSidebarVisible(false)} 
            title="Double click to collapse"
          />
        )}

        {/* EDITOR AREA */}
        <div className="editor-main">
          
          {/* EDITOR TABS */}
          <div className="editor-tabs">
            {openTabs.map(tabName => (
              <div key={tabName} className={`editor-tab ${activeFileName === tabName ? 'active' : ''}`} onClick={() => {
                const targetFile = projectFiles.find(f => f.name === tabName);
                if (targetFile) {
                  handleOpenProjectFile(targetFile);
                } else {
                  setActiveFileName(tabName);
                  const nextLang = detectLanguageFromFileName(tabName) || language;
                  setLanguage(nextLang);
                  setCode(defaultCode[nextLang]);
                }
              }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                <span style={{ fontSize: '12px' }}>{tabName}</span>
                <button className="tab-close-btn" onClick={(e) => handleCloseTab(tabName, e)}>✕</button>
              </div>
            ))}
          </div>

          {/* MONACO EDITOR */}
          <div className="editor-wrap">
            <Editor
              height="100%"
              language={getMonacoLanguage()}
              value={code}
              onChange={handleEditorChange}
              onMount={handleEditorDidMount}
              theme="vs-dark"
              options={{
                fontSize: 15,
                fontFamily: "'JetBrains Mono', monospace",
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                padding: { top: 15 },
                cursorBlinking: 'smooth',
                cursorWidth: 3,
                smoothScrolling: true,
                lineNumbersMinChars: 3,
                glyphMargin: true
              }}
            />
          </div>

          {/* HORIZONTAL RESIZER FOR TERMINAL */}
          {!bottomPanelCollapsed && (
            <div className="resizer-h" onMouseDown={handleBottomPanelResize} />
          )}

          {/* BOTTOM TERMINAL PANEL */}
          <div className={`bottom-panel ${bottomPanelCollapsed ? 'collapsed' : ''}`} style={{ height: bottomPanelCollapsed ? '40px' : `${bottomPanelHeight}px` }}>
            <div className="panel-tabs">
              <button className={`panel-tab ${activeTerminalTab === 'console' ? 'active' : ''}`} onClick={() => {
                setActiveTerminalTab('console');
                setBottomPanelCollapsed(false);
              }}>
                Console & Input
              </button>
              <button className={`panel-tab ${activeTerminalTab === 'debug' ? 'active' : ''}`} onClick={() => {
                setActiveTerminalTab('debug');
                setBottomPanelCollapsed(false);
              }}>
                Debug Console
              </button>
              <button className={`panel-tab ${activeTerminalTab === 'problems' ? 'active' : ''}`} onClick={() => {
                setActiveTerminalTab('problems');
                setBottomPanelCollapsed(false);
              }}>
                Problems {compilationErrorLine ? '(1)' : '(0)'}
              </button>
              
              <div className="panel-tabs-spacer" />
              
              <button className="panel-collapse-btn" onClick={() => setBottomPanelCollapsed(p => !p)}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className={bottomPanelCollapsed ? 'rotated' : ''}><polyline points="18 15 12 9 6 15"/></svg>
              </button>
            </div>
            
            {!bottomPanelCollapsed && (
              <div className="io-container" ref={bottomPanelRef}>
                
                {activeTerminalTab === 'console' && (
                  <>
                    {/* STDIN INPUT */}
                    <div className="io-box" style={{ width: `${inputSplitPercent}%`, flexGrow: 0, flexShrink: 0 }}>
                      <div className="io-header">
                        <span>STDIN (INPUT)</span>
                      </div>
                      <textarea 
                        className="io-textarea" 
                        placeholder="Enter program input here..."
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        spellCheck="false"
                      />
                    </div>
                    
                    {/* SPLIT RESIZER */}
                    <div className="resizer-v" onMouseDown={handleInputOutputResize} />

                    {/* STDOUT OUTPUT */}
                    <div className="io-box" style={{ flex: 1 }}>
                      <div className="io-header">
                        <span>STDOUT (OUTPUT)</span>
                        {error && <span style={{ color: 'var(--neon-red)', fontWeight: 'bold' }}>ERROR</span>}
                      </div>
                      <div className={`io-output-area ${error ? 'error' : output ? 'success' : ''}`}>
                        {isRunning ? (
                          <span className="running-text">AWAITING QUANTUM RESOLUTION...</span>
                        ) : (
                          output || (error ? error : "Ready for execution.")
                        )}
                      </div>
                    </div>
                  </>
                )}

                {activeTerminalTab === 'debug' && (
                  <div className="debug-console-view custom-scrollbar">
                    <table className="debug-detail-table">
                      <tbody>
                        <tr>
                          <td className="debug-lbl">Execution Status</td>
                          <td className="debug-val" style={{ color: debugInfo?.status === 'SUCCESS' ? 'var(--neon-green)' : 'var(--neon-red)' }}>
                            {debugInfo?.status || 'IDLE'}
                          </td>
                        </tr>
                        <tr>
                          <td className="debug-lbl">Resolution Latency</td>
                          <td className="debug-val" style={{ color: 'var(--neon-yellow)' }}>{debugInfo?.latency || 'N/A'}</td>
                        </tr>
                        <tr>
                          <td className="debug-lbl">Target Engine</td>
                          <td className="debug-val" style={{ color: 'var(--neon-cyan)' }}>{debugInfo?.language || 'N/A'}</td>
                        </tr>
                        <tr>
                          <td className="debug-lbl">Persistence Cache</td>
                          <td className="debug-val">{debugInfo?.cached ? 'HIT (SUB-MILLISECOND RES)' : 'MISS (PROCESS COMPILE)'}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                {activeTerminalTab === 'problems' && (
                  <div className="problems-view custom-scrollbar">
                    {compilationErrorLine ? (
                      <div className="problem-row">
                        <span className="problem-icon error">Error</span>
                        <div className="problem-info">
                          <div className="problem-loc">{activeFileName || 'main.cpp'} [Line {compilationErrorLine}, Column {compilationErrorCol || 1}]</div>
                          <div className="problem-msg">{compilationErrorMsg || error}</div>
                        </div>
                        <button className="problem-fix-btn" onClick={() => handleExplainError()}>Fix with AI</button>
                      </div>
                    ) : (
                      <div className="problem-row success">
                        <span className="problem-icon" style={{ background: 'rgba(0, 255, 102, 0.15)' }}>Success</span>
                        <div className="problem-info">
                          <div className="problem-msg" style={{ color: 'var(--neon-green)' }}>No compilation or execution problems detected.</div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

              </div>
            )}
          </div>

          {/* FLOATING AI BUTTON - glows and turns into explain button when there is an error */}
          {compilationErrorLine && (
            <button className="floating-ai-btn animate-pulse-glow" onClick={() => handleExplainError()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
              Explain Error
            </button>
          )}

        </div>

        {/* AI PANEL (RIGHT SIDEBAR) */}
        {aiPanelOpen && (
          <aside className="ai-panel">
            <div className="sidebar-panel-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>AI Assistant (Qwen)</span>
              <button onClick={() => setAiPanelOpen(false)} className="ai-close-btn" title="Close Chat">✕</button>
            </div>
            
            <div className="ai-messages-container custom-scrollbar">
              {aiMessages.map((msg, i) => (
                <div key={i} className={`ai-message ${msg.role}`}>
                  {msg.role === 'bot' && <div style={{ fontSize: '10px', color: 'var(--neon-cyan)', fontWeight: 'bold', marginBottom: '4px' }}>Quantum Bot</div>}
                  {msg.role === 'user' && <div style={{ fontSize: '10px', color: 'var(--neon-magenta)', fontWeight: 'bold', marginBottom: '4px' }}>You</div>}
                  <div style={{ whiteSpace: 'pre-wrap' }}>
                    {msg.content}
                  </div>
                </div>
              ))}
              {aiLoading && (
                <div className="ai-message bot">
                  <span className="running-text">Thinking...</span>
                </div>
              )}
            </div>

            <div className="ai-input-wrap">
              <input 
                className="ai-input" 
                type="text" 
                placeholder="Ask Quantum Bot..." 
                value={aiInput} 
                onChange={e => setAiInput(e.target.value)} 
                onKeyDown={e => e.key === 'Enter' && handleSendAiMessage()}
              />
              <button className="ai-send-btn" onClick={handleSendAiMessage} title="Send Message">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
              </button>
            </div>
          </aside>
        )}

      </div>
    </div>
  );
}

export default App;
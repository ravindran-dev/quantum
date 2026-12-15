import React, { useState, useRef, useEffect } from 'react';

export default function MenuBar({
  onNewFile,
  onOpenFile,
  onSaveFile,
  onCloseCurrentTab,
  onToggleSidebar,
  onToggleConsole,
  onToggleAiPanel,
  onToggleFocusMode,
  onToggleFullscreen,
  onRunCode,
  onDebugCode,
  onOpenShortcuts,
  onOpenAbout,
  onOpenSettings,
  onUndo,
  onRedo,
  onSelectAll,
  onToggleTestCases,
  onRunTestCases,
  onImportTestCases
}) {
  const [activeMenu, setActiveMenu] = useState(null);
  const menuBarRef = useRef(null);

  // Close menus when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (menuBarRef.current && !menuBarRef.current.contains(e.target)) {
        setActiveMenu(null);
      }
    };

    if (activeMenu) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [activeMenu]);

  // Handle opening desktop native folders
  const handleOpenWorkspaceFolder = () => {
    if (window.quantumNative?.openDataFolder) {
      window.quantumNative.openDataFolder();
    }
  };

  const handleOpenLogsFolder = () => {
    if (window.quantumNative?.openLogsFolder) {
      window.quantumNative.openLogsFolder();
    }
  };

  const handleRestartBackend = () => {
    if (window.quantumNative?.restartBackend) {
      window.quantumNative.restartBackend();
    }
  };

  const menus = {
    file: {
      label: 'File',
      items: [
        { label: 'New File', shortcut: 'Ctrl+N', action: onNewFile },
        { label: 'Open File...', shortcut: 'Ctrl+O', action: onOpenFile },
        { label: 'Save', shortcut: 'Ctrl+S', action: onSaveFile },
        { label: 'Close Tab', shortcut: 'Ctrl+W', action: onCloseCurrentTab },
        { type: 'separator' },
        { label: 'Open Workspace Folder', action: handleOpenWorkspaceFolder },
        { label: 'View Application Logs', action: handleOpenLogsFolder },
      ]
    },
    edit: {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: 'Ctrl+Z', action: onUndo },
        { label: 'Redo', shortcut: 'Ctrl+Y', action: onRedo },
        { type: 'separator' },
        { label: 'Cut', shortcut: 'Ctrl+X', action: () => document.execCommand('cut') },
        { label: 'Copy', shortcut: 'Ctrl+C', action: () => document.execCommand('copy') },
        { label: 'Paste', shortcut: 'Ctrl+V', action: () => document.execCommand('paste') },
        { label: 'Select All', shortcut: 'Ctrl+A', action: onSelectAll },
      ]
    },
    view: {
      label: 'View',
      items: [
        { label: 'Toggle File Explorer', shortcut: 'Ctrl+B', action: onToggleSidebar },
        { label: 'Toggle Console', shortcut: 'Ctrl+`', action: onToggleConsole },
        { label: 'Toggle AI Assistant', shortcut: 'Ctrl+Shift+A', action: onToggleAiPanel },
        { type: 'separator' },
        { label: 'Toggle Focus Mode', action: onToggleFocusMode },
        { label: 'Toggle Fullscreen', shortcut: 'F11', action: onToggleFullscreen },
      ]
    },
    run: {
      label: 'Run',
      items: [
        { label: 'Run Code', shortcut: 'Ctrl+Enter', action: onRunCode },
        { label: 'Debug with AI', action: onDebugCode },
        { type: 'separator' },
        { label: 'Toggle Test Cases', shortcut: 'F10', action: onToggleTestCases },
        { label: 'Run All Test Cases', action: onRunTestCases },
        { label: 'Import Test Cases from Markdown…', shortcut: 'Alt+I', action: onImportTestCases },
        { type: 'separator' },
        { label: 'Restart Backend Service', action: handleRestartBackend },
      ]
    },
    help: {
      label: 'Help',
      items: [
        { label: 'Keyboard Shortcuts', shortcut: 'Ctrl+/', action: onOpenShortcuts },
        { label: 'Settings', shortcut: 'Ctrl+,', action: () => onOpenSettings?.('editor') },
        { type: 'separator' },
        { label: 'About QuantumIDE', action: onOpenAbout }
      ]
    }
  };

  const handleMenuClick = (menuKey) => {
    setActiveMenu(activeMenu === menuKey ? null : menuKey);
  };

  const handleMouseEnter = (menuKey) => {
    if (activeMenu !== null) {
      setActiveMenu(menuKey);
    }
  };

  const executeItemAction = (item) => {
    setActiveMenu(null);
    if (item.action) {
      item.action();
    }
  };

  return (
    <nav className="ide-menubar" ref={menuBarRef} aria-label="Application Menu">
      {Object.entries(menus).map(([key, menu]) => {
        const isOpen = activeMenu === key;
        return (
          <div key={key} className={`menubar-item-wrapper ${isOpen ? 'open' : ''}`}>
            <button
              type="button"
              className={`menubar-trigger ${isOpen ? 'active' : ''}`}
              onClick={() => handleMenuClick(key)}
              onMouseEnter={() => handleMouseEnter(key)}
              aria-haspopup="true"
              aria-expanded={isOpen}
            >
              {menu.label}
            </button>

            {isOpen && (
              <div className="menubar-dropdown-menu" role="menu">
                {menu.items.map((item, idx) => {
                  if (item.type === 'separator') {
                    return <div key={`sep-${idx}`} className="menubar-separator" role="separator" />;
                  }
                  return (
                    <button
                      key={item.label}
                      type="button"
                      className="menubar-dropdown-item"
                      onClick={() => executeItemAction(item)}
                      role="menuitem"
                    >
                      <span className="menubar-item-label">{item.label}</span>
                      {item.shortcut && (
                        <kbd className="menubar-item-shortcut">{item.shortcut}</kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

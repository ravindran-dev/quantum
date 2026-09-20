import React, { useState, useRef, useEffect } from 'react';

export default function Sidebar({
  files = [],
  activeFileName,
  openFile,
  onOpenNewFileModal,
  onOpenNewFolderModal,
  onOpenRenameModal,
  uploadFile,
  deleteFile,
  duplicateFile,
  downloadFile,
  refreshFiles,
  folders = [],
  toggleFolder,
  recentFiles = [],
  isLoading = false,
  workspaceError = null,
  onRetry
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMenuFile, setActiveMenuFile] = useState(null);
  const fileInputRef = useRef(null);

  const filteredFiles = files.filter(f => 
    f.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  useEffect(() => {
    const handleGlobalClick = () => setActiveMenuFile(null);
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  const handleMenuClick = (e, fileName) => {
    e.stopPropagation();
    setActiveMenuFile(prev => prev === fileName ? null : fileName);
  };

  const handleUploadClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const onFileInputChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validExtensions = ['.cpp', '.cc', '.c', '.h', '.hpp', '.py', '.java', '.js', '.mjs', '.txt', '.json', '.md'];
    const hasValidExt = validExtensions.some(ext => file.name.toLowerCase().endsWith(ext));

    if (!hasValidExt) {
      const proceed = window.confirm(`"${file.name}" has an uncommon extension for QuantumIDE. Do you still want to import it as text?`);
      if (!proceed) {
        e.target.value = '';
        return;
      }
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === 'string') {
        uploadFile(file.name, content, file.size);
      }
      e.target.value = '';
    };
    reader.onerror = () => {
      alert(`Failed to read file: ${file.name}`);
      e.target.value = '';
    };
    reader.readAsText(file);
  };

  return (
    <aside className="sidebar-card">
      {/* Hidden Native File Input */}
      <input 
        id="sidebar-file-upload-input"
        type="file" 
        ref={fileInputRef} 
        onChange={onFileInputChange} 
        style={{ display: 'none' }} 
        accept=".cpp,.cc,.c,.h,.hpp,.py,.java,.js,.mjs,.txt,.json,.md"
      />

      {/* Sidebar Header */}
      <div className="sidebar-header">
        <div className="sidebar-title-group">
          <span className="sidebar-title">Files</span>
          {files.length > 0 && <span className="sidebar-count">({files.length})</span>}
        </div>
        <div className="sidebar-actions">
          {/* Add File Button */}
          <button 
            className="sidebar-icon-btn" 
            onClick={onOpenNewFileModal} 
            title="Create New File"
            aria-label="Add File"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="12" y1="18" x2="12" y2="12"/>
              <line x1="9" y1="15" x2="15" y2="15"/>
            </svg>
          </button>

          {/* Upload File Button */}
          <button 
            className="sidebar-icon-btn" 
            onClick={handleUploadClick} 
            title="Upload File from Computer"
            aria-label="Upload File"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
          </button>

          {/* New Folder Button */}
          <button 
            className="sidebar-icon-btn" 
            onClick={onOpenNewFolderModal} 
            title="Create New Folder"
            aria-label="Create Folder"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>
              <line x1="12" y1="10" x2="12" y2="16"/>
              <line x1="9" y1="13" x2="15" y2="13"/>
            </svg>
          </button>

          {/* Refresh Files Button */}
          <button 
            className="sidebar-icon-btn" 
            onClick={refreshFiles} 
            title="Sync Workspace with Cloud"
            aria-label="Refresh Files"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
              <path d="M3 3v5h5"/>
              <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>
              <path d="M16 21h5v-5"/>
            </svg>
          </button>
        </div>
      </div>

      {/* Search Bar with Clear Button */}
      <div className="sidebar-search-wrap">
        <div className="sidebar-search-box">
          <svg className="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input 
            type="text" 
            className="sidebar-search-input" 
            placeholder="Search files..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button 
              className="search-clear-btn" 
              onClick={() => setSearchQuery('')}
              title="Clear search"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Folders Section */}
      {folders.length > 0 && (
        <div className="folder-tree-section">
          {folders.map(folder => (
            <div key={folder.name} className="folder-item">
              <div className="folder-row" onClick={() => toggleFolder(folder.name)}>
                <svg className="folder-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points={folder.expanded ? "6 9 12 15 18 9" : "9 18 15 12 9 6"} />
                </svg>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" strokeWidth="2">
                  <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>
                </svg>
                <span className="folder-name">{folder.name}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Files Tree List / Loading / Error / Empty States */}
      <div className="file-tree-container">
        {isLoading ? (
          <div className="sidebar-loading-state">
            <div className="sidebar-spinner" />
            <span>Loading workspace...</span>
          </div>
        ) : workspaceError ? (
          <div className="sidebar-error-state">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2">
              <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
            <p>Workspace unavailable</p>
            {onRetry && (
              <button className="sidebar-retry-btn" onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        ) : filteredFiles.length === 0 ? (
          <div className="file-list-empty">
            {searchQuery ? (
              <span>No files match your search</span>
            ) : (
              <div className="empty-workspace-sidebar">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.4">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                </svg>
                <p>Empty workspace</p>
                <div className="empty-sidebar-btns">
                  <button onClick={onOpenNewFileModal} className="btn-empty-create">+ New File</button>
                </div>
              </div>
            )}
          </div>
        ) : (
          filteredFiles.map(file => {
            const isActive = activeFileName === file.name;
            return (
              <div 
                key={file.name} 
                className={`file-row ${isActive ? 'active' : ''}`}
                onClick={() => openFile(file)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  handleMenuClick(e, file.name);
                }}
              >
                <div className="file-row-left">
                  <svg 
                    className={`file-glyph ${isActive ? 'active-icon' : ''}`} 
                    width="15" 
                    height="15" 
                    viewBox="0 0 24 24" 
                    fill="none" 
                    stroke="currentColor" 
                    strokeWidth="2" 
                    strokeLinecap="round" 
                    strokeLinejoin="round"
                  >
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  <span className="file-row-name" title={file.name}>{file.name}</span>
                </div>

                {/* Three-dots menu button */}
                <div className="file-row-right">
                  <button 
                    className="file-menu-btn" 
                    onClick={(e) => handleMenuClick(e, file.name)}
                    title="File actions"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                      <circle cx="12" cy="5" r="2"/>
                      <circle cx="12" cy="12" r="2"/>
                      <circle cx="12" cy="19" r="2"/>
                    </svg>
                  </button>

                  {activeMenuFile === file.name && (
                    <div className="file-context-menu" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => { setActiveMenuFile(null); openFile(file); }}>
                        Open
                      </button>
                      <button onClick={() => { setActiveMenuFile(null); onOpenRenameModal(file.name); }}>
                        Rename
                      </button>
                      <button onClick={() => { setActiveMenuFile(null); duplicateFile(file.name); }}>
                        Duplicate
                      </button>
                      <button onClick={() => { setActiveMenuFile(null); downloadFile(file); }}>
                        Download
                      </button>
                      <div className="menu-divider" />
                      <button onClick={() => { setActiveMenuFile(null); deleteFile(file.name); }} className="menu-danger">
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Recent Files Section */}
      {recentFiles.length > 0 && (
        <div className="sidebar-recent-section">
          <div className="recent-header">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
            <span>Recent Files</span>
          </div>

          <div className="recent-list">
            {recentFiles.map(fileName => {
              const isMatch = activeFileName === fileName;
              return (
                <div 
                  key={`recent-${fileName}`}
                  className={`recent-item ${isMatch ? 'active' : ''}`}
                  onClick={() => {
                    const target = files.find(f => f.name === fileName);
                    if (target) openFile(target);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  <span title={fileName}>{fileName}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}

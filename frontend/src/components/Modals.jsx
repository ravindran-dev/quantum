import React, { useState, useEffect } from 'react';
import axios from 'axios';

const BACKEND_URL = 'http://localhost:5000';

// 1. Authentication Modal (Sign In / Register)
export function AuthModal({ onClose, onAuthSuccess }) {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const endpoint = isRegister ? `${BACKEND_URL}/api/auth/register` : `${BACKEND_URL}/api/auth/login`;
    const payload = isRegister ? { email, password, name } : { email, password };

    try {
      const res = await axios.post(endpoint, payload);
      if (res.data?.success && res.data.user) {
        onAuthSuccess(res.data.user);
        onClose();
      } else {
        setError(res.data?.message || 'Authentication failed');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Server error. Please verify backend connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{isRegister ? 'Create QuantumIDE Account' : 'Sign in to QuantumIDE'}</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <div className="auth-tab-nav">
          <button 
            type="button" 
            className={!isRegister ? 'active' : ''} 
            onClick={() => { setIsRegister(false); setError(''); }}
          >
            Sign In
          </button>
          <button 
            type="button" 
            className={isRegister ? 'active' : ''} 
            onClick={() => { setIsRegister(true); setError(''); }}
          >
            Register
          </button>
        </div>

        {error && <div className="modal-error-banner">{error}</div>}

        <form onSubmit={handleSubmit} className="modal-body">
          {isRegister && (
            <div className="setting-row-block">
              <label>Display Name</label>
              <input 
                type="text" 
                placeholder="e.g. Jane Doe" 
                value={name} 
                onChange={(e) => setName(e.target.value)} 
                required 
              />
            </div>
          )}
          <div className="setting-row-block">
            <label>Email Address</label>
            <input 
              type="email" 
              placeholder="developer@quantum.ide" 
              value={email} 
              onChange={(e) => setEmail(e.target.value)} 
              required 
            />
          </div>
          <div className="setting-row-block">
            <label>Password</label>
            <input 
              type="password" 
              placeholder="••••••••" 
              value={password} 
              onChange={(e) => setPassword(e.target.value)} 
              required 
              minLength={4}
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="run-btn" disabled={loading}>
              {loading ? 'Processing...' : isRegister ? 'Create Account' : 'Sign In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 2. Change Password Modal
export function ChangePasswordModal({ userEmail, onClose, onSuccess }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }
    if (newPassword.length < 4) {
      setError('Password must be at least 4 characters');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await axios.post(`${BACKEND_URL}/api/auth/change-password`, {
        email: userEmail,
        currentPassword,
        newPassword
      });
      if (res.data?.success) {
        onSuccess('Password updated successfully');
        onClose();
      } else {
        setError(res.data?.message || 'Failed to update password');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Change Password</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        {error && <div className="modal-error-banner">{error}</div>}

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="setting-row-block">
            <label>Current Password</label>
            <input 
              type="password" 
              value={currentPassword} 
              onChange={(e) => setCurrentPassword(e.target.value)} 
              required 
            />
          </div>
          <div className="setting-row-block">
            <label>New Password</label>
            <input 
              type="password" 
              value={newPassword} 
              onChange={(e) => setNewPassword(e.target.value)} 
              required 
              minLength={4}
            />
          </div>
          <div className="setting-row-block">
            <label>Confirm New Password</label>
            <input 
              type="password" 
              value={confirmPassword} 
              onChange={(e) => setConfirmPassword(e.target.value)} 
              required 
              minLength={4}
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="run-btn" disabled={loading}>
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 3. New File Dialog
export function NewFileDialog({ onClose, onCreate, existingFiles = [] }) {
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = fileName.trim();
    if (!trimmed) {
      setError('Filename cannot be blank');
      return;
    }
    if (/[<>:"\/\\|?*\x00-\x1F]/.test(trimmed)) {
      setError('Filename contains illegal characters');
      return;
    }
    if (existingFiles.some(f => f.name.toLowerCase() === trimmed.toLowerCase())) {
      setError('A file with this name already exists in project');
      return;
    }
    onCreate(trimmed);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Create New File</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        {error && <div className="modal-error-banner">{error}</div>}

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="setting-row-block">
            <label>File Name with Extension</label>
            <input 
              type="text" 
              placeholder="e.g. Solution.cpp, script.py, Main.java, app.js" 
              value={fileName} 
              onChange={(e) => { setFileName(e.target.value); setError(''); }} 
              autoFocus 
              required 
            />
          </div>
          <div className="extension-tags">
            <span>Quick extensions:</span>
            <button type="button" onClick={() => setFileName(prev => (prev ? prev.split('.')[0] : 'Solution') + '.cpp')}>.cpp</button>
            <button type="button" onClick={() => setFileName(prev => (prev ? prev.split('.')[0] : 'script') + '.py')}>.py</button>
            <button type="button" onClick={() => setFileName(prev => (prev ? prev.split('.')[0] : 'Main') + '.java')}>.java</button>
            <button type="button" onClick={() => setFileName(prev => (prev ? prev.split('.')[0] : 'app') + '.js')}>.js</button>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="run-btn">Create File</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 4. New Folder Dialog
export function NewFolderDialog({ onClose, onCreate, existingFolders = [] }) {
  const [folderName, setFolderName] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = folderName.trim();
    if (!trimmed) {
      setError('Folder name cannot be blank');
      return;
    }
    if (/[<>:"\/\\|?*\x00-\x1F]/.test(trimmed)) {
      setError('Folder name contains illegal characters');
      return;
    }
    if (existingFolders.some(f => f.name.toLowerCase() === trimmed.toLowerCase())) {
      setError('A folder with this name already exists');
      return;
    }
    onCreate(trimmed);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Create New Folder</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        {error && <div className="modal-error-banner">{error}</div>}

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="setting-row-block">
            <label>Folder Name</label>
            <input 
              type="text" 
              placeholder="e.g. src, tests, include" 
              value={folderName} 
              onChange={(e) => { setFolderName(e.target.value); setError(''); }} 
              autoFocus 
              required 
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="run-btn">Create Folder</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 5. Rename File Dialog
export function RenameFileDialog({ oldName, onClose, onRename, existingFiles = [] }) {
  const [newName, setNewName] = useState(oldName);
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) {
      onClose();
      return;
    }
    if (/[<>:"\/\\|?*\x00-\x1F]/.test(trimmed)) {
      setError('Filename contains illegal characters');
      return;
    }
    if (existingFiles.some(f => f.name.toLowerCase() === trimmed.toLowerCase() && f.name !== oldName)) {
      setError('A file with this name already exists');
      return;
    }
    onRename(oldName, trimmed);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Rename File</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        {error && <div className="modal-error-banner">{error}</div>}

        <form onSubmit={handleSubmit} className="modal-body">
          <div className="setting-row-block">
            <label>New Name</label>
            <input 
              type="text" 
              value={newName} 
              onChange={(e) => { setNewName(e.target.value); setError(''); }} 
              autoFocus 
              required 
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="run-btn">Rename</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 6. Comprehensive History & Code Comparison Center
export function HistoryCenterModal({
  userEmail,
  activeFileName,
  activeCode,
  onClose,
  onRestoreCode,
  showToast
}) {
  const [activeTab, setActiveTab] = useState('snapshots'); // 'snapshots', 'compare', 'imports', 'runs'
  const [history, setHistory] = useState([]);
  const [importHistory, setImportHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  
  // Diff comparison states
  const [selectedSnapshotForDiff, setSelectedSnapshotForDiff] = useState(null);
  const [diffResult, setDiffResult] = useState(null);
  const [diffLoading, setDiffLoading] = useState(false);

  // Load history from backend
  const fetchAllHistory = async () => {
    try {
      setLoading(true);
      const [histRes, impRes] = await Promise.all([
        axios.get(`${BACKEND_URL}/api/history/${encodeURIComponent(userEmail)}`),
        axios.get(`${BACKEND_URL}/api/import-history/${encodeURIComponent(userEmail)}`)
      ]);
      setHistory(histRes.data.history || []);
      setImportHistory(impRes.data.history || []);
    } catch (e) {
      console.error('Failed to load history:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAllHistory();
  }, [userEmail]);

  // Trigger Diff comparison
  const handleCompare = async (snapshot) => {
    setSelectedSnapshotForDiff(snapshot);
    setActiveTab('compare');
    setDiffLoading(true);

    try {
      const res = await axios.post(`${BACKEND_URL}/api/code-compare`, {
        email: userEmail,
        filename: snapshot.filename || activeFileName,
        v1: snapshot.code,
        v2: activeCode,
        v1Label: `Snapshot (${new Date(snapshot.timestamp).toLocaleTimeString()})`,
        v2Label: `Current Active Buffer (${activeFileName})`
      });
      setDiffResult(res.data);
    } catch (e) {
      console.error('Diff error:', e);
    } finally {
      setDiffLoading(false);
    }
  };

  // Restore snapshot to editor
  const handleRestore = (code, input, filename) => {
    onRestoreCode(code, input, filename);
    showToast(`Restored ${filename || 'file'} to workspace editor. Please save to confirm.`);
    onClose();
  };

  // Delete snapshot
  const handleDeleteSnapshot = async (id, e) => {
    e.stopPropagation();
    if (!window.confirm("Delete this history snapshot?")) return;
    try {
      await axios.delete(`${BACKEND_URL}/api/history/${encodeURIComponent(userEmail)}/${id}`);
      setHistory(prev => prev.filter(item => item.id !== id));
      showToast("History entry deleted");
    } catch (err) {
      showToast("Failed to delete entry");
    }
  };

  // Filter history
  const filteredHistory = history.filter(item => {
    const q = searchQuery.toLowerCase();
    return (
      (item.filename && item.filename.toLowerCase().includes(q)) ||
      (item.language && item.language.toLowerCase().includes(q)) ||
      (item.message && item.message.toLowerCase().includes(q)) ||
      (item.code && item.code.toLowerCase().includes(q))
    );
  });

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="history-modal-title">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            <h3>Project History & Code Comparison Center</h3>
          </div>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        {/* Tab Navigation */}
        <div className="settings-tab-nav">
          <button className={activeTab === 'snapshots' ? 'active' : ''} onClick={() => setActiveTab('snapshots')}>
            Code Snapshots ({history.length})
          </button>
          <button className={activeTab === 'compare' ? 'active' : ''} onClick={() => setActiveTab('compare')}>
            Code Diff & Comparison
          </button>
          <button className={activeTab === 'imports' ? 'active' : ''} onClick={() => setActiveTab('imports')}>
            Import History ({importHistory.length})
          </button>
        </div>

        <div className="modal-body history-modal-body">
          {/* TAB 1: CODE SNAPSHOTS */}
          {activeTab === 'snapshots' && (
            <div className="history-snapshots-view">
              <div className="history-search-row">
                <input 
                  type="text" 
                  placeholder="Filter snapshots by filename, language, message..." 
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="history-search-input"
                />
                <button className="btn-secondary" onClick={fetchAllHistory} title="Refresh">
                  ↻ Refresh
                </button>
              </div>

              {loading ? (
                <div className="history-loading-pane">Loading history from database...</div>
              ) : filteredHistory.length === 0 ? (
                <div className="history-empty-pane">
                  <p>No snapshots found.</p>
                  <span>Edits and execution runs will automatically be recorded here.</span>
                </div>
              ) : (
                <div className="snapshots-list">
                  {filteredHistory.map((item) => (
                    <div key={item.id} className="snapshot-card">
                      <div className="snapshot-card-header">
                        <div className="snapshot-meta">
                          <span className={`badge-lang ${item.language}`}>{item.language.toUpperCase()}</span>
                          <span className="snapshot-file">{item.filename || 'active_file'}</span>
                          <span className="snapshot-msg">{item.message}</span>
                          <span className="snapshot-time">{new Date(item.timestamp).toLocaleString()}</span>
                        </div>
                        <div className="snapshot-actions">
                          <button className="btn-sm btn-primary" onClick={() => handleCompare(item)}>
                            Compare Diff
                          </button>
                          <button className="btn-sm btn-success" onClick={() => handleRestore(item.code, item.input, item.filename)}>
                            Restore
                          </button>
                          <button className="btn-sm btn-danger" onClick={(e) => handleDeleteSnapshot(item.id, e)}>
                            ✕
                          </button>
                        </div>
                      </div>
                      <pre className="snapshot-preview-code">
                        {item.code.slice(0, 300)}{item.code.length > 300 ? '...' : ''}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: DIFF COMPARATOR */}
          {activeTab === 'compare' && (
            <div className="history-diff-view">
              {diffLoading ? (
                <div className="history-loading-pane">Calculating line-by-line diff...</div>
              ) : diffResult ? (
                <div className="diff-container">
                  <div className="diff-header-bar">
                    <div className="diff-titles">
                      <span className="v1-tag">{diffResult.v1Label}</span>
                      <span className="diff-vs">vs</span>
                      <span className="v2-tag">{diffResult.v2Label}</span>
                    </div>
                    <div className="diff-stats">
                      <span className="diff-stat-add">+{diffResult.summary.added} added</span>
                      <span className="diff-stat-del">-{diffResult.summary.removed} removed</span>
                      <span className="diff-stat-same">={diffResult.summary.unchanged} unchanged</span>
                      {selectedSnapshotForDiff && (
                        <button 
                          className="run-btn" 
                          onClick={() => handleRestore(selectedSnapshotForDiff.code, selectedSnapshotForDiff.input, selectedSnapshotForDiff.filename)}
                        >
                          Restore This Version
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="diff-table-wrap">
                    <table className="diff-table">
                      <tbody>
                        {diffResult.diff.map((line, idx) => (
                          <tr key={idx} className={`diff-row ${line.type}`}>
                            <td className="diff-num">{line.line1 || ''}</td>
                            <td className="diff-num">{line.line2 || ''}</td>
                            <td className="diff-prefix">{line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}</td>
                            <td className="diff-code"><pre>{line.text}</pre></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="history-empty-pane">
                  <p>No version selected for comparison.</p>
                  <span>Select any snapshot in the "Code Snapshots" tab and click "Compare Diff".</span>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: IMPORT HISTORY */}
          {activeTab === 'imports' && (
            <div className="history-imports-view">
              {importHistory.length === 0 ? (
                <div className="history-empty-pane">
                  <p>No file imports logged yet.</p>
                  <span>Files uploaded using the "Upload File" button will appear here.</span>
                </div>
              ) : (
                <table className="imports-table">
                  <thead>
                    <tr>
                      <th>Filename</th>
                      <th>Import Source</th>
                      <th>Size</th>
                      <th>Status</th>
                      <th>Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importHistory.map(imp => (
                      <tr key={imp.id}>
                        <td className="import-file-cell">{imp.filename}</td>
                        <td>{imp.import_source}</td>
                        <td>{imp.file_size ? `${Math.round(imp.file_size / 1024)} KB` : 'Text File'}</td>
                        <td><span className="badge-pill">{imp.status}</span></td>
                        <td>{new Date(imp.created_at).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// 7. Profile Dropdown Panel
export function ProfileDropdown({
  user,
  onClose,
  onOpenEditProfile,
  onOpenChangePassword,
  onOpenHistory,
  onOpenSettings,
  onOpenShortcuts,
  onOpenHelp,
  onOpenAbout,
  onToggleTheme,
  currentTheme,
  onSignOut,
  onSignIn,
  onOpenAuthPortal
}) {
  const isGuest = !user.email || user.email === 'guest@quantum.ide';

  return (
    <div className="profile-dropdown-menu" onClick={(e) => e.stopPropagation()}>
      {/* User Header */}
      <div className="profile-menu-header">
        <div className="profile-menu-avatar">
          {user.name ? user.name.charAt(0).toUpperCase() : 'D'}
        </div>
        <div className="profile-menu-info">
          <div className="profile-menu-name">{user.name || 'Developer'}</div>
          <div className="profile-menu-email">{user.email || 'guest@quantum.ide'}</div>
          <div className="profile-menu-badge">{isGuest ? 'Guest Account' : 'Authenticated Pro Tier'}</div>
        </div>
      </div>

      <div className="profile-menu-divider" />

      {/* Profile Actions */}
      <div className="profile-menu-items">
        {onOpenAuthPortal && (
          <button className="profile-menu-item menu-featured" onClick={() => { onClose(); onOpenAuthPortal(); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
            <span style={{ fontWeight: 600, color: 'var(--accent-blue)' }}>Account & History Portal</span>
          </button>
        )}

        <button className="profile-menu-item" onClick={() => { onClose(); onOpenHistory(); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span>History & Comparisons</span>
        </button>

        <button className="profile-menu-item" onClick={() => { onClose(); onOpenEditProfile(); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          <span>Edit Profile</span>
        </button>

        {!isGuest && (
          <button className="profile-menu-item" onClick={() => { onClose(); onOpenChangePassword(); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            <span>Change Password</span>
          </button>
        )}

        <button className="profile-menu-item" onClick={() => { onClose(); onOpenSettings('editor'); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
          <span>Preferences</span>
        </button>

        <button className="profile-menu-item" onClick={onToggleTheme}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
          <span>Theme: {currentTheme === 'light' ? 'Light' : 'Dark'}</span>
        </button>

        <button className="profile-menu-item" onClick={() => { onClose(); onOpenShortcuts(); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M8 12h8M6 16h.001M18 16h.001"/></svg>
          <span>Keyboard Shortcuts</span>
        </button>

        <div className="profile-menu-divider" />

        <button className="profile-menu-item" onClick={() => { onClose(); onOpenHelp(); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>
          <span>Help & Documentation</span>
        </button>

        <button className="profile-menu-item" onClick={() => { onClose(); onOpenAbout(); }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
          <span>About QuantumIDE</span>
        </button>

        <div className="profile-menu-divider" />

        {isGuest ? (
          <button className="profile-menu-item menu-primary" onClick={() => { onClose(); onOpenAuthPortal ? onOpenAuthPortal() : onSignIn(); }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
            <span>Sign In / Register</span>
          </button>
        ) : (
          <button className="profile-menu-item menu-danger" onClick={onSignOut}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
            <span>Sign Out</span>
          </button>
        )}
      </div>
    </div>
  );
}

// 8. Edit Profile Modal
export function EditProfileModal({ user, onSave, onClose }) {
  const [name, setName] = useState(user.name || 'Developer');
  const [bio, setBio] = useState(user.bio || 'Competitive programmer & full-stack developer');

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave({ ...user, name, bio });
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Edit Profile</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <form onSubmit={handleSubmit} className="modal-body">
          <div className="setting-row-block">
            <label>Full Name</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="setting-row-block">
            <label>Email Address</label>
            <input type="email" value={user.email} disabled className="input-disabled" />
          </div>
          <div className="setting-row-block">
            <label>Bio</label>
            <textarea value={bio} onChange={(e) => setBio(e.target.value)} rows="3" />
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="run-btn">Save Changes</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// 9. Comprehensive Settings Modal
export function SettingsModal({
  settings,
  onUpdateSettings,
  onClose,
  initialTab = 'editor'
}) {
  const [activeTab, setActiveTab] = useState(initialTab);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>IDE Settings & Preferences</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <div className="settings-tab-nav">
          <button className={activeTab === 'editor' ? 'active' : ''} onClick={() => setActiveTab('editor')}>Editor</button>
          <button className={activeTab === 'compiler' ? 'active' : ''} onClick={() => setActiveTab('compiler')}>Compiler</button>
          <button className={activeTab === 'account' ? 'active' : ''} onClick={() => setActiveTab('account')}>Account</button>
        </div>

        <div className="modal-body">
          {activeTab === 'editor' && (
            <div className="settings-section">
              <div className="setting-row">
                <div>
                  <div className="setting-title">Font Size</div>
                  <div className="setting-desc">Size of the code editor text in pixels</div>
                </div>
                <select 
                  value={settings.fontSize} 
                  onChange={(e) => onUpdateSettings('fontSize', Number(e.target.value))}
                >
                  <option value={12}>12 px</option>
                  <option value={13}>13 px</option>
                  <option value={14}>14 px (Default)</option>
                  <option value={16}>16 px</option>
                  <option value={18}>18 px</option>
                </select>
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-title">Tab Indentation</div>
                  <div className="setting-desc">Number of spaces per indentation level</div>
                </div>
                <select 
                  value={settings.tabSpaces} 
                  onChange={(e) => onUpdateSettings('tabSpaces', Number(e.target.value))}
                >
                  <option value={2}>2 Spaces</option>
                  <option value={4}>4 Spaces (Standard)</option>
                  <option value={8}>8 Spaces</option>
                </select>
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-title">Line Wrapping</div>
                  <div className="setting-desc">Wrap long code lines instead of horizontal scrolling</div>
                </div>
                <input 
                  type="checkbox" 
                  checked={settings.wordWrap === 'on'} 
                  onChange={(e) => onUpdateSettings('wordWrap', e.target.checked ? 'on' : 'off')}
                />
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-title">Minimap</div>
                  <div className="setting-desc">Display code overview minimap on right side</div>
                </div>
                <input 
                  type="checkbox" 
                  checked={settings.minimap} 
                  onChange={(e) => onUpdateSettings('minimap', e.target.checked)}
                />
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-title">Auto-Save</div>
                  <div className="setting-desc">Automatically save workspace files to database</div>
                </div>
                <span className="badge-pill">Active</span>
              </div>
            </div>
          )}

          {activeTab === 'compiler' && (
            <div className="settings-section">
              <div className="setting-row">
                <div>
                  <div className="setting-title">C++ Standard</div>
                  <div className="setting-desc">Standard dialect used by GCC 13</div>
                </div>
                <select 
                  value={settings.cppStandard || 'c++17'} 
                  onChange={(e) => onUpdateSettings('cppStandard', e.target.value)}
                >
                  <option value="c++14">C++14</option>
                  <option value="c++17">C++17 (Recommended)</option>
                  <option value="c++20">C++20</option>
                </select>
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-title">Optimization Level</div>
                  <div className="setting-desc">GCC compiler optimization flags</div>
                </div>
                <select 
                  value={settings.optLevel || '-O0'} 
                  onChange={(e) => onUpdateSettings('optLevel', e.target.value)}
                >
                  <option value="-O0">-O0 (Fastest Compilation)</option>
                  <option value="-O2">-O2 (Balanced)</option>
                  <option value="-O3">-O3 (Maximum Speed)</option>
                </select>
              </div>

              <div className="setting-row">
                <div>
                  <div className="setting-title">Execution Timeout</div>
                  <div className="setting-desc">Maximum execution time before SIGKILL</div>
                </div>
                <span className="setting-value">5000 ms</span>
              </div>
            </div>
          )}

          {activeTab === 'account' && (
            <div className="settings-section">
              <div className="setting-row">
                <div>
                  <div className="setting-title">Persistent Database Storage</div>
                  <div className="setting-desc">Files and snapshots are saved in SQLite database</div>
                </div>
                <span className="badge-pill">Connected</span>
              </div>
              <div className="setting-row">
                <div>
                  <div className="setting-title">Compilers Available</div>
                  <div className="setting-desc">GCC 13, Python 3.11, OpenJDK 17, Node.js</div>
                </div>
                <span className="badge-pill">4 Engines Ready</span>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="run-btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

// 10. Shortcuts Modal
export function ShortcutsModal({ onClose }) {
  const shortcuts = [
    { key: 'Ctrl + Enter', desc: 'Compile & Run active file' },
    { key: 'Ctrl + S', desc: 'Save active file to database' },
    { key: 'Ctrl + Shift + T', desc: 'Reopen last closed tab' },
    { key: 'Ctrl + B', desc: 'Toggle left file explorer' },
    { key: 'F11', desc: 'Toggle fullscreen editor' },
    { key: 'Esc', desc: 'Close any open modal or dropdown' },
    { key: 'Ctrl + /', desc: 'Toggle line comment' },
    { key: 'Alt + Up / Down', desc: 'Move current line up / down' }
  ];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Keyboard Shortcuts</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <div className="shortcuts-list">
            {shortcuts.map(s => (
              <div key={s.key} className="shortcut-row">
                <span className="shortcut-desc">{s.desc}</span>
                <kbd className="shortcut-kbd">{s.key}</kbd>
              </div>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// 11. Help Modal
export function HelpModal({ onClose }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>QuantumIDE Documentation & Guide</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body doc-content">
          <h4>Supported Languages</h4>
          <p>QuantumIDE provides real, isolated compilation and execution for C++ (GCC 13), Python 3.11, Java 17, and JavaScript (Node.js).</p>
          
          <h4>Passing Input (STDIN)</h4>
          <p>Enter any text into the <strong>STDIN (Input)</strong> tab before running. For C++, read with <code>cin</code>. For Python, read with <code>input()</code>. For Node, read from <code>process.stdin</code>.</p>

          <h4>History & Code Versioning</h4>
          <p>Every time you save a file or execute your program, a permanent snapshot is stored in the database. Open the <strong>History Center</strong> from the profile menu to compare code diffs or restore past versions.</p>
        </div>
        <div className="modal-footer">
          <button className="run-btn" onClick={onClose}>Got It</button>
        </div>
      </div>
    </div>
  );
}

// 12. About Modal
export function AboutModal({ onClose }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>About QuantumIDE</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body text-center" style={{ textAlign: 'center', padding: '10px 0' }}>
          <div style={{ fontSize: '24px', fontWeight: 800, marginBottom: '6px' }}>
            Quantum<span style={{ color: 'var(--accent-blue)' }}>IDE</span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '14px' }}>
            Version 2.5.0 (Production Architecture)
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: '1.6' }}>
            A high-performance online IDE featuring isolated compiler workers, SQLite persistence, code comparison diffs, and Monaco Editor.
          </p>
        </div>
        <div className="modal-footer">
          <button className="run-btn" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// 13. Share Modal
export function ShareModal({ shareUrl, isGenerating, onClose, onCopy }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    onCopy(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Share Project</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '12px' }}>
            Anyone with this link can view and run your code with the preserved STDIN input:
          </p>
          {isGenerating ? (
            <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              Generating shareable project URL...
            </div>
          ) : (
            <div className="share-input-row">
              <input type="text" readOnly value={shareUrl} className="share-input" />
              <button className="run-btn" onClick={handleCopy}>
                {copied ? 'Copied!' : 'Copy'}
              </button>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// 14. Debug Diagnostics Modal
export function DebugModal({ diagnosticResult, isLoading, onClose, onRunNow }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Quantum Diagnostic Debugger</h3>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">
          {isLoading ? (
            <div style={{ padding: '30px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '13px' }}>
              Running static analysis and compiler diagnostics (-Wall -Wextra)...
            </div>
          ) : diagnosticResult ? (
            <div>
              <div className={`debug-summary-banner ${diagnosticResult.diagnostics?.length === 0 ? 'clean' : 'has-issues'}`}>
                {diagnosticResult.summary}
              </div>

              {diagnosticResult.diagnostics && diagnosticResult.diagnostics.length > 0 && (
                <div className="diagnostics-list">
                  {diagnosticResult.diagnostics.map((diag, idx) => (
                    <div key={idx} className={`diag-item ${diag.type}`}>
                      <div className="diag-header">
                        <span className="diag-badge">{diag.type.toUpperCase()}</span>
                        {diag.line && <span className="diag-pos">Line {diag.line}{diag.col ? `, Col ${diag.col}` : ''}</span>}
                      </div>
                      <div className="diag-msg">{diag.message}</div>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ marginTop: '14px' }}>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px' }}>
                  Raw Compiler Diagnostic Output:
                </div>
                <pre className="debug-raw-output">{diagnosticResult.raw}</pre>
              </div>
            </div>
          ) : (
            <div>No diagnostic information available.</div>
          )}
        </div>
        <div className="modal-footer">
          <button className="btn-secondary" onClick={onClose}>Close</button>
          <button className="run-btn" onClick={() => { onClose(); onRunNow(); }}>
            Proceed & Execute
          </button>
        </div>
      </div>
    </div>
  );
}

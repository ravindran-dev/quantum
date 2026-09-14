import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { auth } from '../firebase';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword, updateProfile } from 'firebase/auth';

const BACKEND_URL = 'http://localhost:5000';

export default function AuthPage({
  currentUser,
  onLoginSuccess,
  onEnterWorkspace,
  currentTheme,
  onToggleTheme,
  onRestoreCodeToWorkspace
}) {
  const [isRegister, setIsRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // History state for the authenticated or previewed account
  const [historyLogs, setHistoryLogs] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  const activeEmail = currentUser?.email || email || 'developer@quantum.ide';

  // Fetch account history logs from backend (needs ID token)
  const fetchAccountHistory = async (targetEmail) => {
    if (!targetEmail) return;
    try {
      setHistoryLoading(true);
      const user = auth.currentUser;
      const token = user ? await user.getIdToken() : '';
      const res = await axios.get(`${BACKEND_URL}/api/history/${encodeURIComponent(targetEmail)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setHistoryLogs(res.data.history || []);
    } catch (e) {
      console.warn('Failed to fetch history for email:', targetEmail);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (currentUser?.email) {
      fetchAccountHistory(currentUser.email);
    }
  }, [currentUser?.email]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);

    try {
      let userCredential;
      if (isRegister) {
        userCredential = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
        await updateProfile(userCredential.user, { displayName: name.trim() || 'Developer' });
        
        // Optionally save user profile to backend Firestore via an API call here if needed
        const token = await userCredential.user.getIdToken();
        await axios.post(`${BACKEND_URL}/api/auth/profile`, {
          email: userCredential.user.email,
          name: name.trim() || 'Developer',
          bio: bio.trim()
        }, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {});

        setSuccessMsg('Account created successfully! Entering workspace...');
      } else {
        userCredential = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
        setSuccessMsg('Signed in successfully! Entering workspace...');
      }

      const user = {
        uid: userCredential.user.uid,
        email: userCredential.user.email,
        name: userCredential.user.displayName || 'Developer',
        bio: ''
      };

      onLoginSuccess(user);
      fetchAccountHistory(user.email);
      setTimeout(() => {
        onEnterWorkspace();
      }, 800);
    } catch (err) {
      setError(err.message || 'Authentication failed. Please verify credentials.');
    } finally {
      setLoading(false);
    }
  };

  const filteredLogs = historyLogs.filter(item => {
    if (!historySearch) return true;
    const q = historySearch.toLowerCase();
    return (
      (item.filename && item.filename.toLowerCase().includes(q)) ||
      (item.language && item.language.toLowerCase().includes(q)) ||
      (item.message && item.message.toLowerCase().includes(q)) ||
      (item.code && item.code.toLowerCase().includes(q))
    );
  });

  const totalExecutions = historyLogs.filter(h => h.status === 'success' || h.message?.toLowerCase().includes('exec')).length;

  return (
    <div className="auth-page-shell" data-theme={currentTheme}>
      {/* Auth Page Top Navigation */}
      <header className="auth-page-topbar">
        <div className="auth-brand">
          <div className="auth-logo-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          </div>
          <div className="topbar-logo">
            <span className="logo-quantum">Quantum</span><span className="logo-ide">IDE</span>
          </div>
          <span className="auth-brand-badge">Account & History Portal</span>
        </div>

        <div className="auth-topbar-actions">
          <button 
            type="button" 
            className="topbar-icon-btn" 
            onClick={onToggleTheme} 
            title={`Switch to ${currentTheme === 'light' ? 'Dark' : 'Light'} Theme`}
          >
            {currentTheme === 'light' ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4"/>
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
              </svg>
            )}
          </button>

          <button 
            type="button" 
            className="btn-enter-workspace" 
            onClick={onEnterWorkspace}
            title="Go to IDE Editor"
          >
            <span>Open IDE Workspace</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12"/>
              <polyline points="12 5 19 12 12 19"/>
            </svg>
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main className="auth-page-container">
        {/* Left Column: Login / Register Form */}
        <section className="auth-card-section">
          <div className="auth-box">
            {/* If user is already authenticated */}
            {currentUser && currentUser.email && currentUser.email !== 'guest@quantum.ide' ? (
              <div className="current-user-card">
                <div className="user-card-header">
                  <div className="user-avatar-large">
                    {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : 'U'}
                  </div>
                  <div className="user-details">
                    <span className="auth-pill-active">● Active Account</span>
                    <h2 className="user-name-title">{currentUser.name}</h2>
                    <span className="user-email-text">{currentUser.email}</span>
                    {currentUser.bio && <p className="user-bio-text">{currentUser.bio}</p>}
                  </div>
                </div>

                <div className="user-card-actions">
                  <button type="button" className="btn-primary-large" onClick={onEnterWorkspace}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <polygon points="5 3 19 12 5 21 5 3"/>
                    </svg>
                    Continue to IDE Workspace
                  </button>

                  <button 
                    type="button" 
                    className="btn-secondary-large" 
                    onClick={() => {
                      onLoginSuccess({ name: 'Guest Developer', email: 'guest@quantum.ide', bio: 'Guest account' });
                      setHistoryLogs([]);
                    }}
                  >
                    Switch Account / Sign Out
                  </button>
                </div>
              </div>
            ) : null}

            {/* Login / Registration Tabs & Form */}
            <div className="auth-form-wrapper">
              <div className="auth-segmented-nav">
                <button 
                  type="button" 
                  className={!isRegister ? 'active' : ''} 
                  onClick={() => { setIsRegister(false); setError(''); setSuccessMsg(''); }}
                >
                  Sign In
                </button>
                <button 
                  type="button" 
                  className={isRegister ? 'active' : ''} 
                  onClick={() => { setIsRegister(true); setError(''); setSuccessMsg(''); }}
                >
                  Create Account
                </button>
              </div>

              <div className="auth-header-desc">
                <h3>{isRegister ? 'Register Quantum Account' : 'Welcome back to QuantumIDE'}</h3>
                <p>
                  {isRegister 
                    ? 'Create your dedicated profile to persist files, history logs, and diffs in SQLite.'
                    : 'Sign in with your email and password to access your persistent project logs.'}
                </p>
              </div>

              {error && (
                <div className="auth-alert error">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
                  </svg>
                  <span>{error}</span>
                </div>
              )}

              {successMsg && (
                <div className="auth-alert success">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                  <span>{successMsg}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="auth-form">
                {isRegister && (
                  <div className="auth-field">
                    <label>Full Name</label>
                    <div className="auth-input-wrap">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                      </svg>
                      <input 
                        type="text" 
                        placeholder="e.g. Ravindran" 
                        value={name} 
                        onChange={(e) => setName(e.target.value)} 
                        required 
                      />
                    </div>
                  </div>
                )}

                <div className="auth-field">
                  <label>Email Address</label>
                  <div className="auth-input-wrap">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>
                    </svg>
                    <input 
                      type="email" 
                      placeholder="developer@quantum.ide" 
                      value={email} 
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (!isRegister && e.target.value.includes('@')) {
                          fetchAccountHistory(e.target.value.trim().toLowerCase());
                        }
                      }} 
                      required 
                    />
                  </div>
                </div>

                <div className="auth-field">
                  <label>Password</label>
                  <div className="auth-input-wrap">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                    </svg>
                    <input 
                      type={showPassword ? 'text' : 'password'} 
                      placeholder="Enter secure password" 
                      value={password} 
                      onChange={(e) => setPassword(e.target.value)} 
                      required 
                      minLength={4}
                    />
                    <button 
                      type="button" 
                      className="password-toggle-btn" 
                      onClick={() => setShowPassword(!showPassword)}
                      tabIndex={-1}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {isRegister && (
                  <div className="auth-field">
                    <label>Bio / Developer Title (Optional)</label>
                    <div className="auth-input-wrap">
                      <input 
                        type="text" 
                        placeholder="e.g. Competitive Programmer, Full-Stack Dev" 
                        value={bio} 
                        onChange={(e) => setBio(e.target.value)} 
                      />
                    </div>
                  </div>
                )}

                <button type="submit" className="btn-auth-submit" disabled={loading}>
                  {loading ? 'Authenticating...' : isRegister ? 'Create Account & Enter' : 'Sign In to Account'}
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* Right Column: Account's Dedicated History Logs & Activity */}
        <section className="auth-history-section">
          <div className="history-portal-card">
            <div className="history-portal-header">
              <div className="history-portal-titles">
                <div className="history-portal-icon">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
                  </svg>
                </div>
                <div>
                  <h3 className="history-portal-title">Account History & Execution Logs</h3>
                  <span className="history-portal-sub">
                    SQLite Persistent Storage for: <strong>{activeEmail}</strong>
                  </span>
                </div>
              </div>

              <button 
                type="button" 
                className="btn-refresh-history" 
                onClick={() => fetchAccountHistory(activeEmail)}
                title="Reload history logs from database"
              >
                ↻ Refresh
              </button>
            </div>

            {/* Quick Metrics */}
            <div className="history-stats-grid">
              <div className="history-stat-box">
                <span className="stat-num">{historyLogs.length}</span>
                <span className="stat-label">Snapshots</span>
              </div>
              <div className="history-stat-box">
                <span className="stat-num">{totalExecutions}</span>
                <span className="stat-label">Executions</span>
              </div>
              <div className="history-stat-box">
                <span className="stat-num">4</span>
                <span className="stat-label">Languages</span>
              </div>
            </div>

            {/* Search Filter */}
            <div className="history-filter-bar">
              <input 
                type="text" 
                placeholder="Search history by file, code, or status..." 
                value={historySearch} 
                onChange={(e) => setHistorySearch(e.target.value)}
                className="history-filter-input"
              />
            </div>

            {/* Logs List */}
            <div className="history-logs-feed">
              {historyLoading ? (
                <div className="history-feed-empty">Loading history logs from SQLite database...</div>
              ) : filteredLogs.length === 0 ? (
                <div className="history-feed-empty">
                  <p>No history logs recorded for this account yet.</p>
                  <span>Edits, saves, and compiler executions will appear here in real time.</span>
                </div>
              ) : (
                filteredLogs.map((log) => (
                  <div key={log.id} className="history-log-row">
                    <div className="history-log-main">
                      <div className="log-badge-line">
                        <span className={`badge-lang ${log.language}`}>{log.language.toUpperCase()}</span>
                        <span className="log-filename">{log.filename || 'active_file'}</span>
                        <span className="log-message">{log.message}</span>
                        <span className="log-time">{new Date(log.timestamp).toLocaleString()}</span>
                      </div>
                      <pre className="log-code-snippet">
                        {log.code ? log.code.slice(0, 180) + (log.code.length > 180 ? '...' : '') : ''}
                      </pre>
                    </div>

                    <div className="history-log-actions">
                      <button 
                        type="button" 
                        className="btn-log-restore"
                        onClick={() => {
                          onRestoreCodeToWorkspace(log.code, log.input, log.filename);
                          onEnterWorkspace();
                        }}
                        title="Restore this version into editor"
                      >
                        Restore
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

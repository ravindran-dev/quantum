import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { auth } from '../firebase';
import { 
  createUserWithEmailAndPassword, 
  signInWithEmailAndPassword, 
  updateProfile,
  sendPasswordResetEmail
} from 'firebase/auth';
import { getBackendUrl } from '../utils/apiConfig';
import './AuthPage.css';

const BACKEND_URL = getBackendUrl();

export default function AuthPage({
  currentUser,
  onLoginSuccess,
  onEnterWorkspace,
  onContinueAsGuest,
  currentTheme = 'dark',
  onToggleTheme,
  onRestoreCodeToWorkspace
}) {
  const [activeTab, setActiveTab] = useState('signin'); // 'signin' | 'register'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  
  // States for flow, alerts, & loading
  const [error, setError] = useState('');
  const [errorSub, setErrorSub] = useState('');
  const [errorAction, setErrorAction] = useState(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [isForgotPassword, setIsForgotPassword] = useState(false);
  const [resetLoading, setResetLoading] = useState(false);

  // History state for SQLite persistent logs
  const [historyLogs, setHistoryLogs] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Active email to show in SQLite persistent storage badge
  const isAuthenticated = currentUser?.email && currentUser.email !== 'guest@quantum.ide';
  const displayEmail = isAuthenticated 
    ? currentUser.email 
    : 'guest@quantum.ide';

  // Error parser converting Firebase codes into concise integrated alerts
  const parseFirebaseAuthError = (err, isRegisterMode) => {
    const code = err?.code || '';
    if (code === 'auth/invalid-credential' || code === 'auth/user-not-found' || code === 'auth/wrong-password') {
      return {
        message: 'Firebase: Error (auth/invalid-credential).',
        sub: !isRegisterMode 
          ? 'Invalid email or password. If this email is not registered yet, click below to create it:' 
          : 'Account authentication failed.',
        actionText: !isRegisterMode ? 'Create this account now' : null,
        targetTab: 'register'
      };
    }
    if (code === 'auth/email-already-in-use') {
      return {
        message: 'Firebase: Error (auth/email-already-in-use).',
        sub: 'An account with this email already exists.',
        actionText: 'Switch to Sign In',
        targetTab: 'signin'
      };
    }
    if (code === 'auth/weak-password') {
      return {
        message: 'Firebase: Error (auth/weak-password).',
        sub: 'Password must be at least 6 characters long.',
        actionText: null,
        targetTab: null
      };
    }
    if (code === 'auth/invalid-email') {
      return {
        message: 'Firebase: Error (auth/invalid-email).',
        sub: 'Please provide a valid email format.',
        actionText: null,
        targetTab: null
      };
    }
    if (code === 'auth/too-many-requests') {
      return {
        message: 'Firebase: Error (auth/too-many-requests).',
        sub: 'Access temporarily disabled due to too many failed attempts.',
        actionText: null,
        targetTab: null
      };
    }
    if (code === 'auth/network-request-failed') {
      return {
        message: 'Firebase: Error (auth/network-request-failed).',
        sub: 'Network connection error. Check your connectivity.',
        actionText: null,
        targetTab: null
      };
    }
    return {
      message: err?.message ? err.message : 'Firebase: Error (auth/operation-failed).',
      sub: null,
      actionText: null,
      targetTab: null
    };
  };

  // Fetch account history logs from SQLite backend
  const fetchAccountHistory = async (targetEmail, isManualRefresh = false) => {
    if (isManualRefresh) setIsRefreshing(true);
    else setHistoryLoading(true);

    try {
      const user = auth.currentUser;
      const token = user ? await user.getIdToken() : '';
      const res = await axios.get(`${BACKEND_URL}/api/history/default`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      setHistoryLogs(res.data?.history || []);
    } catch (e) {
      // Backend may be offline or guest user without prior history
      console.warn('History fetch notice:', e.message);
    } finally {
      setHistoryLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchAccountHistory(displayEmail);
  }, [currentUser?.email]);

  // Handle Form Submission (Sign In or Create Account)
  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setErrorSub('');
    setErrorAction(null);
    setSuccessMsg('');

    if (activeTab === 'register') {
      if (password !== confirmPassword) {
        setError('Validation: Passwords do not match.');
        setErrorSub('Please ensure both passwords are identical.');
        return;
      }
      if (password.length < 6) {
        setError('Firebase: Error (auth/weak-password).');
        setErrorSub('Password must contain at least 6 characters.');
        return;
      }
    }

    setLoading(true);

    try {
      let userCredential;
      if (activeTab === 'register') {
        userCredential = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
        await updateProfile(userCredential.user, { displayName: name.trim() || 'Developer' });
        
        // Save profile in SQLite backend
        try {
          const token = await userCredential.user.getIdToken();
          await axios.post(`${BACKEND_URL}/api/auth/profile`, {
            email: userCredential.user.email,
            name: name.trim() || 'Developer',
            bio: 'QuantumIDE Developer'
          }, { headers: { Authorization: `Bearer ${token}` } });
        } catch (_) {}

        setSuccessMsg('Account created successfully! Entering workspace...');
      } else {
        userCredential = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
        setSuccessMsg('Signed in successfully! Entering workspace...');
      }

      const authedUser = {
        uid: userCredential.user.uid,
        email: userCredential.user.email,
        name: userCredential.user.displayName || name.trim() || 'Developer',
        bio: ''
      };

      onLoginSuccess(authedUser);
      fetchAccountHistory(authedUser.email);
      setTimeout(() => {
        onEnterWorkspace();
      }, 600);
    } catch (err) {
      const parsed = parseFirebaseAuthError(err, activeTab === 'register');
      setError(parsed.message);
      setErrorSub(parsed.sub);
      setErrorAction(parsed);
    } finally {
      setLoading(false);
    }
  };

  // Handle Password Reset
  const handlePasswordReset = async (e) => {
    e.preventDefault();
    if (!email.trim()) {
      setError('Please enter your email address to reset password.');
      setErrorSub(null);
      return;
    }
    setError('');
    setErrorSub('');
    setSuccessMsg('');
    setResetLoading(true);

    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
      setSuccessMsg(`Password reset link dispatched to ${email.trim()}! Please check your inbox.`);
      setTimeout(() => {
        setIsForgotPassword(false);
      }, 3000);
    } catch (err) {
      const parsed = parseFirebaseAuthError(err, false);
      setError(parsed.message);
      setErrorSub(parsed.sub);
    } finally {
      setResetLoading(false);
    }
  };

  // Filter history logs
  const filteredLogs = historyLogs.filter(item => {
    if (!historySearch.trim()) return true;
    const q = historySearch.toLowerCase();
    return (
      (item.filename && item.filename.toLowerCase().includes(q)) ||
      (item.language && item.language.toLowerCase().includes(q)) ||
      (item.message && item.message.toLowerCase().includes(q)) ||
      (item.code && item.code.toLowerCase().includes(q))
    );
  });

  const totalExecutions = historyLogs.filter(h => h.status === 'success' || (h.message && h.message.toLowerCase().includes('exec'))).length;
  const uniqueLanguagesCount = Math.max(4, new Set(historyLogs.map(l => l.language).filter(Boolean)).size);

  return (
    <div className="auth-page-shell" data-theme={currentTheme}>
      {/* Top Navigation */}
      <header className="auth-page-topbar">
        <div className="auth-brand">
          <div className="auth-logo-svg">
            <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
              <defs>
                <linearGradient id="quantum-top-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#0284c7" />
                </linearGradient>
              </defs>
              <path d="M16 2L3 8.5L16 15L29 8.5L16 2Z" fill="url(#quantum-top-grad)" stroke="#38bdf8" strokeWidth="1.2" strokeLinejoin="round"/>
              <path d="M3 14.5L16 21L29 14.5" stroke="#0ea5e9" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M3 20.5L16 27L29 20.5" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <div className="auth-brand-wordmark">
            <span>Quantum</span><span className="ide-highlight">IDE</span>
          </div>
          <span className="auth-brand-badge">Account & History Portal</span>
        </div>

        <div className="auth-topbar-actions">
          <button 
            type="button" 
            className="auth-theme-btn" 
            onClick={onToggleTheme} 
            title={`Switch to ${currentTheme === 'light' ? 'Dark' : 'Light'} Theme`}
            aria-label="Toggle theme"
          >
            {currentTheme === 'light' ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4"/>
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
              </svg>
            )}
          </button>

          {isAuthenticated ? (
            <button 
              type="button" 
              className="btn-enter-workspace-modern" 
              onClick={onEnterWorkspace}
              title="Return to IDE Workspace"
            >
              <span>Open IDE Workspace</span>
              <span aria-hidden="true">→</span>
            </button>
          ) : (
            <button 
              type="button" 
              className="btn-enter-workspace-modern guest-topbar-btn" 
              onClick={onContinueAsGuest || onEnterWorkspace}
              title="Continue to IDE as Guest"
            >
              <span>Continue as Guest</span>
              <span aria-hidden="true">→</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Two-Column Container */}
      <main className="auth-page-container">
        {/* Left Column: Authentication Card */}
        <section className="auth-card-section" aria-label="Authentication Card">
          <div className="auth-card">
            
            {/* If user is actively authenticated */}
            {isAuthenticated && (
              <div className="auth-logged-in-banner">
                <div className="auth-user-avatar">
                  {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : 'U'}
                </div>
                <div className="auth-user-info-text">
                  <span className="auth-user-active-tag">● Active Session</span>
                  <span className="auth-user-name">{currentUser.name || 'Developer'}</span>
                  <span className="auth-user-email">{currentUser.email}</span>
                </div>
                <button 
                  type="button" 
                  className="auth-link-forgot"
                  onClick={() => {
                    onLoginSuccess({ name: 'Guest Developer', email: 'guest@quantum.ide', bio: '' });
                    setHistoryLogs([]);
                  }}
                  title="Sign out of current account"
                >
                  Sign Out
                </button>
              </div>
            )}

            {/* Segmented Navigation Tabs */}
            {!isForgotPassword && (
              <nav className="auth-tabs-nav" aria-label="Sign In or Register Tabs">
                <button 
                  type="button" 
                  className={`auth-tab-item ${activeTab === 'signin' ? 'active' : ''}`}
                  onClick={() => { setActiveTab('signin'); setError(''); setErrorSub(''); setSuccessMsg(''); }}
                >
                  Sign In
                </button>
                <button 
                  type="button" 
                  className={`auth-tab-item ${activeTab === 'register' ? 'active' : ''}`}
                  onClick={() => { setActiveTab('register'); setError(''); setErrorSub(''); setSuccessMsg(''); }}
                >
                  Create Account
                </button>
              </nav>
            )}

            {/* Header Description */}
            <div className="auth-box-header">
              <h1 className="auth-box-title">
                {isForgotPassword 
                  ? 'Reset your password' 
                  : activeTab === 'signin' 
                    ? 'Welcome back to QuantumIDE' 
                    : 'Create your QuantumIDE account'}
              </h1>
              <p className="auth-box-sub">
                {isForgotPassword
                  ? 'Enter your registered email and we will dispatch a password recovery link.'
                  : activeTab === 'signin'
                    ? 'Sign in with your email and password to access your persistent project logs.'
                    : 'Register with your email to persist your snapshots, diffs, and compiler executions.'}
              </p>
            </div>

            {/* Compact Integrated Error State */}
            {error && (
              <div className="auth-alert-compact error" role="alert">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="12" y1="8" x2="12" y2="12"/>
                  <line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
                <div className="auth-alert-content">
                  <span>{error}</span>
                  {errorSub && <span style={{ opacity: 0.85, fontSize: '11.5px' }}>{errorSub}</span>}
                  {errorAction?.actionText && (
                    <button 
                      type="button" 
                      className="auth-alert-action"
                      onClick={() => {
                        setActiveTab(errorAction.targetTab);
                        if (password && !confirmPassword) {
                          setConfirmPassword(password);
                        }
                        setError('');
                        setErrorSub('');
                        setErrorAction(null);
                      }}
                    >
                      {errorAction.actionText} →
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Success Alert */}
            {successMsg && (
              <div className="auth-alert-compact success" role="status">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="20 6 9 17 4 12"/>
                </svg>
                <span>{successMsg}</span>
              </div>
            )}

            {/* Forgot Password Flow */}
            {isForgotPassword ? (
              <form onSubmit={handlePasswordReset} className="auth-reset-panel">
                <div className="auth-input-group">
                  <label htmlFor="reset-email" className="auth-input-label">Email Address</label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
                        <polyline points="22,6 12,13 2,6"/>
                      </svg>
                    </span>
                    <input 
                      id="reset-email"
                      type="email" 
                      placeholder="developer@quantum.ide" 
                      value={email} 
                      onChange={(e) => setEmail(e.target.value)} 
                      required 
                      className="auth-input-clean"
                    />
                  </div>
                </div>

                <button 
                  type="submit" 
                  className="auth-primary-btn"
                  disabled={resetLoading}
                >
                  {resetLoading ? 'Sending Link...' : 'Send Password Reset Link'}
                </button>

                <div className="auth-reset-actions">
                  <button 
                    type="button" 
                    className="auth-btn-back"
                    onClick={() => { setIsForgotPassword(false); setError(''); setErrorSub(''); setSuccessMsg(''); }}
                  >
                    ← Back to Sign In
                  </button>
                </div>
              </form>
            ) : (
              /* Regular Auth Form (Sign In / Register) */
              <form onSubmit={handleSubmit} className="auth-inputs-form">
                
                {/* Full Name (for Register) */}
                {activeTab === 'register' && (
                  <div className="auth-input-group">
                    <label htmlFor="auth-name" className="auth-input-label">Full Name</label>
                    <div className="auth-input-wrapper">
                      <span className="auth-input-icon">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>
                        </svg>
                      </span>
                      <input 
                        id="auth-name"
                        type="text" 
                        placeholder="e.g. Ravindran" 
                        value={name} 
                        onChange={(e) => setName(e.target.value)} 
                        required 
                        className="auth-input-clean"
                      />
                    </div>
                  </div>
                )}

                {/* Email Field */}
                <div className="auth-input-group">
                  <label htmlFor="auth-email" className="auth-input-label">Email Address</label>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
                        <polyline points="22,6 12,13 2,6"/>
                      </svg>
                    </span>
                    <input 
                      id="auth-email"
                      type="email" 
                      placeholder="developer@quantum.ide" 
                      value={email} 
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (activeTab === 'signin' && e.target.value.includes('@')) {
                          fetchAccountHistory(e.target.value.trim().toLowerCase());
                        }
                      }} 
                      required 
                      className="auth-input-clean"
                    />
                  </div>
                </div>

                {/* Password Field */}
                <div className="auth-input-group">
                  <div className="auth-label-row">
                    <label htmlFor="auth-password" className="auth-input-label">Password</label>
                    {activeTab === 'signin' && (
                      <button 
                        type="button" 
                        className="auth-link-forgot"
                        onClick={() => { setIsForgotPassword(true); setError(''); setErrorSub(''); setSuccessMsg(''); }}
                      >
                        Forgot Password?
                      </button>
                    )}
                  </div>
                  <div className="auth-input-wrapper">
                    <span className="auth-input-icon">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                        <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                      </svg>
                    </span>
                    <input 
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'} 
                      placeholder="••••••••" 
                      value={password} 
                      onChange={(e) => setPassword(e.target.value)} 
                      required 
                      minLength={4}
                      className="auth-input-clean"
                    />
                    <button 
                      type="button" 
                      className="auth-input-toggle-btn"
                      onClick={() => setShowPassword(!showPassword)}
                      tabIndex={-1}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {/* Confirm Password (for Register) */}
                {activeTab === 'register' && (
                  <div className="auth-input-group">
                    <label htmlFor="auth-confirm-password" className="auth-input-label">Confirm Password</label>
                    <div className="auth-input-wrapper">
                      <span className="auth-input-icon">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
                          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                        </svg>
                      </span>
                      <input 
                        id="auth-confirm-password"
                        type={showConfirmPassword ? 'text' : 'password'} 
                        placeholder="••••••••" 
                        value={confirmPassword} 
                        onChange={(e) => setConfirmPassword(e.target.value)} 
                        required 
                        minLength={4}
                        className="auth-input-clean"
                      />
                      <button 
                        type="button" 
                        className="auth-input-toggle-btn"
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        tabIndex={-1}
                        aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                      >
                        {showConfirmPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Submit Primary Button */}
                <button 
                  type="submit" 
                  className="auth-primary-btn" 
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ animation: 'authSpin 0.75s linear infinite' }}>
                        <circle cx="12" cy="12" r="10" strokeDasharray="32" strokeDashoffset="12"/>
                      </svg>
                      <span>Authenticating...</span>
                    </>
                  ) : activeTab === 'register' ? (
                    'Create Account'
                  ) : (
                    'Sign In to Account'
                  )}
                </button>
              </form>
            )}

            {/* Guest Developer Option */}
            {!isAuthenticated && (
              <div className="auth-guest-section">
                <div className="auth-divider-clean">
                  <span>OR</span>
                </div>
                <button
                  type="button"
                  className="auth-guest-btn"
                  onClick={onContinueAsGuest || onEnterWorkspace}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                  <span>Continue as Guest Developer</span>
                  <span className="guest-arrow" aria-hidden="true">→</span>
                </button>
              </div>
            )}

          </div>
        </section>

        {/* Right Column: Account History & Execution Logs Panel */}
        <section className="auth-history-section" aria-label="Account History and Execution Logs">
          <div className="history-portal-card">
            
            {/* Header with Title & Refresh */}
            <header className="history-portal-header">
              <div className="history-header-left">
                <div className="history-clock-badge">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10"/>
                    <polyline points="12 6 12 12 16 14"/>
                  </svg>
                </div>
                <div className="history-titles-wrap">
                  <h3>Account History & Execution Logs</h3>
                  <div className="history-sub-line">
                    <span>SQLite Persistent Storage:</span>
                    <span className="history-user-pill">{isAuthenticated ? currentUser.email : 'Guest / Not Signed In'}</span>
                  </div>
                </div>
              </div>

              <button 
                type="button" 
                className={`btn-refresh-logs ${isRefreshing ? 'loading' : ''}`}
                onClick={() => fetchAccountHistory(displayEmail, true)}
                title="Reload history logs from SQLite database"
                disabled={isRefreshing}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/>
                </svg>
                <span>Refresh</span>
              </button>
            </header>

            {/* Statistics Cards Grid */}
            <div className="history-stats-row">
              <div className="history-stat-card">
                <span className="stat-number-val">{historyLogs.length}</span>
                <span className="stat-title-label">Snapshots</span>
              </div>
              <div className="history-stat-card">
                <span className="stat-number-val">{totalExecutions}</span>
                <span className="stat-title-label">Executions</span>
              </div>
              <div className="history-stat-card">
                <span className="stat-number-val">{uniqueLanguagesCount}</span>
                <span className="stat-title-label">Languages</span>
              </div>
            </div>

            {/* Search Filter Bar */}
            <div className="history-search-row">
              <input 
                type="text" 
                placeholder="Search history by file, code, or status..." 
                value={historySearch} 
                onChange={(e) => setHistorySearch(e.target.value)}
                className="history-search-input"
                aria-label="Search history"
              />
              <span className="history-search-icon">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8"/>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
              </span>
            </div>

            {/* Content Feed or Empty State */}
            {historyLoading ? (
              <div className="history-empty-view">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" style={{ animation: 'authSpin 0.8s linear infinite', marginBottom: '14px' }}>
                  <circle cx="12" cy="12" r="10" strokeDasharray="32" strokeDashoffset="12"/>
                </svg>
                <p className="history-empty-header">Accessing SQLite database...</p>
                <p className="history-empty-subtext">Loading persistent snapshots and execution logs.</p>
              </div>
            ) : filteredLogs.length === 0 ? (
              /* Center Empty State with Cybernetic Microchip & Ambient Star */
              <div className="history-empty-view">
                <svg className="history-microchip-svg" viewBox="0 0 200 200" fill="none">
                  <defs>
                    <linearGradient id="chipGlowGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#00e5ff" stopOpacity="0.8"/>
                      <stop offset="100%" stopColor="#0284c7" stopOpacity="0.4"/>
                    </linearGradient>
                    <linearGradient id="chipBodyGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#091322"/>
                      <stop offset="100%" stopColor="#040810"/>
                    </linearGradient>
                    <filter id="neonBlur" x="-30%" y="-30%" width="160%" height="160%">
                      <feGaussianBlur stdDeviation="3.5" result="coloredBlur"/>
                      <feMerge>
                        <feMergeNode in="coloredBlur"/>
                        <feMergeNode in="SourceGraphic"/>
                      </feMerge>
                    </filter>
                  </defs>

                  {/* Left Circuit Pins */}
                  <line x1="30" y1="75" x2="62" y2="75" stroke="#00b4d8" strokeWidth="2" opacity="0.6"/>
                  <rect x="22" y="72" width="8" height="6" rx="1.5" fill="#00e5ff" opacity="0.85"/>

                  <line x1="20" y1="90" x2="62" y2="90" stroke="#0ea5e9" strokeWidth="2.5" opacity="0.8"/>
                  <rect x="12" y="87" width="8" height="6" rx="1.5" fill="#38bdf8"/>

                  <line x1="25" y1="105" x2="62" y2="105" stroke="#00e5ff" strokeWidth="2.5" opacity="0.9" filter="url(#neonBlur)"/>
                  <rect x="15" y="102" width="10" height="6" rx="1.5" fill="#00e5ff"/>

                  <line x1="20" y1="120" x2="62" y2="120" stroke="#0ea5e9" strokeWidth="2.5" opacity="0.8"/>
                  <rect x="12" y="117" width="8" height="6" rx="1.5" fill="#38bdf8"/>

                  <line x1="30" y1="135" x2="62" y2="135" stroke="#00b4d8" strokeWidth="2" opacity="0.6"/>
                  <rect x="22" y="132" width="8" height="6" rx="1.5" fill="#00e5ff" opacity="0.85"/>

                  {/* Right Circuit Pins */}
                  <line x1="138" y1="75" x2="170" y2="75" stroke="#00b4d8" strokeWidth="2" opacity="0.6"/>
                  <rect x="170" y="72" width="8" height="6" rx="1.5" fill="#00e5ff" opacity="0.85"/>

                  <line x1="138" y1="90" x2="180" y2="90" stroke="#0ea5e9" strokeWidth="2.5" opacity="0.8"/>
                  <rect x="180" y="87" width="8" height="6" rx="1.5" fill="#38bdf8"/>

                  <line x1="138" y1="105" x2="185" y2="105" stroke="#00e5ff" strokeWidth="2.5" opacity="0.9" filter="url(#neonBlur)"/>
                  <rect x="175" y="102" width="10" height="6" rx="1.5" fill="#00e5ff"/>

                  <line x1="138" y1="120" x2="180" y2="120" stroke="#0ea5e9" strokeWidth="2.5" opacity="0.8"/>
                  <rect x="180" y="117" width="8" height="6" rx="1.5" fill="#38bdf8"/>

                  <line x1="138" y1="135" x2="170" y2="135" stroke="#00b4d8" strokeWidth="2" opacity="0.6"/>
                  <rect x="170" y="132" width="8" height="6" rx="1.5" fill="#00e5ff" opacity="0.85"/>

                  {/* Top Pins */}
                  <line x1="80" y1="35" x2="80" y2="62" stroke="#0ea5e9" strokeWidth="2" opacity="0.7"/>
                  <circle cx="80" cy="32" r="3" fill="#38bdf8"/>

                  <line x1="100" y1="25" x2="100" y2="62" stroke="#00e5ff" strokeWidth="2.5" opacity="0.9" filter="url(#neonBlur)"/>
                  <circle cx="100" cy="22" r="3.5" fill="#00e5ff"/>

                  <line x1="120" y1="35" x2="120" y2="62" stroke="#0ea5e9" strokeWidth="2" opacity="0.7"/>
                  <circle cx="120" cy="32" r="3" fill="#38bdf8"/>

                  {/* Bottom Pins */}
                  <line x1="80" y1="138" x2="80" y2="165" stroke="#0ea5e9" strokeWidth="2" opacity="0.7"/>
                  <circle cx="80" cy="168" r="3" fill="#38bdf8"/>

                  <line x1="100" y1="138" x2="100" y2="175" stroke="#00e5ff" strokeWidth="2.5" opacity="0.9" filter="url(#neonBlur)"/>
                  <circle cx="100" cy="178" r="3.5" fill="#00e5ff"/>

                  <line x1="120" y1="138" x2="120" y2="165" stroke="#0ea5e9" strokeWidth="2" opacity="0.7"/>
                  <circle cx="120" cy="168" r="3" fill="#38bdf8"/>

                  {/* Main Processor Body */}
                  <rect x="60" y="60" width="80" height="80" rx="8" fill="url(#chipBodyGrad)" stroke="#1e3a5f" strokeWidth="2"/>
                  <rect x="66" y="66" width="68" height="68" rx="6" fill="#050a14" stroke="url(#chipGlowGrad)" strokeWidth="1.5" filter="url(#neonBlur)"/>
                  
                  {/* Decorative Corner Micro-brackets */}
                  <path d="M 72 76 L 72 72 L 76 72" stroke="#00e5ff" strokeWidth="1.5" fill="none" opacity="0.7"/>
                  <path d="M 128 76 L 128 72 L 124 72" stroke="#00e5ff" strokeWidth="1.5" fill="none" opacity="0.7"/>
                  <path d="M 72 124 L 72 128 L 76 128" stroke="#00e5ff" strokeWidth="1.5" fill="none" opacity="0.7"/>
                  <path d="M 128 124 L 128 128 L 124 128" stroke="#00e5ff" strokeWidth="1.5" fill="none" opacity="0.7"/>

                  {/* Center Code Symbol </ > */}
                  <path d="M 85 92 L 76 100 L 85 108" stroke="#00e5ff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" filter="url(#neonBlur)"/>
                  <line x1="105" y1="91" x2="95" y2="109" stroke="#38bdf8" strokeWidth="2.5" strokeLinecap="round"/>
                  <path d="M 115 92 L 124 100 L 115 108" stroke="#00e5ff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" filter="url(#neonBlur)"/>
                </svg>

                <h4 className="history-empty-header">No history logs recorded for this account yet.</h4>
                <p className="history-empty-subtext">Edits, saves, and compiler executions will appear here in real time.</p>
              </div>
            ) : (
              /* Loaded History Logs List */
              <div className="history-items-scroll">
                {filteredLogs.map((log) => (
                  <div key={log.id || Math.random()} className="history-item-entry">
                    <div className="history-item-content">
                      <div className="history-item-meta">
                        <span className="history-lang-badge">{log.language || 'CPP'}</span>
                        <span className="history-filename-text">{log.filename || 'main.cpp'}</span>
                        {log.message && <span className="history-msg-text">{log.message}</span>}
                        <span className="history-timestamp-text">
                          {log.timestamp ? new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Recent'}
                        </span>
                      </div>
                      {log.code && (
                        <pre className="history-code-pre">
                          {log.code.slice(0, 160) + (log.code.length > 160 ? '...' : '')}
                        </pre>
                      )}
                    </div>
                    
                    <button 
                      type="button" 
                      className="btn-restore-code"
                      onClick={() => {
                        if (onRestoreCodeToWorkspace) {
                          onRestoreCodeToWorkspace(log.code, log.input, log.filename);
                        }
                        onEnterWorkspace();
                      }}
                      title="Restore this version into active workspace"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}

          </div>
        </section>
      </main>
    </div>
  );
}

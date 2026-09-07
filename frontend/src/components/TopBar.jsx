import React, { useRef, useEffect } from 'react';
import { ProfileDropdown } from './Modals';
import LanguageDropdown from './LanguageDropdown';

export default function TopBar({ 
  language, 
  setLanguage, 
  handleRun, 
  isRunning, 
  activeFileName,
  onToggleSidebar,
  onOpenSettings,
  onOpenDebug,
  onOpenHistory,
  onOpenAuthPortal,
  onShare,
  currentTheme,
  onToggleTheme,
  user,
  onOpenEditProfile,
  onOpenChangePassword,
  onOpenShortcuts,
  onOpenHelp,
  onOpenAbout,
  onSignOut,
  onSignIn,
  showProfileMenu,
  setShowProfileMenu
}) {
  const profileRef = useRef(null);

  // Close profile menu when clicking outside
  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setShowProfileMenu(false);
      }
    };
    if (showProfileMenu) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [showProfileMenu, setShowProfileMenu]);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button 
          className="topbar-icon-btn hamburger-btn" 
          onClick={onToggleSidebar} 
          title="Toggle File Explorer (Ctrl+B)"
          aria-label="Toggle Sidebar"
        >
          <svg width="16" height="14" viewBox="0 0 16 14" fill="none">
            <rect y="0" width="16" height="2" rx="1" fill="currentColor"/>
            <rect y="6" width="16" height="2" rx="1" fill="currentColor"/>
            <rect y="12" width="16" height="2" rx="1" fill="currentColor"/>
          </svg>
        </button>

        <div className="topbar-logo">
          <span className="logo-quantum">Quantum</span><span className="logo-ide">IDE</span>
        </div>

        <div className="topbar-subtitle">
          Code · Compile · Create
        </div>
      </div>

      <div className="topbar-right">
        {/* Custom Compiler / Language Dropdown */}
        <LanguageDropdown language={language} setLanguage={setLanguage} />

        {/* Run Button */}
        <button 
          className="run-btn" 
          onClick={handleRun} 
          disabled={isRunning || !activeFileName}
          title="Compile & Run Active File (Ctrl+Enter)"
        >
          {isRunning ? (
            <svg className="spin-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <circle cx="12" cy="12" r="10" strokeDasharray="32" strokeDashoffset="12"/>
            </svg>
          ) : (
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 4v16l13-8z" />
            </svg>
          )}
          <span>{isRunning ? 'Running...' : 'Run'}</span>
        </button>

        {/* Debug Diagnostics Button */}
        <button 
          className="topbar-outline-btn debug-btn" 
          onClick={onOpenDebug}
          disabled={isRunning || !activeFileName}
          title="Run Compiler Diagnostics & Static Analysis"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect width="8" height="14" x="8" y="6" rx="4"/>
            <path d="m19 7-3 2"/>
            <path d="m5 7 3 2"/>
            <path d="m19 19-3-2"/>
            <path d="m5 19 3-2"/>
            <path d="M20 13h-4"/>
            <path d="M4 13h4"/>
            <path d="m10 4 1 2"/>
            <path d="m14 4-1 2"/>
          </svg>
          <span>Debug</span>
        </button>

        {/* Share Button */}
        <button 
          className="topbar-outline-btn share-btn" 
          onClick={onShare}
          title="Generate Shareable Project Link"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="18" cy="5" r="3"/>
            <circle cx="6" cy="12" r="3"/>
            <circle cx="18" cy="19" r="3"/>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
          </svg>
          <span>Share</span>
        </button>

        {/* Code History & Comparison Center Quick Button */}
        <button 
          className="topbar-icon-btn history-btn" 
          onClick={onOpenHistory}
          title="Open Project History & Code Comparisons"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10"/>
            <polyline points="12 6 12 12 16 14"/>
          </svg>
        </button>

        {/* Subtle Divider */}
        <div className="topbar-divider" />

        {/* Theme Toggle Button */}
        <button 
          className="topbar-icon-btn" 
          onClick={onToggleTheme} 
          title={`Switch to ${currentTheme === 'light' ? 'Dark' : 'Light'} Theme`}
        >
          {currentTheme === 'light' ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4"/>
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
            </svg>
          )}
        </button>

        {/* Settings Button */}
        <button className="topbar-icon-btn" onClick={() => onOpenSettings('editor')} title="Settings">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>
            <circle cx="12" cy="12" r="3"/>
          </svg>
        </button>

        {/* User Avatar with Profile Dropdown */}
        <div className="profile-wrapper" ref={profileRef}>
          <div 
            className="user-avatar" 
            onClick={() => setShowProfileMenu(!showProfileMenu)}
            title="User Profile & Account Settings"
            role="button"
            tabIndex={0}
          >
            {user.name ? user.name.charAt(0).toUpperCase() : 'D'}
          </div>

          {showProfileMenu && (
            <ProfileDropdown 
              user={user}
              onClose={() => setShowProfileMenu(false)}
              onOpenEditProfile={onOpenEditProfile}
              onOpenChangePassword={onOpenChangePassword}
              onOpenHistory={onOpenHistory}
              onOpenSettings={onOpenSettings}
              onOpenShortcuts={onOpenShortcuts}
              onOpenHelp={onOpenHelp}
              onOpenAbout={onOpenAbout}
              onToggleTheme={onToggleTheme}
              currentTheme={currentTheme}
              onSignOut={onSignOut}
              onSignIn={onSignIn}
              onOpenAuthPortal={onOpenAuthPortal}
            />
          )}
        </div>
      </div>
    </header>
  );
}

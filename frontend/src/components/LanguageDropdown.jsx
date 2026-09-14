import React, { useState, useRef, useEffect } from 'react';

const LANGUAGES = [
  {
    id: 'cpp',
    name: 'C++',
    version: 'GCC 13.2',
    compiler: 'GNU G++ 13',
    spec: 'C++17 / C++20 · -O2 Opt',
    tag: 'Native Bin',
    tagClass: 'tag-native',
    accentColor: '#00599C',
    icon: <i className="devicon-cplusplus-plain colored" style={{ fontSize: '24px' }}></i>
  },
  {
    id: 'python',
    name: 'Python',
    version: 'Python 3.11',
    compiler: 'CPython 3.11.9',
    spec: 'Standard Lib · Fast VM',
    tag: 'Interpreted',
    tagClass: 'tag-script',
    accentColor: '#3776AB',
    icon: <i className="devicon-python-plain colored" style={{ fontSize: '24px' }}></i>
  },
  {
    id: 'java',
    name: 'Java',
    version: 'Java 17',
    compiler: 'OpenJDK 17 HotSpot',
    spec: 'Strict Typing · JVM VM',
    tag: 'Bytecode',
    tagClass: 'tag-jvm',
    accentColor: '#EA2D2E',
    icon: <i className="devicon-java-plain colored" style={{ fontSize: '24px' }}></i>
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    version: 'Node.js 20',
    compiler: 'Node.js V8 Engine',
    spec: 'ES2023 · High-Performance JIT',
    tag: 'V8 JIT',
    tagClass: 'tag-jit',
    accentColor: '#F7DF1E',
    icon: <i className="devicon-javascript-plain colored" style={{ fontSize: '24px' }}></i>
  }
];

export default function LanguageDropdown({ language, setLanguage }) {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  const currentLang = LANGUAGES.find(l => l.id === language) || LANGUAGES[0];

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isOpen]);

  const handleSelect = (langId) => {
    setLanguage(langId);
    setIsOpen(false);
  };

  return (
    <div className="custom-lang-wrapper" ref={dropdownRef}>
      {/* Trigger Button */}
      <button 
        type="button"
        className={`custom-lang-trigger ${isOpen ? 'active' : ''}`}
        onClick={() => setIsOpen(!isOpen)}
        title="Change Programming Language & Compiler Environment"
        aria-expanded={isOpen}
      >
        <span className="lang-trigger-icon">{currentLang.icon}</span>
        <div className="lang-trigger-text">
          <span className="lang-trigger-name">{currentLang.name}</span>
          <span className="lang-trigger-version">{currentLang.version}</span>
        </div>
        <svg 
          className={`lang-trigger-chevron ${isOpen ? 'rotate' : ''}`} 
          width="13" 
          height="13" 
          viewBox="0 0 24 24" 
          fill="none" 
          stroke="currentColor" 
          strokeWidth="2.5" 
          strokeLinecap="round" 
          strokeLinejoin="round"
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="custom-lang-menu">
          <div className="lang-menu-header">
            <span className="lang-menu-title">Compiler Runtime</span>
            <span className="lang-status-pill">
              <span className="pulse-dot" /> 4 Active Runtimes
            </span>
          </div>

          <div className="lang-menu-items">
            {LANGUAGES.map((item) => {
              const isSelected = item.id === language;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`lang-option-card ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleSelect(item.id)}
                >
                  <div className="lang-option-left">
                    <span className="lang-option-icon">{item.icon}</span>
                    <div className="lang-option-info">
                      <div className="lang-option-header">
                        <span className="lang-option-name">{item.name}</span>
                        <span className="lang-option-compiler">{item.compiler}</span>
                      </div>
                      <span className="lang-option-spec">{item.spec}</span>
                    </div>
                  </div>

                  <div className="lang-option-right">
                    <span className={`lang-type-tag ${item.tagClass}`}>{item.tag}</span>
                    {isSelected && (
                      <span className="lang-check-icon">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lang-menu-footer">
            <span>Compiler optimizations enabled (-O2 / JIT)</span>
          </div>
        </div>
      )}
    </div>
  );
}

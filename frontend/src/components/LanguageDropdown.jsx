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
    icon: (
      <svg width="22" height="22" viewBox="0 0 128 128" className="lang-svg-brand">
        <path fill="#00599C" d="M117.5 33.5l-47-27.1c-4-2.3-9-2.3-13 0l-47 27.1c-4 2.3-6.5 6.6-6.5 11.2v54.2c0 4.6 2.5 8.9 6.5 11.2l47 27.1c4 2.3 9 2.3 13 0l47-27.1c4-2.3 6.5-6.6 6.5-11.2V44.7c0-4.6-2.5-8.9-6.5-11.2z"/>
        <path fill="#004482" d="M124 44.7c0-4.6-2.5-8.9-6.5-11.2l-47-27.1c-4-2.3-9-2.3-13 0L60.8 10.3l49.8 86.2 13.4-7.7V44.7z"/>
        <path fill="#659AD2" d="M64 121.6c-2.3 0-4.7-.6-6.8-1.8l-47-27.1c-4-2.3-6.5-6.6-6.5-11.2V44.7c0-4.6 2.5-8.9 6.5-11.2l47-27.1c4.2-2.4 9.4-2.4 13.6 0l10.9 6.3L64 31.8v89.8z"/>
        <path fill="#FFF" d="M64 91c-15 0-27-12-27-27s12-27 27-27c9.5 0 17.8 4.9 22.6 12.3l-10.7 6.2c-2.8-4.3-7.5-7.1-12.9-7.1-8.5 0-15.5 7-15.5 15.5S55.5 79.5 64 79.5c5.4 0 10.1-2.8 12.9-7.1l10.7 6.2C81.8 86.1 73.5 91 64 91zm28.7-23.7h-4.3v4.3h-4.3v-4.3h-4.3v-4.3h4.3v-4.3h4.3v4.3h4.3v4.3zm18.3 0h-4.3v4.3h-4.3v-4.3h-4.3v-4.3h4.3v-4.3h4.3v4.3h4.3v4.3z"/>
      </svg>
    )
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
    icon: (
      <svg width="22" height="22" viewBox="0 0 128 128" className="lang-svg-brand">
        <path fill="#3776AB" d="M63.3 4.2c-15.3 0-24.5 6.7-24.5 19.8v14.4h25v3.6H25.3C11.1 42 0 52.8 0 67.8c0 14.8 8.6 24.3 22.8 24.3h10.9v-15.5c0-14.7 12.6-26.7 27.2-26.7h25V37.7c0-13-10.7-22.3-22.6-22.3h-.04v-11.2zm-10.9 9.3c3.4 0 6.1 2.7 6.1 6.1s-2.7 6.1-6.1 6.1c-3.4 0-6.1-2.7-6.1-6.1s2.8-6.1 6.1-6.1z"/>
        <path fill="#FFD43B" d="M64.7 123.8c15.3 0 24.5-6.7 24.5-19.8V89.6h-25V86h38.5c14.2 0 25.3-10.8 25.3-25.8 0-14.8-8.6-24.3-22.8-24.3H94.3v15.5c0 14.7-12.6 26.7-27.2 26.7h-25v12.2c0 13 10.7 22.3 22.6 22.3v11.3zm10.9-9.3c-3.4 0-6.1-2.7-6.1-6.1s2.7-6.1 6.1-6.1c3.4 0 6.1 2.7 6.1 6.1s-2.7 6.1-6.1 6.1z"/>
      </svg>
    )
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
    icon: (
      <svg width="22" height="22" viewBox="0 0 128 128" className="lang-svg-brand">
        <path fill="#5382A1" d="M47.7 94.6c13.7 1.1 35.8 1.4 49.3-5.3 0 0-4.4 3.7-12.8 6.7-15.6 5.5-49.8 4.2-36.5-1.4z"/>
        <path fill="#5382A1" d="M42.8 81.9c15.4 1.2 41.5 2.1 55.4-6.3 0 0-5.7 3.5-15.3 6.1-17.6 4.9-53.7 4.2-40.1-.2z"/>
        <path fill="#5382A1" d="M69.8 61.2c5.9-6.7 8.2-12.6 3.7-19-1.2-1.8-3.3-3.2-5.7-4.2 1.3 2.1 1.7 4.5.9 6.8-1.5 4.3-6.5 8.1-11.4 12.3-6.3 5.4-12.7 12-8.5 20.3 1.6-4.5 4.8-8.4 8.7-11.6 4.6-3.8 8.9-7.6 12.3-11.9z"/>
        <path fill="#E76F00" d="M72.1 24.3c3.2 3.6 1.7 7.7-1.7 11.2-3.1 3.2-7.2 6-10.9 9-4.8 3.9-9.7 8.4-11.7 14.3-1.6 4.6-.9 9.9 2 13.9-4.2-4.5-5.3-11.1-2.9-16.7 2.1-5.1 6.6-9 10.9-12.7 4.1-3.5 8.5-6.8 11.2-11.2 2.2-3.6 2-7.4-.5-10.6l3.6 2.8z"/>
        <path fill="#E76F00" d="M57.6 2c2.4 2.8 1.6 5.7-.3 8.3-2.1 2.9-5.1 5.3-7.7 7.8-3.4 3.3-6.8 7-8.2 11.6-1.5 4.9.4 9.5 3.7 13.3-4.3-4.3-6.3-10.4-4.8-16.2 1.2-4.8 4.6-8.7 7.9-12.2 3.1-3.2 6.4-6.2 8.4-10.2 1.6-3.1 1.1-6.1-.9-8.7L57.6 2z"/>
        <path fill="#5382A1" d="M84.1 89.2c22.3-11.2 11.9-22.3 4.8-20.9-1.8.4-2.5.8-2.5.8s.8-.8 2.4-1.2c8.2-1.9 14.6 9.8-5.3 19.8-8.5 4.3-20.2 6.9-32.5 7.6-18.4 1.1-38.3-.7-42.5-8.2 7.7 5.4 30.6 6.8 49.3 4.3 10.3-1.4 20-3.8 26.3-6.4z"/>
      </svg>
    )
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
    icon: (
      <svg width="22" height="22" viewBox="0 0 128 128" className="lang-svg-brand">
        <rect width="128" height="128" rx="14" fill="#F7DF1E"/>
        <path fill="#000000" d="M67.3 102.8c1.5 2.5 3.5 4.5 6.3 5.8 2.8 1.3 6.1 1.9 9.8 1.9 4.1 0 7.4-.9 9.8-2.6 2.4-1.7 3.6-4.1 3.6-7.2 0-2.3-.7-4.2-2.1-5.6-1.4-1.4-3.7-2.6-6.9-3.7-2.3-.8-5.4-1.7-9.4-2.8-5.5-1.5-9.6-3.6-12.4-6.3-2.7-2.7-4.1-6.3-4.1-10.8 0-3.6 1-6.7 3-9.5 2-2.8 4.8-4.9 8.5-6.4 3.7-1.5 7.9-2.3 12.6-2.3 5.6 0 10.4 1.1 14.5 3.3 4.1 2.2 7 5.3 8.7 9.3l-10.9 7c-1.1-2.1-2.6-3.7-4.5-4.8-1.9-1.1-4.2-1.6-6.8-1.6-3.4 0-6 .7-7.9 2.2-1.8 1.5-2.8 3.5-2.8 6 0 2.1.8 3.8 2.4 5.1 1.6 1.3 4.3 2.5 8.1 3.7 5.7 1.8 9.9 3.9 12.6 6.3 2.7 2.4 4 5.9 4 10.5 0 3.7-1 7-3.1 9.9s-5 5.2-8.7 6.7c-3.7 1.6-8.2 2.3-13.4 2.3-7.5 0-13.6-1.7-18.4-5-4.8-3.4-7.8-8-9.1-13.9l12-3.7zM24.7 101.9c1.9 3.2 4.3 5.6 7.4 7.2 3.1 1.6 6.9 2.4 11.4 2.4 5 0 9.1-1 12.1-3 3-2 5.1-4.8 6.3-8.4 1.2-3.6 1.8-8.2 1.8-13.8V56.2H50.5v29.5c0 5-.7 8.5-2.2 10.6-1.5 2.1-3.8 3.1-6.9 3.1-3.2 0-5.6-1.1-7.1-3.2-1.5-2.1-2.3-5-2.3-8.8l-12.1 2.2c.4 4.5 1.5 8.6 3.4 11.9 1.4.4.9.4 1.4.4z"/>
      </svg>
    )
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

import React, { useState, useEffect, useRef, useCallback } from 'react';
import axios from 'axios';
import Editor from '@monaco-editor/react';
import { getBackendUrl } from '../utils/apiConfig';

const BACKEND_URL = getBackendUrl();

// Professional SVG Vector Icons (Zero Emojis)
const Icons = {
  Sparkles: () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>
      <path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>
    </svg>
  ),
  Close: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
    </svg>
  ),
  Reset: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
      <polyline points="3 3 3 8 8 8"/>
    </svg>
  ),
  Send: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>
    </svg>
  ),
  Copy: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="13" height="13" x="9" y="9" rx="2" ry="2"/>
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
    </svg>
  ),
  Check: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  ),
  Wrench: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
    </svg>
  ),
  Bug: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="8" height="14" x="8" y="6" rx="4"/>
      <path d="m19 7-3 2"/><path d="m5 7 3 2"/><path d="m19 19-3-2"/><path d="m5 19 3-2"/>
      <path d="M20 13h-4"/><path d="M4 13h4"/><path d="m10 4 1 2"/><path d="m14 4-1 2"/>
    </svg>
  ),
  BookOpen: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
    </svg>
  ),
  Gauge: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>
    </svg>
  ),
  ClipboardCheck: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="8" height="4" x="8" y="2" rx="1" ry="1"/>
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>
      <path d="m9 14 2 2 4-4"/>
    </svg>
  ),
  FileText: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      <polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
    </svg>
  ),
  Play: () => (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
      <polygon points="5 3 19 12 5 21 5 3"/>
    </svg>
  )
};

// Line-by-line Clean Markdown Parser with True Point & Code Alignment
function FormattedMarkdown({ content, onCopyCode, defaultLang = 'cpp' }) {
  if (!content) return null;

  // Split content by code blocks: ```lang ... ```
  const parts = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="markdown-body-clean">
      {parts.map((part, index) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const raw = part.slice(3, -3);
          const firstLineEnd = raw.indexOf('\n');
          let lang = '';
          let codeText = raw;
          if (firstLineEnd !== -1) {
            const firstLine = raw.slice(0, firstLineEnd).trim();
            if (/^[a-zA-Z0-9_#-]+$/.test(firstLine)) {
              lang = firstLine;
              codeText = raw.slice(firstLineEnd + 1);
            }
          }
          codeText = codeText.replace(/^\n+|\n+$/g, '');
          const lines = codeText.split('\n');

          return (
            <div key={index} className="ai-markdown-codeblock">
              <div className="ai-codeblock-header">
                <div className="ai-codeblock-meta">
                  <span className="ai-codeblock-dot" />
                  <span className="ai-codeblock-lang">{lang || defaultLang}</span>
                  <span className="ai-codeblock-linecount">{lines.length} lines</span>
                </div>
                <button
                  className="ai-codeblock-copy-btn"
                  onClick={() => onCopyCode(codeText, `block-${index}`)}
                  title="Copy code"
                >
                  <Icons.Copy /> Copy
                </button>
              </div>
              <div className="ai-codeblock-content">
                <div className="ai-codeblock-gutter" aria-hidden="true">
                  {lines.map((_, i) => (
                    <span key={i} className="ai-codeblock-lineno">{i + 1}</span>
                  ))}
                </div>
                <pre className="ai-codeblock-pre">
                  <code>{codeText}</code>
                </pre>
              </div>
            </div>
          );
        }

        // Line-by-line parser to correctly format lists, points, and paragraphs
        const rawLines = part.split('\n');
        const elements = [];
        let currentList = null; // { type: 'ul' | 'ol', items: [] }
        let currentParaLines = [];

        const flushPara = () => {
          if (currentParaLines.length > 0) {
            const paraText = currentParaLines.join('\n').trim();
            if (paraText) {
              elements.push({ type: 'para', content: paraText });
            }
            currentParaLines = [];
          }
        };

        const flushList = () => {
          if (currentList && currentList.items.length > 0) {
            elements.push(currentList);
            currentList = null;
          }
        };

        for (let i = 0; i < rawLines.length; i++) {
          const line = rawLines[i];
          const trimmed = line.trim();

          if (!trimmed) {
            flushPara();
            flushList();
            continue;
          }

          // Bullet points (- , * , • )
          const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
          if (bulletMatch) {
            flushPara();
            if (!currentList || currentList.type !== 'ul') {
              flushList();
              currentList = { type: 'ul', items: [] };
            }
            currentList.items.push(bulletMatch[1]);
            continue;
          }

          // Numbered lists (1. , 2. )
          const numMatch = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
          if (numMatch) {
            flushPara();
            if (!currentList || currentList.type !== 'ol') {
              flushList();
              currentList = { type: 'ol', items: [] };
            }
            currentList.items.push(numMatch[2]);
            continue;
          }

          // Normal text line
          flushList();
          currentParaLines.push(line);
        }

        flushPara();
        flushList();

        return (
          <div key={index} className="ai-markdown-chunk">
            {elements.map((el, elIdx) => {
              if (el.type === 'ul') {
                return (
                  <ul key={elIdx} className="ai-markdown-list ai-bullet-list">
                    {el.items.map((item, itemIdx) => (
                      <li key={itemIdx} className="ai-list-item">
                        <span className="ai-bullet-point" aria-hidden="true">•</span>
                        <span className="ai-list-text">{renderInlineFormatting(item)}</span>
                      </li>
                    ))}
                  </ul>
                );
              }
              if (el.type === 'ol') {
                return (
                  <ol key={elIdx} className="ai-markdown-list ai-numbered-list">
                    {el.items.map((item, itemIdx) => (
                      <li key={itemIdx} className="ai-list-item">
                        <span className="ai-number-badge">{itemIdx + 1}</span>
                        <span className="ai-list-text">{renderInlineFormatting(item)}</span>
                      </li>
                    ))}
                  </ol>
                );
              }
              return (
                <p key={elIdx} className="ai-markdown-para">
                  {renderInlineFormatting(el.content)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

// Render bold **text** and inline `code`
function renderInlineFormatting(text) {
  const parts = text.split(/(\*\*.*?\*\*|`.*?`)/g);
  return parts.map((chunk, idx) => {
    if (chunk.startsWith('**') && chunk.endsWith('**')) {
      return <strong key={idx} className="ai-bold-text">{chunk.slice(2, -2)}</strong>;
    }
    if (chunk.startsWith('`') && chunk.endsWith('`')) {
      return <code key={idx} className="ai-inline-code">{chunk.slice(1, -1)}</code>;
    }
    return chunk;
  });
}

export default function AIPanel({
  isOpen,
  onClose,
  activeFileName,
  language = 'cpp',
  code = '',
  input = '',
  output = '',
  error = '',
  exitCode = 0,
  onApplyFix,
  onRunAgain,
  theme = 'light'
}) {
  const [messages, setMessages] = useState(() => [
    {
      id: 'welcome',
      sender: 'ai',
      role: 'assistant',
      text: `Hello! I'm Quantum AI, connected to **${activeFileName || 'your workspace'}** (${language.toUpperCase()}).\n\nAsk any question below or choose a quick action to debug errors, explain logic, or generate code fixes.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
  ]);
  const [activeMode, setActiveMode] = useState('debug');
  const [userInput, setUserInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [pendingFix, setPendingFix] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const messagesEndRef = useRef(null);
  const abortControllerRef = useRef(null);
  const requestIdRef = useRef(0);
  const inputRef = useRef(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, pendingFix, isLoading, scrollToBottom]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  }, [isOpen]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const handleCopy = (text, id) => {
    if (!text) return;
    navigator.clipboard.writeText(typeof text === 'string' ? text : JSON.stringify(text, null, 2)).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleClearChat = () => {
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        sender: 'ai',
        role: 'assistant',
        text: `Chat cleared. Ready for new questions or debugging on **${activeFileName || 'workspace'}**.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    ]);
    setPendingFix(null);
  };

  // Trigger Specialized Mode Action
  const handleTriggerMode = async (mode) => {
    setActiveMode(mode);
    if (isLoading) {
      abortControllerRef.current?.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const currentRequestId = ++requestIdRef.current;

    setIsLoading(true);
    setStatusMessage(`Analyzing code with Gemini (${mode})...`);

    const modeDisplayLabels = {
      explain: 'Explain Code Structure',
      debug: 'Fix Issues & Debug',
      fix: 'Fix Code',
      optimize: 'Optimize Performance',
      review: 'Code Review',
      summarize: 'Summarize Purpose'
    };

    setMessages(prev => [
      ...prev,
      {
        id: `user_req_${Date.now()}`,
        sender: 'user',
        role: 'user',
        text: modeDisplayLabels[mode] || `Analyze with ${mode}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    ]);

    try {
      const response = await axios.post(`${BACKEND_URL}/api/ai/analyze`, {
        mode: mode === 'debug' ? 'debug' : mode,
        language,
        code,
        input,
        output,
        errors: error,
        compiler: language,
        filename: activeFileName,
        exitCode
      }, {
        signal: controller.signal
      });

      if (requestIdRef.current !== currentRequestId) return;

      const result = response.data?.result;
      if (!result) {
        throw new Error('AI returned an empty response.');
      }

      let formattedText = '';
      let fixData = null;

      if (mode === 'debug') {
        const isErr = result.status === 'error';
        formattedText = `**Diagnostic Result:** ${result.summary || (isErr ? 'Issue identified' : 'Clean execution')}\n\n` +
          (result.errorType && result.errorType !== 'None' ? `**Type:** ${result.errorType}\n` : '') +
          (result.location?.line ? `**Location:** Line ${result.location.line}${result.location.column ? `:${result.location.column}` : ''}\n` : '') +
          (result.problem ? `\n**Problem:**\n${result.problem}\n` : '') +
          (result.why ? `\n**Why it happened:**\n${result.why}\n` : '') +
          (result.solution ? `\n**Recommended Solution:**\n${result.solution}` : '');

        const fixed = result.correctedCode || result.suggestedCode;
        if (fixed) {
          fixData = {
            currentCode: code,
            suggestedCode: fixed,
            summary: result.summary || 'Corrected code'
          };
        }
      } else if (mode === 'explain') {
        formattedText = `**Overview:**\n${result.overview || 'No overview provided.'}\n\n` +
          (result.howItWorks ? `**Execution Flow:**\n${result.howItWorks}\n\n` : '') +
          (result.algorithm ? `**Algorithm:** ${result.algorithm}\n` : '') +
          (result.timeComplexity ? `**Time Complexity:** ${result.timeComplexity}\n` : '') +
          (result.spaceComplexity ? `**Space Complexity:** ${result.spaceComplexity}\n` : '') +
          (result.potentialIssues ? `\n**Notable Edge Cases:**\n${result.potentialIssues}` : '');
      } else if (mode === 'fix') {
        formattedText = `**Fix Summary:** ${result.summary || 'Code fix generated.'}\n\n` +
          (result.explanation ? `**Explanation:** ${result.explanation}\n\n` : '') +
          (result.diffSummary ? `**Changes:** ${result.diffSummary}` : '');

        const fixed = result.suggestedCode || result.correctedCode;
        if (fixed) {
          fixData = {
            currentCode: code,
            suggestedCode: fixed,
            summary: result.summary || 'Fix applied'
          };
        }
      } else if (mode === 'optimize') {
        formattedText = `**Optimization Plan:**\n${result.optimization || 'Efficiency analysis'}\n\n` +
          (result.bottlenecks ? `**Bottlenecks Identified:**\n${result.bottlenecks}\n\n` : '') +
          (result.timeComplexityBefore ? `**Complexity:** ${result.timeComplexityBefore} → ${result.timeComplexityAfter}\n` : '') +
          (result.explanation ? `\n**Why this helps:**\n${result.explanation}` : '');

        const fixed = result.suggestedCode || result.correctedCode;
        if (fixed) {
          fixData = {
            currentCode: code,
            suggestedCode: fixed,
            summary: 'Optimized performance'
          };
        }
      } else if (mode === 'review') {
        formattedText = `**Code Review Score:** ${result.score || 85}/100\n\n` +
          (result.summary ? `**Summary:** ${result.summary}\n\n` : '') +
          (result.correctness ? `**Correctness:** ${result.correctness}\n` : '') +
          (result.readability ? `**Readability:** ${result.readability}\n` : '') +
          (result.maintainability ? `**Maintainability:** ${result.maintainability}\n` : '') +
          (result.edgeCases ? `**Edge Cases:** ${result.edgeCases}\n` : '') +
          (result.recommendations?.length ? `\n**Recommendations:**\n${result.recommendations.map(r => `• ${r}`).join('\n')}` : '');
      } else if (mode === 'summarize') {
        formattedText = `**Executive Summary:**\n${result.purpose || 'Executive summary'}\n\n` +
          (result.mainLogic ? `**Core Logic:**\n${result.mainLogic}\n\n` : '') +
          (result.inputs ? `**Inputs:** ${result.inputs}\n` : '') +
          (result.outputs ? `**Outputs:** ${result.outputs}\n` : '') +
          (result.complexity ? `**Complexity:** ${result.complexity}\n` : '');
      }

      setMessages(prev => [
        ...prev,
        {
          id: `ai_resp_${Date.now()}`,
          sender: 'ai',
          role: 'assistant',
          text: formattedText,
          data: result,
          fixData,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);

      if (fixData) {
        setPendingFix(fixData);
      }
    } catch (err) {
      if (err.name === 'CanceledError' || err.name === 'AbortError' || axios.isCancel(err)) {
        return;
      }
      if (requestIdRef.current === currentRequestId) {
        const errorMsg = err.response?.data?.error || (err.response?.status === 429 ? 'AI rate limit reached. Please wait a minute.' : 'AI analysis temporarily unavailable.');
        setMessages(prev => [
          ...prev,
          {
            id: `ai_err_${Date.now()}`,
            sender: 'ai',
            role: 'assistant',
            isError: true,
            text: `**Request Failed:** ${errorMsg}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]);
      }
    } finally {
      if (requestIdRef.current === currentRequestId) {
        setIsLoading(false);
        setStatusMessage('');
      }
    }
  };

  // Interactive Chat Send
  const handleSendChat = async (e) => {
    e?.preventDefault();
    const query = userInput.trim();
    if (!query || isLoading) return;

    setUserInput('');
    const userMsg = {
      id: `chat_user_${Date.now()}`,
      sender: 'user',
      role: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    const newHistory = [...messages, userMsg];
    setMessages(newHistory);

    if (isLoading) abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const currentRequestId = ++requestIdRef.current;

    setIsLoading(true);
    setStatusMessage('Thinking...');

    try {
      const response = await axios.post(`${BACKEND_URL}/api/ai/chat`, {
        messages: newHistory.map(m => ({ role: m.role || 'user', content: m.text })),
        code,
        language,
        filename: activeFileName,
        errors: error,
        output,
        input
      }, {
        signal: controller.signal
      });

      if (requestIdRef.current !== currentRequestId) return;

      const reply = response.data?.message || 'No response generated.';
      setMessages(prev => [
        ...prev,
        {
          id: `chat_ai_${Date.now()}`,
          sender: 'ai',
          role: 'assistant',
          text: reply,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
    } catch (err) {
      if (err.name === 'CanceledError' || err.name === 'AbortError' || axios.isCancel(err)) return;
      if (requestIdRef.current === currentRequestId) {
        const errorMsg = err.response?.data?.error || 'AI chat service unavailable.';
        setMessages(prev => [
          ...prev,
          {
            id: `chat_ai_err_${Date.now()}`,
            sender: 'ai',
            role: 'assistant',
            isError: true,
            text: `**Request Failed:** ${errorMsg}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]);
      }
    } finally {
      if (requestIdRef.current === currentRequestId) {
        setIsLoading(false);
        setStatusMessage('');
      }
    }
  };

  // User Clicks "Apply Fix"
  const handleApplyFixAction = async (fix) => {
    if (!fix?.suggestedCode) return;
    if (onApplyFix) {
      await onApplyFix(fix.suggestedCode, fix.summary || 'AI Fix');
    }
    setPendingFix(null);

    setMessages(prev => [
      ...prev,
      {
        id: `fix_applied_${Date.now()}`,
        sender: 'ai',
        role: 'assistant',
        text: `**Fix applied to ${activeFileName}!** A history snapshot was recorded. You can run the code now or re-analyze.`,
        hasActionButtons: true,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    ]);
  };

  // Quick Action Chips (Vector Icons, No Emojis)
  const ACTION_CHIPS = [
    { id: 'explain', label: 'Explain', icon: Icons.BookOpen },
    { id: 'debug', label: 'Fix Issues', icon: Icons.Bug },
    { id: 'fix', label: 'Fix Code', icon: Icons.Wrench },
    { id: 'optimize', label: 'Optimize', icon: Icons.Gauge },
    { id: 'review', label: 'Review', icon: Icons.ClipboardCheck },
    { id: 'summarize', label: 'Summarize', icon: Icons.FileText }
  ];

  if (!isOpen) return null;

  return (
    <aside className="ai-panel-container developer-chatbot-dock" aria-label="Quantum AI Assistant">
      {/* 1. Header */}
      <div className="ai-panel-header">
        <div className="ai-panel-title-group">
          <div className="ai-sparkle-icon">
            <Icons.Sparkles />
          </div>
          <div>
            <h3 className="ai-panel-title">Quantum AI</h3>
            <span className="ai-panel-subtitle">{activeFileName || 'workspace'} • {language.toUpperCase()}</span>
          </div>
        </div>

        <div className="ai-panel-actions">
          <button
            className="ai-icon-btn"
            onClick={handleClearChat}
            title="Clear Chat History"
            aria-label="Clear Chat History"
          >
            <Icons.Reset />
          </button>
          <button
            className="ai-icon-btn ai-close-btn"
            onClick={onClose}
            title="Close AI Assistant (Esc)"
            aria-label="Close Assistant"
          >
            <Icons.Close />
          </button>
        </div>
      </div>

      {/* 2. Conversation & Analysis Thread */}
      <div className="ai-chat-thread">
        {error && (
          <div className="ai-context-banner error-context">
            <div className="ai-context-icon">
              <Icons.Bug />
            </div>
            <div className="ai-context-info">
              <span className="ai-context-title">Compiler / Runtime Error Detected</span>
              <span className="ai-context-sub">Click "Fix Issues" below to diagnose and solve.</span>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`ai-chat-bubble ${msg.sender === 'user' ? 'bubble-user' : 'bubble-ai'} ${msg.isError ? 'bubble-error' : ''}`}>
            {/* Header: Sender and Timestamp with clean separator and spacing */}
            <div className="bubble-header">
              <div className="bubble-identity">
                <span className="bubble-sender">{msg.sender === 'user' ? 'You' : 'Quantum AI'}</span>
                <span className="bubble-time-dot">•</span>
                <span className="bubble-time">{msg.timestamp}</span>
              </div>
              {msg.sender === 'ai' && !msg.isError && (
                <button
                  className="bubble-copy-btn"
                  onClick={() => handleCopy(msg.text, msg.id)}
                  title="Copy message text"
                >
                  {copiedId === msg.id ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <Icons.Check /> Copied
                    </span>
                  ) : (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <Icons.Copy /> Copy
                    </span>
                  )}
                </button>
              )}
            </div>

            <div className="bubble-content">
              <FormattedMarkdown content={msg.text} onCopyCode={handleCopy} defaultLang={language} />
            </div>

            {/* Post-fix follow up buttons */}
            {msg.hasActionButtons && (
              <div className="bubble-quick-actions">
                {onRunAgain && (
                  <button className="btn-ai-quick-run" onClick={onRunAgain}>
                    <Icons.Play /> Run Again
                  </button>
                )}
                <button className="btn-ai-quick-reanalyze" onClick={() => handleTriggerMode('debug')}>
                  <Icons.Reset /> Re-analyze
                </button>
              </div>
            )}
          </div>
        ))}

        {/* Suggested Code Fix Card (Scrollable code, permanently visible action buttons) */}
        {pendingFix && (
          <div className="ai-fix-comparison-card">
            <div className="fix-card-header">
              <div className="fix-card-title-wrap">
                <Icons.Wrench />
                <span className="fix-card-title">Suggested Code Fix</span>
                <span className="fix-card-badge">{language.toUpperCase()}</span>
              </div>
              <button
                className="btn-fix-quick-copy"
                onClick={() => handleCopy(pendingFix.suggestedCode, 'fix-quick')}
                title="Copy suggested code"
              >
                {copiedId === 'fix-quick' ? <Icons.Check /> : <Icons.Copy />}
              </button>
            </div>

            {/* Scrollable code area with independent scrolling & clean alignment */}
            <div className="fix-code-preview">
              <Editor
                height="180px"
                language={language === 'c' || language === 'cpp' ? 'cpp' : language}
                value={pendingFix.suggestedCode}
                theme={theme === 'dark' ? 'quantum-dark' : 'quantum-light'}
                options={{
                  readOnly: true,
                  domReadOnly: true,
                  minimap: { enabled: false },
                  lineNumbers: 'on',
                  lineNumbersMinChars: 3,
                  lineDecorationsWidth: 0,
                  glyphMargin: false,
                  folding: false,
                  renderLineHighlight: 'none',
                  scrollBeyondLastLine: false,
                  fontSize: 12,
                  lineHeight: 19,
                  fontFamily: "'JetBrains Mono', Consolas, monospace",
                  wordWrap: 'off',
                  automaticLayout: true,
                  padding: { top: 8, bottom: 8 },
                  scrollbar: {
                    verticalScrollbarSize: 6,
                    horizontalScrollbarSize: 6
                  }
                }}
              />
            </div>

            {/* Fixed Action Bar: Always visible, never clipped */}
            <div className="fix-card-action-bar">
              <button
                className="btn-fix-cancel"
                onClick={() => setPendingFix(null)}
                title="Discard suggested fix"
              >
                Cancel
              </button>
              <button
                className="btn-fix-copy"
                onClick={() => handleCopy(pendingFix.suggestedCode, 'fix-full')}
                title="Copy entire fix"
              >
                {copiedId === 'fix-full' ? (
                  <><Icons.Check /> Copied</>
                ) : (
                  <><Icons.Copy /> Copy</>
                )}
              </button>
              <button
                className="btn-fix-apply"
                onClick={() => handleApplyFixAction(pendingFix)}
                title="Apply fix to editor"
              >
                <Icons.Check /> Apply Fix
              </button>
            </div>
          </div>
        )}

        {/* Compact Inline Loading Indicator */}
        {isLoading && (
          <div className="ai-chat-typing-indicator">
            <div className="typing-dots">
              <span className="dot" />
              <span className="dot" />
              <span className="dot" />
            </div>
            <span className="typing-status-text">{statusMessage || 'Analyzing your code...'}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* 3. Chat Input Row (Immediately above Quick Action Chips) */}
      <form className="ai-chat-input-row" onSubmit={handleSendChat}>
        <input
          ref={inputRef}
          type="text"
          className="ai-chat-input"
          placeholder="Ask about your code... (e.g. Why is this loop failing?)"
          value={userInput}
          onChange={(e) => setUserInput(e.target.value)}
          disabled={isLoading}
        />
        <button
          type="submit"
          className="ai-chat-send-btn"
          disabled={!userInput.trim() || isLoading}
          title="Send Question"
          aria-label="Send Question"
        >
          <Icons.Send />
        </button>
      </form>

      {/* 4. Bottom Quick Action Chips */}
      <div className="ai-quick-actions-bar" role="toolbar" aria-label="AI Quick Actions">
        {ACTION_CHIPS.map((chip) => {
          const IconComp = chip.icon;
          return (
            <button
              key={chip.id}
              className={`ai-action-chip ${activeMode === chip.id ? 'active' : ''}`}
              onClick={() => handleTriggerMode(chip.id)}
              disabled={isLoading}
              title={chip.label}
            >
              <span className="chip-icon"><IconComp /></span>
              <span className="chip-text">{chip.label}</span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

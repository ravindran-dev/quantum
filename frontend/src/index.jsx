import React from 'react';
import ReactDOM from 'react-dom/client';
import { loader } from '@monaco-editor/react';
import './index.css';
import App from './App.jsx';

// Configure Monaco to load from local bundled assets for 100% offline desktop reliability
loader.config({
  paths: {
    vs: './monaco/vs'
  }
});

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

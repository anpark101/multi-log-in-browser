import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// Fira Sans — Mozilla's Firefox UI typeface, bundled across the app.
import '@fontsource/fira-sans/400.css';
import '@fontsource/fira-sans/500.css';
import '@fontsource/fira-sans/600.css';
import '@fontsource/fira-sans/700.css';
import './index.css';

document.documentElement.classList.add('dark');

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

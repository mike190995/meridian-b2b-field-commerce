import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { initTelemetry } from './lib/telemetry.js';
import { initApiInterceptor } from './config/api';

initApiInterceptor();
initTelemetry('TTD');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

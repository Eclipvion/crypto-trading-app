import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { MarketStreamProvider } from './context/MarketStreamContext';
import { AuthProvider } from './context/AuthContext';
import { PaperTradingProvider } from './context/PaperTradingContext';
import { AlertsProvider } from './context/AlertsContext';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <MarketStreamProvider>
      <AuthProvider>
        <PaperTradingProvider>
          <AlertsProvider>
            <App />
          </AlertsProvider>
        </PaperTradingProvider>
      </AuthProvider>
    </MarketStreamProvider>
  </React.StrictMode>
);

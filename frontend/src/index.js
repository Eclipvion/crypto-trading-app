import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { MarketStreamProvider } from './context/MarketStreamContext';
import { PaperTradingProvider } from './context/PaperTradingContext';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <MarketStreamProvider>
      <PaperTradingProvider>
        <App />
      </PaperTradingProvider>
    </MarketStreamProvider>
  </React.StrictMode>
);

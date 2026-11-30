import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { MarketStreamProvider } from './context/MarketStreamContext';
import './index.css';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <MarketStreamProvider>
      <App />
    </MarketStreamProvider>
  </React.StrictMode>
);
